//! The protocol between AnotherKeepass and its own browser extension (`extension/`), over the
//! local WebSocket (`browser_ws`). Messages are JSON; payloads are NaCl `crypto_box` encrypted with
//! per-session keys. Associations and per-entry permissions live in the .kdbx under the same keys
//! KeePassXC uses (`KPXC_BROWSER_*`, "KeePassXC-Browser Settings"), so existing pairings stay valid
//! and a vault shared with KeePassXC keeps its browser data.

use std::collections::HashMap;

use base64::{Engine, engine::general_purpose::STANDARD as B64};
use crypto_box::{
    PublicKey, SalsaBox, SecretKey,
    aead::{Aead, OsRng, rand_core::RngCore},
};
use keepass::Database;
use keepass::db::{CustomDataItem, CustomDataValue, Entry, EntryId, GroupId, Times, fields};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::passkeys;
use crate::vault::{OpenVault, VaultDto, Vaults};

mod actions;
mod items;
pub mod known;
#[cfg(test)]
pub(crate) mod tests;
mod webauthn;

use actions::*;
use items::*;
use known::{Browsers, Known};
use webauthn::*;

/// Reported to the extension with every answer.
pub const PROTOCOL_VERSION: &str = "2.7.10";
const ASSOC_PREFIX: &str = "KPXC_BROWSER_";
/// "true" next to an association: that connection gets every matching login without asking
const TRUST_PREFIX: &str = "AKP_BROWSER_TRUST_";
const ENTRY_SETTINGS: &str = "KeePassXC-Browser Settings";
const DEFAULT_GROUP: &str = "KeePassXC-Browser Passwords";
const ADDITIONAL_URL: &str = "KP2A_URL";

// error codes of the protocol
const E_DB_NOT_OPENED: u32 = 1;
const E_HASH_NOT_RECEIVED: u32 = 2;
const E_CLIENT_KEY_NOT_RECEIVED: u32 = 3;
const E_CANNOT_DECRYPT: u32 = 4;
const E_CANCELLED_OR_DENIED: u32 = 6;
const E_ASSOCIATION_FAILED: u32 = 8;
const E_INCORRECT_ACTION: u32 = 12;
const E_NO_URL: u32 = 14;
const E_NO_LOGINS: u32 = 15;
const E_CANNOT_CREATE_GROUP: u32 = 17;
const E_NO_VALID_UUID: u32 = 18;
const E_ALL_DENIED: u32 = 19;

fn error_text(code: u32) -> &'static str {
    match code {
        E_DB_NOT_OPENED => "Database not opened",
        E_HASH_NOT_RECEIVED => "Database hash not available",
        E_CLIENT_KEY_NOT_RECEIVED => "Client public key not received",
        E_CANNOT_DECRYPT => "Cannot decrypt message",
        E_CANCELLED_OR_DENIED => "Action cancelled or denied",
        E_ASSOCIATION_FAILED => "Association failed",
        E_INCORRECT_ACTION => "Incorrect action",
        E_NO_URL => "No URL provided",
        E_NO_LOGINS => "No logins found",
        E_CANNOT_CREATE_GROUP => "Cannot create new group",
        E_NO_VALID_UUID => "No valid UUID provided",
        E_ALL_DENIED => "Access to all entries is denied",
        _ => "Unknown error",
    }
}

/// Browser-related options (mirrored from the settings page via desktop.json).
#[derive(Clone, Debug, Default)]
pub struct BrowserPrefs {
    pub enabled: bool,
    pub unlock: bool,
    pub match_scheme: bool,
    pub best_match: bool,
    pub allow_expired: bool,
    pub search_all: bool,
    pub no_access_confirm: bool,
    pub update_no_confirm: bool,
    /// passkeys also for http://localhost (development)
    pub localhost_passkeys: bool,
    pub page: PageOptions,
}

/// How the extension behaves on web pages (`akp-settings`). Off by default only for the tests;
/// the app's defaults are in `desktop.rs`.
#[derive(Clone, Copy, Debug, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageOptions {
    pub icon: bool,
    pub auto_list: bool,
    pub offer_save: bool,
    pub cards: bool,
    pub animations: bool,
    pub copy_totp: bool,
    pub submit: bool,
}

