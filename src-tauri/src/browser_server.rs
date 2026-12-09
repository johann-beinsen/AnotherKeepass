//! Local socket server for the browser extension, plus the app side of `browser::Host`
//! (user confirmations, UI refresh) and native-messaging manifest registration.
//! Uses KeePassXC's socket name, so KeePassXC's own keepassxc-proxy reaches us too.

use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc,
    },
    time::Duration,
};

use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    sync::broadcast,
};

use crate::{
    browser::{self, Ask, BrowserPrefs, Host, Session},
    desktop,
    vault::{OpenVault, VaultDto, Vaults},
};

// ---------------------------------------------------------------- socket name

#[cfg(windows)]
pub fn pipe_name() -> String {
    // same pipe as KeePassXC 2.7 (checked against an installed KeePassXC), so keepassxc-proxy finds us;
    // AKP_PIPE_NAME overrides it for tests next to a running KeePassXC
    std::env::var("AKP_PIPE_NAME")
        .unwrap_or_else(|_| format!(r"\\.\pipe\org.keepassxc.KeePassXC.BrowserServer_{}", std::env::var("USERNAME").unwrap_or_default()))
}

/// Numeric id of the user running this process (Linux; None where /proc is missing).
#[cfg(unix)]
pub fn my_uid() -> Option<u32> {
    use std::os::unix::fs::MetadataExt;
    std::fs::metadata("/proc/self").ok().map(|m| m.uid())
}

/// KeePassXC's place in the user's runtime dir. Without one the socket goes to a folder of our
/// own in the temp dir (made private in `listen_first`), never straight into the shared /tmp.
#[cfg(unix)]
pub fn socket_path() -> std::path::PathBuf {
    let base = std::env::var_os("XDG_RUNTIME_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| std::env::temp_dir().join(format!("akp-{}", my_uid().unwrap_or(0))));
    base.join("app/org.keepassxc.KeePassXC/org.keepassxc.KeePassXC.BrowserServer")
}

/// A folder only this user can enter; refuses one that belongs to somebody else.
#[cfg(unix)]
fn private_dir(dir: &std::path::Path) -> std::io::Result<()> {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    std::fs::create_dir_all(dir)?;
    let owner = std::fs::metadata(dir)?.uid();
    if my_uid().is_some_and(|me| owner != me) {
        return Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "socket folder belongs to another user"));
    }
    std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
}

// ---------------------------------------------------------------- notifications

static NOTIFY: OnceLock<broadcast::Sender<String>> = OnceLock::new();

/// The broadcast both servers (pipe and WebSocket) forward to their clients.
pub fn notes() -> broadcast::Sender<String> {
    NOTIFY.get_or_init(|| broadcast::channel(16).0).clone()
}

/// "database-locked" / "database-unlocked" go unencrypted to every connected extension.
pub fn notify(action: &str) {
    if let Some(tx) = NOTIFY.get() {
        let _ = tx.send(json!({ "action": action }).to_string());
    }
}

// ---------------------------------------------------------------- app host

pub struct AppHost {
    app: AppHandle,
    pending: Mutex<HashMap<u64, mpsc::Sender<Option<Value>>>>,
    next: AtomicU64,
    pub active: Mutex<Option<String>>,
    started: AtomicBool,
}

impl AppHost {
    pub fn new(app: AppHandle) -> Self {
        Self { app, pending: Mutex::default(), next: AtomicU64::new(1), active: Mutex::default(), started: AtomicBool::new(false) }
    }
}

