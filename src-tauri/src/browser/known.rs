//! The browsers the user said "yes" to, remembered by the app itself and not only in the vault
//! file. One yes then holds for every vault, also ones opened later, and survives another device
//! overwriting the file. The list is sealed for this Windows user (DPAPI); where there is no system
//! protection it is kept in memory only and the entry in the vault file stays the lasting record.

use std::{
    fs,
    path::PathBuf,
    sync::{Mutex, MutexGuard},
};

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Known {
    pub name: String,
    pub key: String,
    /// "allow all": every matching login without asking
    #[serde(default)]
    pub trust: bool,
    /// when it was connected (seconds since 1970)
    #[serde(default)]
    pub added: i64,
}

#[derive(Default)]
pub struct Browsers {
    list: Mutex<Vec<Known>>,
    file: Option<PathBuf>,
}

impl Browsers {
    pub fn load(file: Option<PathBuf>) -> Self {
        // unreadable or from another Windows user: start empty, the browsers ask again
        let list = file
            .as_ref()
            .and_then(|f| fs::read(f).ok())
            .and_then(|b| crate::hardening::unprotect(&b))
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Self { list: Mutex::new(list), file }
    }

    fn lock(&self) -> MutexGuard<'_, Vec<Known>> {
        self.list.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn all(&self) -> Vec<Known> {
        self.lock().clone()
    }

    pub fn find(&self, key: &str) -> Option<Known> {
        self.lock().iter().find(|b| b.key == key).cloned()
    }

    /// Connected (again): one entry per browser key.
    pub fn add(&self, name: &str, key: &str, trust: bool) {
        let mut list = self.lock();
        list.retain(|b| b.key != key);
        list.push(Known { name: name.into(), key: key.into(), trust, added: chrono::Utc::now().timestamp() });
        self.save(&list);
    }

    /// "Allow all" for these browser keys.
    pub fn trust(&self, keys: &[(String, String)]) {
        let mut list = self.lock();
        let mut changed = false;
        for b in list.iter_mut().filter(|b| !b.trust && keys.iter().any(|(_, k)| *k == b.key)) {
            b.trust = true;
            changed = true;
        }
        if changed {
            self.save(&list);
        }
    }

    /// Forgets the connections of this name; returns their keys.
    pub fn remove(&self, name: &str) -> Vec<String> {
        let mut list = self.lock();
        let keys: Vec<String> = list.iter().filter(|b| b.name == name).map(|b| b.key.clone()).collect();
        if !keys.is_empty() {
            list.retain(|b| b.name != name);
            self.save(&list);
        }
        keys
    }

    pub fn clear(&self) {
        let mut list = self.lock();
        list.clear();
        self.save(&list);
    }

    fn save(&self, list: &[Known]) {
        let Some(file) = &self.file else { return };
        let Some(sealed) = serde_json::to_vec(list).ok().and_then(|b| crate::hardening::protect(&b)) else { return };
        let _ = file.parent().map(fs::create_dir_all);
        // temp file + rename: a crash never leaves half a list
        let tmp = file.with_extension("tmp");
        if let Err(e) = fs::write(&tmp, sealed).and_then(|_| fs::rename(&tmp, file)) {
            log::warn!("connected browsers not saved: {e}");
        }
    }
}