/// Questions for the user. Answers come back as JSON (None = denied / timed out).
pub enum Ask {
    /// `origin`: the browser extension asking (`chrome-extension://…`, `moz-extension://…`)
    Associate {
        origin: Option<String>,
    },
    Access {
        host: String,
        entries: Vec<Value>,
    },
    Update {
        title: String,
        username: String,
    },
    /// new passkey; `existing` = entries of the same account that could take it instead
    PasskeyRegister {
        rp_id: String,
        username: String,
        existing: Vec<Value>,
    },
    /// sign in with one of these passkeys
    PasskeyGet {
        rp_id: String,
        entries: Vec<Value>,
    },
    /// own extension: fill a card or an address (`what`: "card" | "identity") into `site`
    Fill {
        what: &'static str,
        title: String,
        site: String,
    },
}

/// What the protocol needs from the app (implemented by the Tauri app and by tests).
pub trait Host: Send + Sync + 'static {
    fn vaults(&self) -> &Vaults;
    fn prefs(&self) -> BrowserPrefs;
    /// vault the extension talks to (its hash identifies the "database")
    fn active_vault(&self) -> Option<String>;
    fn ask(&self, ask: Ask) -> Option<Value>;
    fn vault_changed(&self, dto: VaultDto);
    fn lock_all(&self);
    fn show_window(&self);
    /// browsers the app itself remembers (None: only the entry in the vault file)
    fn known_browsers(&self) -> Option<&Browsers> {
        None
    }
    /// own extension: open the app's quick search. False where there is none.
    fn show_search(&self) -> bool {
        false
    }
    /// entries handed to the extension count as used (KeePass "last access", desktop list)
    fn entry_used(&self, _v: &mut OpenVault, _vault: &str, _id: EntryId) {}
    /// own extension: put text on the clipboard the app's way (no clipboard history; a secret
    /// is cleared after the app's timeout). False where there is no clipboard.
    fn copy_to_clipboard(&self, _text: String, _secret: bool) -> bool {
        false
    }
}

// ---------------------------------------------------------------- session crypto

pub struct Session {
    secret: SecretKey,
    client: Option<PublicKey>,
    client_b64: String,
    associated: bool,
    /// extension origin (`chrome-extension://…`) when it came over the WebSocket
    pub origin: Option<String>,
    /// vaults this client proved an association for (associate / test-associate)
    vaults: std::collections::HashSet<String>,
}

impl Default for Session {
    fn default() -> Self {
        Self {
            secret: SecretKey::generate(&mut OsRng),
            client: None,
            client_b64: String::new(),
            associated: false,
            origin: None,
            vaults: Default::default(),
        }
    }
}

/// libsodium's sodium_increment: little-endian +1 over the whole nonce.
pub fn increment(nonce: &[u8]) -> Vec<u8> {
    let mut n = nonce.to_vec();
    for b in n.iter_mut() {
        let (v, carry) = b.overflowing_add(1);
        *b = v;
        if !carry {
            break;
        }
    }
    n
}

fn nonce_of(v: &Value) -> Option<[u8; 24]> {
    B64.decode(v["nonce"].as_str()?).ok()?.try_into().ok()
}

fn error_reply(action: &str, code: u32) -> Value {
    json!({ "action": action, "errorCode": code.to_string(), "error": error_text(code) })
}