impl Host for AppHost {
    fn vaults(&self) -> &Vaults {
        self.app.state::<Vaults>().inner()
    }
    fn prefs(&self) -> BrowserPrefs {
        let p = desktop::prefs(&self.app);
        BrowserPrefs {
            enabled: p.browser_enabled,
            unlock: p.b_unlock,
            match_scheme: p.b_match_scheme,
            best_match: p.b_best_match,
            allow_expired: p.b_allow_expired,
            search_all: p.b_search_all,
            no_access_confirm: p.b_no_access_confirm,
            update_no_confirm: p.b_update_no_confirm,
            kph: p.b_kph,
            skip_basic_auth: p.b_skip_basic_auth,
            localhost_passkeys: p.b_localhost_passkeys,
            own_extension: p.b_own_extension,
        }
    }
    fn active_vault(&self) -> Option<String> {
        self.active.lock().ok()?.clone()
    }
    fn ask(&self, ask: Ask) -> Option<Value> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        self.pending.lock().ok()?.insert(id, tx);
        let payload = match ask {
            Ask::Associate { origin } => json!({ "id": id, "kind": "associate", "origin": origin }),
            Ask::Access { host, entries } => json!({ "id": id, "kind": "access", "host": host, "entries": entries }),
            Ask::Update { title, username } => json!({ "id": id, "kind": "update", "title": title, "username": username }),
            Ask::Delete { title, username } => json!({ "id": id, "kind": "delete", "title": title, "username": username }),
            Ask::PasskeyRegister { rp_id, username, existing } => {
                json!({ "id": id, "kind": "passkeyRegister", "rpId": rp_id, "username": username, "existing": existing })
            }
            Ask::PasskeyGet { rp_id, entries } => json!({ "id": id, "kind": "passkeyGet", "rpId": rp_id, "entries": entries }),
            Ask::Fill { what, title, site } => json!({ "id": id, "kind": "fill", "what": what, "title": title, "site": site }),
        };
        let _ = self.app.emit("akp-browser-ask", payload);
        desktop::show_main(&self.app);
        // the extension waits as well; give the user two minutes
        let answer = rx.recv_timeout(Duration::from_secs(120)).ok().flatten();
        // still pending = nobody answered in time: take the dialog away, a late click would go nowhere
        if self.pending.lock().ok()?.remove(&id).is_some() {
            let _ = self.app.emit("akp-browser-ask-gone", id);
        }
        answer
    }
    fn copy_to_clipboard(&self, text: String, secret: bool) -> bool {
        let p = desktop::prefs(&self.app);
        let clear_after = (secret && p.clipboard_clear).then_some(p.clipboard_seconds.max(1));
        crate::clipboard::copy_secret(text, clear_after).is_ok()
    }
    fn vault_changed(&self, dto: VaultDto) {
        let _ = self.app.emit("akp-vault-updated", dto);
    }
    fn lock_all(&self) {
        desktop::lock_all(&self.app);
    }
    fn show_window(&self) {
        desktop::show_for_unlock(&self.app);
    }
    fn autotype_search(&self, search: &str) {
        crate::autotype::request(&self.app, search);
    }
    fn entry_used(&self, v: &mut OpenVault, vault: &str, id: keepass::db::EntryId) {
        crate::vault::mark_used(&self.app, v, vault, id);
    }
}

#[tauri::command]
pub fn browser_answer(host: tauri::State<'_, Arc<AppHost>>, id: u64, answer: Option<Value>) {
    if let Some(tx) = host.pending.lock().ok().and_then(|mut p| p.remove(&id)) {
        let _ = tx.send(answer);
    }
}

/// Settings: forget every browser connection of the open vaults (they have to pair again).
#[tauri::command]
pub fn browser_forget(host: tauri::State<'_, Arc<AppHost>>) -> usize {
    crate::browser::forget_connections(host.inner().as_ref())
}

#[tauri::command]
pub fn browser_set_active(host: tauri::State<'_, Arc<AppHost>>, vault: Option<String>) {
    if let Ok(mut a) = host.active.lock() {
        *a = vault;
    }
}

// ---------------------------------------------------------------- server

/// Start once; returns a readable problem if the socket is taken (e.g. KeePassXC running).
pub fn start(host: Arc<AppHost>) -> Result<(), String> {
    if host.started.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    let tx = notes();
    let first = listen_first().map_err(|e| {
        host.started.store(false, Ordering::SeqCst);
        format!("browser:{e}")
    })?;
    tauri::async_runtime::spawn(accept_loop(first, host, tx));
    Ok(())
}

/// Enter a tokio runtime for socket creation: the current one (tests) or Tauri's.
fn with_runtime<T>(f: impl FnOnce() -> T) -> T {
    match tokio::runtime::Handle::try_current() {
        Ok(_) => f(),
        Err(_) => {
            let _guard = tauri::async_runtime::handle().inner().enter();
            f()
        }
    }
}

#[cfg(windows)]
type Listener = tokio::net::windows::named_pipe::NamedPipeServer;
#[cfg(unix)]
type Listener = tokio::net::UnixListener;

