//! The app side of `browser::Host` for the own browser extension: user confirmations, UI refresh,
//! clipboard, and the lock/unlock notes the WebSocket server (`browser_ws`) forwards.

use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicU64, Ordering},
        mpsc,
    },
    time::Duration,
};

use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::broadcast;

use crate::{
    browser::{Ask, BrowserPrefs, Connection, Host, PageOptions, known::Browsers},
    desktop,
    vault::{OpenVault, VaultDto, Vaults},
};

// ---------------------------------------------------------------- notifications

static NOTIFY: OnceLock<broadcast::Sender<String>> = OnceLock::new();

/// The broadcast the WebSocket server forwards to its clients.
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
    known: Browsers,
}

impl AppHost {
    pub fn new(app: AppHandle) -> Self {
        let file = desktop::config_path().map(|f| f.with_file_name("browsers.json"));
        Self { app, pending: Mutex::default(), next: AtomicU64::new(1), active: Mutex::default(), known: Browsers::load(file) }
    }
}

impl Host for AppHost {
    fn known_browsers(&self) -> Option<&Browsers> {
        Some(&self.known)
    }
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
            localhost_passkeys: p.b_localhost_passkeys,
            page: PageOptions {
                icon: p.b_field_icon,
                auto_list: p.b_field_list,
                offer_save: p.b_offer_save,
                cards: p.b_offer_cards,
                animations: p.b_animations,
                copy_totp: p.b_copy_totp,
                submit: p.b_auto_submit,
            },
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

/// Settings: the connected browsers of the open vaults.
#[tauri::command]
pub fn browser_connections(host: tauri::State<'_, Arc<AppHost>>) -> Vec<Connection> {
    crate::browser::connections(host.inner().as_ref())
}

#[tauri::command]
pub fn browser_remove_connection(host: tauri::State<'_, Arc<AppHost>>, name: String) {
    crate::browser::remove_connection(host.inner().as_ref(), &name)
}

#[tauri::command]
pub fn browser_set_active(host: tauri::State<'_, Arc<AppHost>>, vault: Option<String>) {
    if let Ok(mut a) = host.active.lock() {
        *a = vault;
    }
}