/// Database identity for the extension: SHA-256 (hex) of the root group UUID as 32 hex chars.
pub fn db_hash(db: &Database) -> String {
    // server accounts are rebuilt on every sync: hash their stable account id instead of the root uuid
    if let Some(account) = cd_string(db.meta.custom_data.get(crate::bitwarden::CD_ACCOUNT)) {
        return hex(&Sha256::digest(account.as_bytes()));
    }
    hex(&Sha256::digest(db.root().id().uuid().simple().to_string().as_bytes()))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn uuid_hex(id: Uuid) -> String {
    id.simple().to_string()
}

fn parse_uuid_hex(s: &str) -> Option<Uuid> {
    Uuid::parse_str(s).ok()
}

/// One incoming message → one reply. May block on user confirmation (`Host::ask`).
pub fn handle(host: &dyn Host, s: &mut Session, req: &Value) -> Value {
    let action = req["action"].as_str().unwrap_or_default().to_string();

    if action == "change-public-keys" {
        let (Some(key), Some(nonce)) = (req["publicKey"].as_str(), nonce_of(req)) else {
            return error_reply(&action, E_CLIENT_KEY_NOT_RECEIVED);
        };
        let Some(pk) = B64.decode(key).ok().and_then(|b| PublicKey::from_slice(&b).ok()) else {
            return error_reply(&action, E_CLIENT_KEY_NOT_RECEIVED);
        };
        // new keys, new session; where the connection comes from (the WebSocket's extension origin) stays
        let origin = s.origin.take();
        *s = Session { client: Some(pk), client_b64: key.to_string(), origin, ..Session::default() };
        return json!({
            "action": action,
            "version": PROTOCOL_VERSION,
            "publicKey": B64.encode(s.secret.public_key().as_bytes()),
            "nonce": B64.encode(increment(&nonce)),
            "success": "true",
        });
    }

    let Some(client) = s.client.clone() else { return error_reply(&action, E_CLIENT_KEY_NOT_RECEIVED) };
    let Some(nonce) = nonce_of(req) else { return error_reply(&action, E_CANNOT_DECRYPT) };
    let cbox = SalsaBox::new(&client, &s.secret);
    let payload: Value = match req["message"].as_str() {
        Some(m) => match B64.decode(m).ok().and_then(|ct| cbox.decrypt(&nonce.into(), ct.as_slice()).ok()) {
            Some(plain) => serde_json::from_slice(&plain).unwrap_or(Value::Null),
            None => return error_reply(&action, E_CANNOT_DECRYPT),
        },
        // only the key exchange travels unencrypted; anything else is refused
        None => return error_reply(&action, E_CANNOT_DECRYPT),
    };
    let p = &payload;

    // no vault data in it, and the extension needs it while the vault is locked too
    if action == "akp-settings" {
        return reply(&action, &cbox, &nonce, params(&[("options", json!(host.prefs().page))]));
    }

    let open = host.vaults().0.lock().map(|m| !m.is_empty()).unwrap_or(false);
    if !open {
        // a click on the extension's "Unlock" always brings the window up; the setting is about
        // the extension asking by itself (shortcut, saving a login)
        let clicked = p["clicked"].as_str() == Some("true");
        if p["triggerUnlock"].as_str() == Some("true") && (clicked || host.prefs().unlock) {
            host.show_window();
        }
        return error_reply(&action, E_DB_NOT_OPENED);
    }

    let result = match action.as_str() {
        "get-databasehash" => active_hash(host).map(|h| params(&[("hash", json!(h))])).ok_or(E_HASH_NOT_RECEIVED),
        "associate" => associate(host, s, p),
        "test-associate" => test_associate(host, s, p),
        "get-logins" => get_logins(host, s, p),
        "akp-count-logins" => count_logins(host, s, p),
        "generate-password" => Ok(generate_password()),
        "set-login" => set_login(host, s, p),
        "lock-database" if s.associated => {
            host.lock_all();
            Ok(Map::new())
        }
        "lock-database" => Err(E_ASSOCIATION_FAILED),
        "get-totp" => get_totp(host, s, p),
        "passkeys-register" => passkeys_register(host, s, p),
        "passkeys-get" => passkeys_get(host, s, p),
        // cards, addresses, clipboard
        "akp-get-cards" => list_items(host, s, p, Kind::Card),
        "akp-get-card" => get_item(host, s, p, Kind::Card),
        "akp-get-identities" => list_items(host, s, p, Kind::Identity),
        "akp-get-identity" => get_item(host, s, p, Kind::Identity),
        "akp-copy" => copy(host, s, p),
        "akp-search" => search(host, s),
        _ => Err(E_INCORRECT_ACTION),
    };
    if action.starts_with("passkeys-") {
        note_passkey(&action, p, &result);
    }
    if action == "set-login" {
        // the site and how it ended, never the user name or password
        let site = p["url"].as_str().and_then(|u| url::Url::parse(u).ok()).and_then(|u| u.host_str().map(String::from)).unwrap_or_default();
        let what = if p["uuid"].as_str().is_some_and(|u| !u.is_empty()) { "update" } else { "new" };
        match &result {
            Ok(_) => log::info!("set-login {site} ({what}): saved"),
            Err(code) => log::warn!("set-login {site} ({what}): error {code}"),
        }
    }

    match result {
        Ok(m) => reply(&action, &cbox, &nonce, m),
        Err(code) => error_reply(&action, code),
    }
}

/// Says in the log how a passkey request ended: the site and an error code, never keys or names.
/// Without it a refused request only shows as the browser's own dialog (Windows Hello).
fn note_passkey(action: &str, p: &Value, result: &ActionResult) {
    let site = p["origin"].as_str().and_then(|o| url::Url::parse(o).ok()).and_then(|u| u.host_str().map(String::from)).unwrap_or_default();
    let outcome = match result {
        Ok(m) => match m.get("response") {
            Some(r) if r["id"].is_string() => "done".to_string(),
            Some(r) => format!("refused, code {}", r["errorCode"]),
            None => "no answer".to_string(),
        },
        Err(code) => format!("error {code}"),
    };
    log::info!("{action} {site}: {outcome}");
}

/// A successful answer: encrypted, with the request's nonce + 1.
fn reply(action: &str, cbox: &SalsaBox, nonce: &[u8; 24], mut m: Map<String, Value>) -> Value {
    let next = increment(nonce);
    m.insert("version".into(), json!(PROTOCOL_VERSION));
    m.insert("success".into(), json!("true"));
    m.insert("nonce".into(), json!(B64.encode(&next)));
    let plain = serde_json::to_vec(&Value::Object(m)).unwrap_or_default();
    match cbox.encrypt(next.as_slice().into(), plain.as_slice()) {
        Ok(ct) => json!({ "action": action, "message": B64.encode(ct), "nonce": B64.encode(&next) }),
        Err(_) => error_reply(action, 7),
    }
}

/// One browser connection (the name the user gave it at pairing): from the app's own list and the
/// open vaults.
#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Connection {
    pub name: String,
    /// open vaults that have it in their file
    pub vaults: Vec<String>,
    /// "allow all" is on somewhere
    pub trusted: bool,
    /// when the app remembered it (seconds since 1970); None: only in a vault file
    pub added: Option<i64>,
}