/// Pipe instance that only the current user (and SYSTEM) can open; remote clients refused.
#[cfg(windows)]
fn create_pipe(first: bool) -> std::io::Result<Listener> {
    create_pipe_named(&pipe_name(), first)
}

#[cfg(windows)]
fn create_pipe_named(name: &str, first: bool) -> std::io::Result<Listener> {
    use windows_sys::Win32::Security::SECURITY_ATTRIBUTES;
    let sd = crate::hardening::security_descriptor("D:P(A;;GA;;;OW)(A;;GA;;;SY)").map_err(std::io::Error::other)?;
    let mut sa =
        SECURITY_ATTRIBUTES { nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: sd, bInheritHandle: 0 };
    let r = unsafe {
        tokio::net::windows::named_pipe::ServerOptions::new()
            .first_pipe_instance(first)
            .reject_remote_clients(true)
            .create_with_security_attributes_raw(name, &mut sa as *mut _ as *mut std::ffi::c_void)
    };
    unsafe { windows_sys::Win32::Foundation::LocalFree(sd as _) };
    r
}

#[cfg(windows)]
fn listen_first() -> std::io::Result<Listener> {
    // first_pipe_instance fails if someone (KeePassXC) already serves this name
    with_runtime(|| create_pipe(true))
}

#[cfg(unix)]
fn listen_first() -> std::io::Result<Listener> {
    let path = socket_path();
    if std::env::var_os("XDG_RUNTIME_DIR").is_none()
        && let Some(base) = path.parent().and_then(|p| p.parent()).and_then(|p| p.parent())
    {
        private_dir(base)?; // our own folder in the shared temp dir
    }
    if let Some(dir) = path.parent() {
        private_dir(dir)?;
    }
    if std::os::unix::net::UnixStream::connect(&path).is_ok() {
        return Err(std::io::Error::new(std::io::ErrorKind::AddrInUse, "socket in use"));
    }
    let _ = std::fs::remove_file(&path);
    let l = with_runtime(|| tokio::net::UnixListener::bind(&path))?;
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))?;
    }
    // KeePassXC also links the classic path for older proxies
    if let Some(runtime) = path.parent().and_then(|p| p.parent()).and_then(|p| p.parent()) {
        let legacy = runtime.join("org.keepassxc.KeePassXC.BrowserServer");
        let _ = std::fs::remove_file(&legacy);
        let _ = std::os::unix::fs::symlink(&path, legacy);
    }
    Ok(l)
}

#[cfg(windows)]
async fn accept_loop(mut server: Listener, host: Arc<dyn Host>, tx: broadcast::Sender<String>) {
    loop {
        if server.connect().await.is_err() {
            continue;
        }
        let conn = server;
        server = match create_pipe(false) {
            Ok(s) => s,
            Err(e) => {
                log::error!("browser pipe: {e}");
                return;
            }
        };
        tokio::spawn(serve(conn, host.clone(), tx.subscribe()));
    }
}

#[cfg(unix)]
async fn accept_loop(listener: Listener, host: Arc<dyn Host>, tx: broadcast::Sender<String>) {
    while let Ok((conn, _)) = listener.accept().await {
        tokio::spawn(serve(conn, host.clone(), tx.subscribe()));
    }
}

/// One connection = one extension session. Messages are raw JSON (no framing), like KeePassXC.
async fn serve<S>(mut conn: S, host: Arc<dyn Host>, mut notes: broadcast::Receiver<String>)
where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
{
    let session = Arc::new(Mutex::new(Session::default()));
    let mut buf = Vec::new();
    let mut chunk = vec![0u8; 64 * 1024];
    loop {
        tokio::select! {
            n = conn.read(&mut chunk) => {
                let n = match n { Ok(0) | Err(_) => return, Ok(n) => n };
                buf.extend_from_slice(&chunk[..n]);
                if buf.len() > 4 * 1024 * 1024 { buf.clear(); continue; } // garbage guard
                // several requests may arrive in one read, one request over several reads
                for msg in crate::proxy::split_messages(&mut buf) {
                    let Ok(req) = serde_json::from_slice::<Value>(&msg) else { continue };
                    if !host.prefs().enabled {
                        return; // integration switched off: behave like no app is listening
                    }
                    let (h, s) = (host.clone(), session.clone());
                    // handlers may wait for the user (association / access dialogs)
                    let reply = tokio::task::spawn_blocking(move || {
                        let mut s = s.lock().unwrap_or_else(|p| p.into_inner());
                        browser::handle(&*h, &mut s, &req)
                    }).await.unwrap_or_else(|_| json!({ "error": "internal" }));
                    if conn.write_all(reply.to_string().as_bytes()).await.is_err() {
                        return;
                    }
                }
            }
            note = notes.recv() => {
                if let Ok(n) = note
                    && conn.write_all(n.as_bytes()).await.is_err() { return; }
            }
        }
    }
}

