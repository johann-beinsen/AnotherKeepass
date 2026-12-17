//! YubiKey setup from the settings: find the key, see which slot answers HMAC-SHA1
//! challenge-response, program a free slot (2 first, else 1; never one in use), and add the key to or
//! remove it from an open vault after the master password was confirmed.

use challenge_response::{
    ChallengeResponse,
    config::{Command, Config, Mode, Slot},
    configure::{DeviceModeConfig, ExtendedFlags},
    hmacmode::HmacKey,
};
use std::fs;

use keepass::{Database, DatabaseKey};
use rand_core::{OsRng, RngCore};
use serde::Serialize;
use zeroize::Zeroize;

use super::{R, Vaults, change_key, check_yubikey, make_key, open_err, opens_with, with_vault, yubikey_err};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotInfo {
    slot: u8,
    /// holds some configuration (OTP, static password, challenge-response, ...)
    configured: bool,
    /// answers HMAC-SHA1 challenge-response: usable for a vault as it is
    hmac: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct YubikeyDetected {
    serial: u32,
    name: Option<String>,
    firmware: String,
    slots: Vec<SlotInfo>,
    /// a slot is free and the firmware can do HMAC-SHA1: the app may set it up
    can_program: bool,
    /// the slot the app would set up (2 first, else 1)
    free_slot: Option<u8>,
    /// firmware without challenge-response (or that does not say which slots are in use)
    too_old: bool,
}

/// The slot to set up: 2 first (where KeePassXC guides, slot 1 usually holds Yubico OTP), else 1.
fn free_slot(used: [bool; 2]) -> Option<u8> {
    if !used[1] {
        Some(2)
    } else if !used[0] {
        Some(1)
    } else {
        None
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Programmed {
    /// the secret, hex: shown once as recovery code
    code: String,
    slot: u8,
}

/// The one key plugged in, opened for the low-level calls.
fn device() -> R<(ChallengeResponse, challenge_response::Device)> {
    let yk = keepass::ChallengeResponseKey::get_yubikey(None).map_err(yubikey_err)?;
    let mut cr = ChallengeResponse::new().map_err(yubikey_err)?;
    let dev = cr.find_device_from_serial(yk.serial_number).map_err(yubikey_err)?;
    Ok((cr, dev))
}

fn detect() -> R<YubikeyDetected> {
    // the USB handle has to be gone before check_yubikey opens the key again (a block instead of
    // drop(): on Linux the handle has no destructor and clippy rejects the call)
    let (st, dev) = {
        let (mut cr, dev) = device()?;
        (cr.slot_status(&dev).map_err(yubikey_err)?, dev)
    };
    // before firmware 2.1 the key does not say which slots are in use: assume both are
    let unknown = st.firmware < (2, 1, 0);
    let used = [st.slot1 || unknown, st.slot2 || unknown];
    // slot 2 first (where KeePassXC guides and our setup put it); slot 1 is usually Yubico OTP,
    // which does not answer and costs the 3 s time limit, so only tried when slot 2 is no use
    let hmac2 = used[1] && check_yubikey("2").is_ok();
    let hmac1 = !hmac2 && used[0] && check_yubikey("1").is_ok();
    let too_old = unknown || st.firmware < (2, 2, 0);
    let free = if too_old { None } else { free_slot(used) };
    Ok(YubikeyDetected {
        serial: dev.serial.unwrap_or_default(),
        name: dev.name,
        firmware: format!("{}.{}.{}", st.firmware.0, st.firmware.1, st.firmware.2),
        slots: vec![SlotInfo { slot: 1, configured: used[0], hmac: hmac1 }, SlotInfo { slot: 2, configured: used[1], hmac: hmac2 }],
        can_program: free.is_some(),
        free_slot: free,
        too_old,
    })
}

/// "Find my YubiKey" in the setup dialog.
#[tauri::command]
pub async fn yubikey_detect() -> R<YubikeyDetected> {
    tauri::async_runtime::spawn_blocking(detect).await.map_err(|e| format!("yubikey:{e}"))?
}

pub(super) fn to_hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub(super) fn from_hex(s: &str) -> Option<Vec<u8>> {
    let s: String = s.chars().filter(|c| !c.is_whitespace() && *c != '-').collect();
    if !s.len().is_multiple_of(2) {
        return None;
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(s.get(i..i + 2)?, 16).ok()).collect()
}

/// Write an HMAC-SHA1 challenge-response secret to a free slot, like `ykman otp chalresp 2`:
/// variable-length challenges (KeePassXC compatible), no touch, serial visible to the API
/// (KeePass clients find the key by its serial). Refuses a slot that holds anything.
/// `slot` given (the second key of a vault must use the same slot): only that one; else 2, then 1.
/// Afterwards the key must answer a challenge with exactly what the secret computes.
fn program(secret: Option<&str>, slot: Option<u8>) -> R<Programmed> {
    let mut bytes = [0u8; 20];
    match secret {
        Some(s) => {
            let mut v = from_hex(s).filter(|v| v.len() == 20).ok_or("yubikey:secret")?;
            bytes.copy_from_slice(&v);
            v.zeroize();
        }
        None => OsRng.fill_bytes(&mut bytes),
    }
    let key = HmacKey::from_slice(&bytes);
    let hex = to_hex(&bytes);
    bytes.zeroize();

    let (mut cr, dev) = device()?;
    let st = cr.slot_status(&dev).map_err(yubikey_err)?;
    if st.firmware < (2, 2, 0) {
        return Err("yubikey:firmware".into());
    }
    let used = [st.slot1, st.slot2];
    let n = match slot {
        Some(n @ (1 | 2)) if !used[usize::from(n - 1)] => n,
        Some(n @ (1 | 2)) => return Err(format!("yubikey:slot_used_{n}")),
        Some(_) => return Err("yubikey:slot".into()),
        None => free_slot(used).ok_or("yubikey:slots_used")?,
    };
    let (command, target) = if n == 1 { (Command::Configuration1, Slot::Slot1) } else { (Command::Configuration2, Slot::Slot2) };
    let mut cfg = DeviceModeConfig::default();
    cfg.challenge_response_hmac(&key, true, false);
    cfg.ext_flags = ExtendedFlags::SERIAL_API_VISIBLE | ExtendedFlags::ALLOW_UPDATE;
    cr.write_config(Config::new_from(dev.clone()).set_command(command), &mut cfg).map_err(yubikey_err)?;
    log::info!("yubikey: slot {n} set up for challenge-response");

    let challenge = b"AnotherKeepass setup check";
    let conf = Config::new_from(dev).set_variable_size(true).set_mode(Mode::Sha1).set_slot(target);
    let answer = cr.challenge_response_hmac(challenge, conf).map_err(yubikey_err)?;
    if !answer.check(&key, challenge) {
        return Err(yubikey_err("the key answers differently than the secret written to it"));
    }
    Ok(Programmed { code: hex, slot: n })
}

/// Set up a free slot of the key plugged in. `secret` (hex) writes that secret into `slot` (a
/// second, backup key for the same vaults); without it a new random one into the first free slot.
/// Returns the secret once, as recovery code, and the slot used.
#[tauri::command]
pub async fn yubikey_program(secret: Option<String>, slot: Option<u8>) -> R<Programmed> {
    tauri::async_runtime::spawn_blocking(move || program(secret.as_deref(), slot)).await.map_err(|e| format!("yubikey:{e}"))?
}

#[cfg(test)]
mod slot_tests {
    use super::free_slot;

    #[test]
    fn slot_two_first_then_one() {
        assert_eq!(free_slot([false, false]), Some(2));
        assert_eq!(free_slot([true, false]), Some(2));
        assert_eq!(free_slot([false, true]), Some(1));
        assert_eq!(free_slot([true, true]), None);
    }
}

/// Add, change or drop the YubiKey of an open vault. `current` must open the file as it is:
/// a mistyped password must never become the vault's new key.
pub(super) fn set_yubikey(state: &Vaults, id: &str, current: DatabaseKey, new: DatabaseKey) -> R<()> {
    let path = with_vault(state, id, |v| Ok(v.path.clone()))?;
    let mut f = fs::File::open(&path).map_err(|e| format!("io:{e}"))?;
    Database::open(&mut f, current).map_err(open_err)?;
    change_key(state, id, new, opens_with)
}

#[tauri::command]
pub async fn vault_set_yubikey(
    state: tauri::State<'_, Vaults>,
    id: String,
    password: Option<String>,
    keyfile: Option<String>,
    old_slot: Option<String>,
    new_slot: Option<String>,
) -> R<()> {
    // the YubiKey answers over USB: not on the async runtime
    let (current, new) = tauri::async_runtime::spawn_blocking(move || {
        Ok::<_, String>((
            make_key(password.as_deref(), keyfile.as_deref(), old_slot.as_deref())?,
            make_key(password.as_deref(), keyfile.as_deref(), new_slot.as_deref())?,
        ))
    })
    .await
    .map_err(|e| format!("open:{e}"))??;
    let state = state.inner();
    set_yubikey(state, &id, current, new)
}