pub fn connections(host: &dyn Host) -> Vec<Connection> {
    let Ok(map) = host.vaults().0.lock() else { return vec![] };
    let mut all: std::collections::BTreeMap<String, Connection> = Default::default();
    let empty = |name: &str| Connection { name: name.to_string(), vaults: vec![], trusted: false, added: None };
    for b in host.known_browsers().map(Browsers::all).unwrap_or_default() {
        let c = all.entry(b.name.clone()).or_insert_with(|| empty(&b.name));
        c.trusted |= b.trust;
        c.added = c.added.max(Some(b.added));
    }
    for (vid, v) in map.iter() {
        for name in v.db().meta.custom_data.keys().filter_map(|k| k.strip_prefix(ASSOC_PREFIX)) {
            let c = all.entry(name.to_string()).or_insert_with(|| empty(name));
            c.vaults.push(vid.clone());
            c.trusted |= vault_trusts(v, name);
        }
    }
    all.into_values().collect()
}

/// Removes one connection (and its "allow all"): from the app's list and from the open vaults,
/// there also under other names the same browser has.
pub fn remove_connection(host: &dyn Host, name: &str) {
    let Ok(mut map) = host.vaults().0.lock() else { return };
    let mut keys = host.known_browsers().map(|k| k.remove(name)).unwrap_or_default();
    keys.extend(map.values().filter_map(|v| cd_string(v.db().meta.custom_data.get(&format!("{ASSOC_PREFIX}{name}")))));
    for (id, v) in map.iter_mut() {
        let mut names: Vec<String> = keys.iter().filter_map(|key| actions::name_of(v.db(), key)).collect();
        names.push(name.to_string());
        let cd = &mut v.db_mut().meta.custom_data;
        let before = cd.len();
        // a vault may have the same key under several names
        for key in &keys {
            names.extend(
                cd.iter()
                    .filter(|(_, item)| cd_string(Some(item)).as_deref() == Some(key))
                    .filter_map(|(k, _)| k.strip_prefix(ASSOC_PREFIX).map(String::from)),
            );
        }
        for n in &names {
            cd.remove(&format!("{ASSOC_PREFIX}{n}"));
            cd.remove(&format!("{TRUST_PREFIX}{n}"));
        }
        if cd.len() != before {
            let _ = save_and_notify(host, id, v);
        }
    }
}

/// A save that merges with a changed file must not drop connections: the KDBX merge leaves the
/// database's custom data alone, so ours are carried over.
pub(crate) fn keep_connections(ours: &Database, merged: &mut Database) {
    for (k, item) in &ours.meta.custom_data {
        if k.starts_with(ASSOC_PREFIX) || k.starts_with(TRUST_PREFIX) {
            merged.meta.custom_data.insert(k.clone(), item.clone());
        }
    }
}

fn params(kv: &[(&str, Value)]) -> Map<String, Value> {
    kv.iter().map(|(k, v)| (k.to_string(), v.clone())).collect()
}

type ActionResult = Result<Map<String, Value>, u32>;

// ---------------------------------------------------------------- vault access helpers

fn active_id(host: &dyn Host) -> Option<String> {
    let map = host.vaults().0.lock().ok()?;
    host.active_vault().filter(|id| map.contains_key(id)).or_else(|| map.keys().next().cloned())
}

fn active_hash(host: &dyn Host) -> Option<String> {
    let id = active_id(host)?;
    let map = host.vaults().0.lock().ok()?;
    Some(db_hash(map.get(&id)?.db()))
}