// ---------------------------------------------------------------- native messaging manifests

const HOST_NAME: &str = "org.keepassxc.keepassxc_browser";
const CHROMIUM_ORIGINS: [&str; 2] = [
    "chrome-extension://oboonakemofpalcgghocfoadofidjkkk/", // Chrome Web Store
    "chrome-extension://pdffhmdngciaglkoonimfcmckehcpafo/", // Edge Add-ons
];
const FIREFOX_ID: &str = "keepassxc-browser@keepassxc.org";

/// Where the Windows manifest files live. Inside an MSIX package new files under AppData are
/// redirected into the package's private folder, where browsers cannot read them, so the Store
/// version uses a folder in the user profile instead.
#[cfg(windows)]
fn manifest_dir() -> Option<std::path::PathBuf> {
    use std::path::PathBuf;
    if crate::packaged::is_packaged() {
        std::env::var_os("USERPROFILE").map(|d| PathBuf::from(d).join(".anotherkeepass"))
    } else {
        std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("AnotherKeepass"))
    }
}

/// One registry slot per browser family: (HKCU key, manifest file, firefox?, wanted)
#[cfg(windows)]
fn manifest_targets(p: &desktop::DesktopPrefs, dir: &std::path::Path) -> [(String, std::path::PathBuf, bool, bool); 4] {
    let on = p.browser_enabled && p.b_update_manifests;
    let slot = |base: &str, firefox: bool, enabled: bool| {
        let file = dir.join(if firefox { "native-firefox.json" } else { "native-chromium.json" });
        (format!(r"{base}\{HOST_NAME}"), file, firefox, on && enabled)
    };
    [
        slot(r"Software\Google\Chrome\NativeMessagingHosts", false, p.b_chrome || p.b_vivaldi || p.b_brave),
        slot(r"Software\Chromium\NativeMessagingHosts", false, p.b_chromium),
        slot(r"Software\Microsoft\Edge\NativeMessagingHosts", false, p.b_edge),
        slot(r"Software\Mozilla\NativeMessagingHosts", true, p.b_firefox || p.b_tor),
    ]
}

/// The registry value of a slot (the manifest file a browser would load)
#[cfg(windows)]
fn manifest_slot(key_path: &str) -> Option<String> {
    use winreg::{RegKey, enums::HKEY_CURRENT_USER};
    RegKey::predef(HKEY_CURRENT_USER).open_subkey(key_path).ok().and_then(|k| k.get_value("").ok())
}

/// Register (or remove) our exe as native-messaging host for the enabled browsers.
/// Previous values (usually KeePassXC's) are backed up and restored when switched off.
/// Inside an MSIX package HKCU is redirected both ways (writes go to a private copy, and keys
/// created outside after installation are not even visible), so there only the manifest files
/// are written and the user runs the registry part (`register_command`) once.
#[cfg(windows)]
pub fn sync_manifests(p: &desktop::DesktopPrefs) -> Vec<String> {
    use winreg::{RegKey, enums::HKEY_CURRENT_USER};
    let mut problems = Vec::new();
    let Some(dir) = manifest_dir() else {
        return vec!["manifest:no profile folder".into()];
    };
    let packaged = crate::packaged::is_packaged();
    let exe = if p.b_custom_proxy && !p.b_proxy_path.trim().is_empty() {
        std::path::PathBuf::from(p.b_proxy_path.trim())
    } else {
        crate::packaged::launch_path()
    };
    let backup_file = dir.join("manifest-backup.json");
    let mut backup: HashMap<String, String> =
        std::fs::read(&backup_file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let _ = std::fs::create_dir_all(&dir);
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    for (key_path, file, firefox, wanted) in manifest_targets(p, &dir) {
        if wanted {
            let manifest = if firefox {
                json!({ "name": HOST_NAME, "description": "AnotherKeepass browser integration", "path": exe, "type": "stdio", "allowed_extensions": [FIREFOX_ID] })
            } else {
                json!({ "name": HOST_NAME, "description": "AnotherKeepass browser integration", "path": exe, "type": "stdio", "allowed_origins": CHROMIUM_ORIGINS })
            };
            let bytes = serde_json::to_vec_pretty(&manifest).unwrap_or_default();
            if std::fs::read(&file).ok().as_ref() != Some(&bytes)
                && let Err(e) = std::fs::write(&file, &bytes)
            {
                problems.push(format!("manifest:{e}"));
                continue;
            }
        }
        if packaged {
            continue; // the registry part is the user's command
        }
        let current = manifest_slot(&key_path);
        let ours = current.as_deref() == Some(file.to_string_lossy().as_ref());
        if wanted && !ours {
            if let Some(prev) = current {
                backup.insert(key_path.clone(), prev);
            }
            match hkcu.create_subkey(&key_path) {
                Ok((k, _)) => {
                    let _ = k.set_value("", &file.to_string_lossy().to_string());
                }
                Err(e) => problems.push(format!("manifest:{e}")),
            }
        } else if !wanted && ours {
            // switched off: give the slot back to whoever had it (e.g. KeePassXC)
            match backup.remove(&key_path) {
                Some(prev) => {
                    if let Ok(k) = hkcu.open_subkey_with_flags(&key_path, winreg::enums::KEY_SET_VALUE) {
                        let _ = k.set_value("", &prev);
                    }
                }
                None => {
                    let _ = hkcu.delete_subkey(&key_path);
                }
            }
        }
    }
    if !packaged {
        let _ = std::fs::write(&backup_file, serde_json::to_vec(&backup).unwrap_or_default());
    }
    problems
}

/// Store version: PowerShell lines that bring the browsers' registry entries in line with the
/// settings. Registering keeps a previous entry (usually KeePassXC's) in the same key as
/// `AnotherKeepassPrevious`, switching off puts it back. The packaged app cannot read the real
/// HKCU, so the last line notes the registered slots in `registered.txt`, which it can read.
/// Empty when nothing is to do, and always outside a package (there the app writes the registry).
#[cfg(windows)]
pub fn register_command(p: &desktop::DesktopPrefs) -> String {
    if !crate::packaged::is_packaged() {
        return String::new();
    }
    let Some(dir) = manifest_dir() else { return String::new() };
    let state = dir.join("registered.txt");
    let registered: Vec<String> = std::fs::read_to_string(&state)
        .unwrap_or_default()
        .trim_start_matches('\u{feff}')
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect();
    let q = |s: &str| format!("'{}'", s.replace('\'', "''"));
    let mut lines = Vec::new();
    let mut now = Vec::new();
    for (key_path, file, _, wanted) in manifest_targets(p, &dir) {
        let (k, f) = (q(&format!(r"HKCU:\{key_path}")), q(&file.to_string_lossy()));
        let is = registered.contains(&key_path);
        if wanted {
            now.push(q(&key_path));
        }
        if wanted && !is {
            lines.push(format!(
                "$k={k}; $f={f}; $o=(Get-ItemProperty $k -EA 0).'(default)'; if ($o -ne $f) {{ if (-not (Test-Path $k)) {{ $null = New-Item $k -Force }}; if ($o) {{ Set-ItemProperty $k AnotherKeepassPrevious $o }}; Set-ItemProperty $k '(default)' $f }}"
            ));
        } else if !wanted && is {
            lines.push(format!(
                "$k={k}; $i=Get-ItemProperty $k -EA 0; if ($i.'(default)' -eq {f}) {{ if ($i.AnotherKeepassPrevious) {{ Set-ItemProperty $k '(default)' $i.AnotherKeepassPrevious; Remove-ItemProperty $k AnotherKeepassPrevious }} else {{ Remove-Item $k }} }}"
            ));
        }
    }
    if lines.is_empty() {
        return String::new();
    }
    let value = if now.is_empty() { "''".to_string() } else { now.join(",") };
    lines.push(format!("Set-Content -LiteralPath {} -Value {value}", q(&state.to_string_lossy())));
    lines.join("\n")
}

#[cfg(not(windows))]
pub fn register_command(_p: &desktop::DesktopPrefs) -> String {
    String::new()
}

/// For the browser settings of the Store version (see `register_command`)
#[tauri::command]
pub fn browser_register_command(app: AppHandle) -> String {
    register_command(&desktop::prefs(&app))
}

/// Linux: one manifest file per browser in its NativeMessagingHosts folder. A file that is not
/// ours (usually KeePassXC's) is kept as `.akp-backup` and put back when switched off.
#[cfg(target_os = "linux")]
pub fn sync_manifests(p: &desktop::DesktopPrefs) -> Vec<String> {
    use std::path::PathBuf;
    let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else { return vec!["manifest:no HOME".into()] };
    let config = std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".config"));
    // an AppImage runs from a new mount point every start: point at the AppImage file itself
    let exe = if p.b_custom_proxy && !p.b_proxy_path.trim().is_empty() {
        PathBuf::from(p.b_proxy_path.trim())
    } else {
        std::env::var_os("APPIMAGE").map(PathBuf::from).unwrap_or_else(|| std::env::current_exe().unwrap_or_default())
    };
    let on = p.browser_enabled && p.b_update_manifests;
    // (folder, firefox?, enabled)
    let targets = [
        (config.join("google-chrome/NativeMessagingHosts"), false, p.b_chrome),
        (config.join("chromium/NativeMessagingHosts"), false, p.b_chromium),
        (config.join("BraveSoftware/Brave-Browser/NativeMessagingHosts"), false, p.b_brave),
        (config.join("vivaldi/NativeMessagingHosts"), false, p.b_vivaldi),
        (config.join("microsoft-edge/NativeMessagingHosts"), false, p.b_edge),
        (home.join(".mozilla/native-messaging-hosts"), true, p.b_firefox),
    ];
    let mut problems = Vec::new();
    for (dir, firefox, enabled) in targets {
        let file = dir.join(format!("{HOST_NAME}.json"));
        let backup = dir.join(format!("{HOST_NAME}.json.akp-backup"));
        let current = std::fs::read(&file).ok();
        let ours = current
            .as_deref()
            .and_then(|b| serde_json::from_slice::<serde_json::Value>(b).ok())
            .is_some_and(|v| v["description"] == "AnotherKeepass browser integration");
        if on && enabled {
            let manifest = if firefox {
                json!({ "name": HOST_NAME, "description": "AnotherKeepass browser integration", "path": exe, "type": "stdio", "allowed_extensions": [FIREFOX_ID] })
            } else {
                json!({ "name": HOST_NAME, "description": "AnotherKeepass browser integration", "path": exe, "type": "stdio", "allowed_origins": CHROMIUM_ORIGINS })
            };
            let bytes = serde_json::to_vec_pretty(&manifest).unwrap_or_default();
            if current.as_ref() == Some(&bytes) {
                continue;
            }
            if let (Some(prev), false) = (&current, ours) {
                let _ = std::fs::write(&backup, prev);
            }
            if let Err(e) = std::fs::create_dir_all(&dir).and_then(|_| std::fs::write(&file, &bytes)) {
                problems.push(format!("manifest:{e}"));
            }
        } else if ours {
            // switched off: give the slot back to whoever had it (e.g. KeePassXC)
            let _ = if backup.exists() { std::fs::rename(&backup, &file) } else { std::fs::remove_file(&file) };
        }
    }
    problems
}