fn cd_string(item: Option<&CustomDataItem>) -> Option<String> {
    crate::vault::cd_text(item)
}

fn cd_item(s: String) -> CustomDataItem {
    CustomDataItem { value: Some(CustomDataValue::String(s)), last_modification_time: Some(Times::now()) }
}

/// Persist a vault after a browser change and refresh the UI.
fn save_and_notify(host: &dyn Host, id: &str, v: &mut OpenVault) -> Result<(), u32> {
    v.persist().map_err(|e| {
        // e.g. the YubiKey of the vault is not plugged in, or the file cannot be written
        log::warn!("browser change not saved: {e}");
        E_CANCELLED_OR_DENIED
    })?;
    host.vault_changed(v.listing(id));
    Ok(())
}

fn known_browser(host: &dyn Host, key: &str) -> Option<Known> {
    host.known_browsers()?.find(key)
}

/// Vaults the extension's keys may use: every open one for a browser the app remembers, else the
/// ones whose file holds the association.
fn associated_vaults(host: &dyn Host, keys: &[(String, String)]) -> Vec<String> {
    let remembered = keys.iter().any(|(_, key)| known_browser(host, key).is_some());
    let Ok(map) = host.vaults().0.lock() else { return vec![] };
    map.iter()
        .filter(|(_, v)| {
            remembered
                || keys
                    .iter()
                    .any(|(id, key)| cd_string(v.db().meta.custom_data.get(&format!("{ASSOC_PREFIX}{id}"))).as_deref() == Some(key))
        })
        .map(|(id, _)| id.clone())
        .collect()
}

/// Association names (ids) of the extension's keys that match this vault.
fn matching_ids(v: &OpenVault, keys: &[(String, String)]) -> Vec<String> {
    keys.iter()
        .filter(|(id, key)| cd_string(v.db().meta.custom_data.get(&format!("{ASSOC_PREFIX}{id}"))).as_deref() == Some(key))
        .map(|(id, _)| id.clone())
        .collect()
}

fn vault_trusts(v: &OpenVault, id: &str) -> bool {
    cd_string(v.db().meta.custom_data.get(&format!("{TRUST_PREFIX}{id}"))).as_deref() == Some("true")
}

/// One of these connections may read every login of the vault without asking.
fn trusted(host: &dyn Host, v: &OpenVault, keys: &[(String, String)]) -> bool {
    keys.iter().any(|(_, key)| known_browser(host, key).is_some_and(|b| b.trust))
        || matching_ids(v, keys).iter().any(|id| vault_trusts(v, id))
}

/// "Allow all": the app and these vaults trust the connections the keys belong to from now on.
fn trust_connection(host: &dyn Host, vault_ids: &[String], keys: &[(String, String)]) {
    if let Some(known) = host.known_browsers() {
        known.trust(keys);
    }
    let Ok(mut map) = host.vaults().0.lock() else { return };
    for vid in vault_ids {
        let Some(v) = map.get_mut(vid) else { continue };
        let ids = matching_ids(v, keys);
        for id in &ids {
            v.db_mut().meta.custom_data.insert(format!("{TRUST_PREFIX}{id}"), cd_item("true".into()));
        }
        if !ids.is_empty() {
            let _ = save_and_notify(host, vid, v);
        }
    }
}

/// Removes all browser connections (and their "trust all"), from the app and the open vaults;
/// returns how many there were.
pub fn forget_connections(host: &dyn Host) -> usize {
    let count = connections(host).len();
    let Ok(mut map) = host.vaults().0.lock() else { return 0 };
    if let Some(known) = host.known_browsers() {
        known.clear();
    }
    for (id, v) in map.iter_mut() {
        let cd = &mut v.db_mut().meta.custom_data;
        let before = cd.len();
        cd.retain(|k, _| !k.starts_with(ASSOC_PREFIX) && !k.starts_with(TRUST_PREFIX));
        if cd.len() != before {
            let _ = save_and_notify(host, id, v);
        }
    }
    count
}

/// Vaults a client may touch by entry UUID: the ones it proved an association for.
fn allowed_vaults(host: &dyn Host, s: &Session, p: &Value) -> std::collections::HashSet<String> {
    let mut v = s.vaults.clone();
    v.extend(associated_vaults(host, &keys_of(p)));
    v
}

fn keys_of(p: &Value) -> Vec<(String, String)> {
    p["keys"]
        .as_array()
        .map(|a| a.iter().filter_map(|k| Some((k["id"].as_str()?.to_string(), k["key"].as_str()?.to_string()))).collect())
        .unwrap_or_default()
}