// TODO(macOS): manifest files (~/Library/Application Support/…/NativeMessagingHosts) not written yet
#[cfg(not(any(windows, target_os = "linux")))]
pub fn sync_manifests(_p: &desktop::DesktopPrefs) -> Vec<String> {
    Vec::new()
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use crate::browser::tests::{TestHost, test_vault};

    /// our pipe: only this user; a client sees the server as "me" and the owner as trusted
    #[test]
    fn pipe_is_ours() {
        use std::os::windows::io::AsRawHandle;
        let name = format!(r"\\.\pipe\akp-own-{}", uuid::Uuid::new_v4().simple());
        with_runtime(|| {
            let _server = create_pipe_named(&name, true).unwrap();
            let client = tokio::net::windows::named_pipe::ClientOptions::new().open(&name).unwrap();
            assert!(crate::hardening::pipe_server_is_me(client.as_raw_handle() as _));
            drop(client);
            let _second = create_pipe_named(&name, false).unwrap();
            use std::os::windows::fs::OpenOptionsExt;
            let f = std::fs::OpenOptions::new().access_mode(0x8000_0000 | 0x4000_0000 | 0x0002_0000).open(&name).unwrap();
            assert!(crate::hardening::pipe_owner_trusted(f.as_raw_handle() as _), "owner check accepts our own pipe");
            Ok::<_, std::io::Error>(())
        })
        .unwrap();
        // a second "first instance" (squatting the name) is refused
        with_runtime(|| {
            let _a = create_pipe_named(&name, true).unwrap();
            assert!(create_pipe_named(&name, true).is_err());
            Ok::<_, std::io::Error>(())
        })
        .unwrap();
    }

    /// Real named pipe + tweetnacl client (scripts/browser-e2e.cjs), like the extension behind a proxy.
    /// Needs node and the npm dev dependencies:  cargo test --lib browser_pipe_e2e -- --ignored
    #[test]
    #[ignore]
    fn browser_pipe_e2e() {
        let name = format!(r"\\.\pipe\akp-e2e-{}", uuid::Uuid::new_v4().simple());
        // SAFETY: set before any other thread of this test reads the environment
        unsafe { std::env::set_var("AKP_PIPE_NAME", &name) };
        let (vaults, _) = test_vault();
        let host: Arc<dyn Host> = Arc::new(TestHost {
            vaults,
            prefs: BrowserPrefs { enabled: true, match_scheme: true, ..Default::default() },
            answer_access: true,
        });
        let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
        rt.block_on(async {
            let first = listen_first().unwrap();
            let tx = NOTIFY.get_or_init(|| broadcast::channel(16).0).clone();
            tokio::spawn(accept_loop(first, host, tx));
            let script = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/browser-e2e.cjs");
            let out = tokio::process::Command::new("node").arg(script).env("AKP_PIPE_NAME", &name).output().await.unwrap();
            let text = String::from_utf8_lossy(&out.stdout).to_string() + &String::from_utf8_lossy(&out.stderr);
            println!("{text}");
            assert!(out.status.success(), "{text}");
        });
    }
}

/// Browsers installed for this user, as the settings keys that switch them on (`bChrome` …).
/// Windows: the registered web browsers (StartMenuInternet); Linux: their profile folders.
#[tauri::command]
pub fn browsers_detected() -> Vec<&'static str> {
    const NAMES: [(&str, &str); 6] = [
        ("chromium", "bChromium"),
        ("chrome", "bChrome"),
        ("firefox", "bFirefox"),
        ("edge", "bEdge"),
        ("brave", "bBrave"),
        ("vivaldi", "bVivaldi"),
    ];
    let mut found: Vec<&'static str> = Vec::new();
    let mut add = |name: &str| {
        let n = name.to_lowercase();
        if let Some((_, key)) = NAMES.iter().find(|(m, _)| n.contains(m))
            && !found.contains(key)
        {
            found.push(key);
        }
    };
    #[cfg(windows)]
    {
        use winreg::{
            RegKey,
            enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE},
        };
        for root in [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER] {
            if let Ok(k) = RegKey::predef(root).open_subkey(r"SOFTWARE\Clients\StartMenuInternet") {
                k.enum_keys().flatten().for_each(|name| add(&name));
            }
        }
    }
    #[cfg(target_os = "linux")]
    if let Some(home) = std::env::var_os("HOME").map(std::path::PathBuf::from) {
        let config = std::env::var_os("XDG_CONFIG_HOME").map(std::path::PathBuf::from).unwrap_or_else(|| home.join(".config"));
        for (dir, name) in [
            (config.join("google-chrome"), "chrome"),
            (config.join("chromium"), "chromium"),
            (config.join("BraveSoftware/Brave-Browser"), "brave"),
            (config.join("vivaldi"), "vivaldi"),
            (config.join("microsoft-edge"), "edge"),
            (home.join(".mozilla/firefox"), "firefox"),
        ] {
            if dir.is_dir() {
                add(name);
            }
        }
    }
    found
}
