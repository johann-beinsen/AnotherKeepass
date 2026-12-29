use super::*;
use crypto_box::aead::AeadCore;

pub(crate) struct TestHost {
    pub(crate) vaults: Vaults,
    pub(crate) prefs: BrowserPrefs,
    pub(crate) answer_access: bool,
}

thread_local! {
    /// how often the app's window was asked to come up (per test, each runs on its own thread)
    static SHOWN: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

impl Host for TestHost {
    fn vaults(&self) -> &Vaults {
        &self.vaults
    }
    fn prefs(&self) -> BrowserPrefs {
        self.prefs.clone()
    }
    fn active_vault(&self) -> Option<String> {
        None
    }
    fn ask(&self, ask: Ask) -> Option<Value> {
        match ask {
            Ask::Associate { .. } => Some(json!({ "name": "test-browser" })),
            Ask::Access { entries, .. } => self.answer_access.then(|| {
                json!({
                "allow": entries.iter().map(|e| e["uuid"].clone()).collect::<Vec<_>>(), "remember": true })
            }),
            Ask::Update { .. } => Some(json!({ "ok": true })),
            Ask::PasskeyRegister { .. } => Some(json!({ "ok": true })),
            Ask::PasskeyGet { entries, .. } => entries.first().map(|e| json!({ "uuid": e["uuid"] })),
            Ask::Fill { .. } => self.answer_access.then(|| json!({ "ok": true })),
        }
    }
    fn vault_changed(&self, _dto: VaultDto) {}
    fn lock_all(&self) {
        self.vaults.0.lock().unwrap().clear();
    }
    fn show_window(&self) {
        SHOWN.set(SHOWN.get() + 1);
    }
}

/// Client side of the protocol, like the extension does it with tweetnacl.
struct Client {
    secret: SecretKey,
    host_pk: Option<PublicKey>,
}

impl Client {
    fn call(&mut self, host: &dyn Host, s: &mut Session, action: &str, payload: Value) -> Value {
        let nonce = SalsaBox::generate_nonce(&mut OsRng);
        let cbox = SalsaBox::new(self.host_pk.as_ref().unwrap(), &self.secret);
        let ct = cbox.encrypt(&nonce, serde_json::to_vec(&payload).unwrap().as_slice()).unwrap();
        let req = json!({ "action": action, "message": B64.encode(ct), "nonce": B64.encode(nonce), "clientID": "c" });
        let resp = handle(host, s, &req);
        if let Some(m) = resp["message"].as_str() {
            let n = B64.decode(resp["nonce"].as_str().unwrap()).unwrap();
            assert_eq!(n, increment(&nonce), "response nonce = request nonce + 1");
            let plain = cbox.decrypt(n.as_slice().into(), B64.decode(m).unwrap().as_slice()).unwrap();
            serde_json::from_slice(&plain).unwrap()
        } else {
            resp
        }
    }
}

pub(crate) fn test_vault() -> (Vaults, String) {
    let mut db = Database::new();
    {
        let mut root = db.root_mut();
        let mut e = root.add_entry();
        e.set_unprotected(fields::TITLE, "GitHub");
        e.set_unprotected(fields::USERNAME, "octo");
        e.set_protected(fields::PASSWORD, "s3cret");
        e.set_unprotected(fields::URL, "https://github.com/login");
    }
    {
        let mut root = db.root_mut();
        let mut e2 = root.add_entry();
        e2.set_unprotected(fields::TITLE, "Other");
        e2.set_unprotected(fields::URL, "https://example.org");
    }
    let path = std::env::temp_dir().join(format!("akp-browser-{}.kdbx", Uuid::new_v4()));
    let id = path.to_string_lossy().to_string();
    let v = OpenVault::new_for_test(path, db);
    let vaults = Vaults::default();
    vaults.0.lock().unwrap().insert(id.clone(), v);
    (vaults, id)
}

#[test]
fn nonce_increment_matches_libsodium() {
    assert_eq!(increment(&[0, 0, 0]), vec![1, 0, 0]);
    assert_eq!(increment(&[255, 0, 1]), vec![0, 1, 1]);
    assert_eq!(increment(&[255, 255]), vec![0, 0]);
}

#[test]
fn url_scores() {
    let page = site("https://www.github.com/login?x=1").unwrap();
    assert_eq!(score("https://github.com/login?x=1", &page, None, true), 100);
    assert_eq!(score("https://github.com/login", &page, None, true), 90);
    assert_eq!(score("github.com", &page, None, true), 80);
    assert_eq!(score("http://github.com", &page, None, true), 0); // scheme must match
    assert_eq!(score("http://github.com", &page, None, false), 80);
    assert_eq!(score("https://github.com:8443", &page, None, true), 0);
    let sub = site("https://gist.github.com").unwrap();
    assert_eq!(score("https://github.com", &sub, None, true), 60);
    assert_eq!(score("https://evilgithub.com", &page, None, true), 0);
}

#[test]
fn full_protocol_flow() {
    let (vaults, vid) = test_vault();
    let host = TestHost {
        vaults,
        prefs: BrowserPrefs { enabled: true, unlock: true, match_scheme: true, ..Default::default() },
        answer_access: true,
    };
    let mut s = Session::default();
    let mut c = Client { secret: SecretKey::generate(&mut OsRng), host_pk: None };

    // key exchange (plain)
    let n = SalsaBox::generate_nonce(&mut OsRng);
    let r = handle(
        &host,
        &mut s,
        &json!({ "action": "change-public-keys", "publicKey": B64.encode(c.secret.public_key().as_bytes()), "nonce": B64.encode(n), "clientID": "c" }),
    );
    assert_eq!(r["success"], "true");
    c.host_pk = Some(PublicKey::from_slice(&B64.decode(r["publicKey"].as_str().unwrap()).unwrap()).unwrap());

    let hash = c.call(&host, &mut s, "get-databasehash", json!({ "action": "get-databasehash" }));
    assert_eq!(hash["hash"].as_str().unwrap().len(), 64);

    // anything but the key exchange must be encrypted, and locking needs an association
    let plain = handle(
        &host,
        &mut s,
        &json!({ "action": "get-logins", "url": "https://github.com", "nonce": B64.encode(SalsaBox::generate_nonce(&mut OsRng)) }),
    );
    assert_eq!(plain["errorCode"], "4");
    assert_eq!(c.call(&host, &mut s, "lock-database", json!({ "action": "lock-database" }))["errorCode"], "8");

    // logins need an association first
    let denied = c.call(&host, &mut s, "get-logins", json!({ "action": "get-logins", "url": "https://github.com" }));
    assert_eq!(denied["errorCode"], "8");

    let id_key = B64.encode(SecretKey::generate(&mut OsRng).public_key().as_bytes());
    let client_pk = B64.encode(c.secret.public_key().as_bytes());
    let assoc = c.call(&host, &mut s, "associate", json!({ "action": "associate", "key": client_pk, "idKey": id_key }));
    assert_eq!(assoc["id"], "test-browser");
    assert_eq!(assoc["hash"], hash["hash"]);
    let stored = cd_string(host.vaults.0.lock().unwrap()[&vid].db().meta.custom_data.get("KPXC_BROWSER_test-browser"));
    assert_eq!(stored.as_deref(), Some(id_key.as_str()));

    // new session: test-associate restores the association
    let mut s2 = Session::default();
    let n = SalsaBox::generate_nonce(&mut OsRng);
    let r = handle(&host, &mut s2, &json!({ "action": "change-public-keys", "publicKey": client_pk, "nonce": B64.encode(n) }));
    c.host_pk = Some(PublicKey::from_slice(&B64.decode(r["publicKey"].as_str().unwrap()).unwrap()).unwrap());
    assert_eq!(
        c.call(&host, &mut s2, "test-associate", json!({ "action": "test-associate", "id": "test-browser", "key": "wrong" }))["errorCode"],
        "8"
    );
    assert_eq!(
        c.call(&host, &mut s2, "test-associate", json!({ "action": "test-associate", "id": "test-browser", "key": id_key }))["success"],
        "true"
    );

    let keys = json!([{ "id": "test-browser", "key": id_key }]);
    let logins = c.call(&host, &mut s2, "get-logins", json!({ "action": "get-logins", "url": "https://github.com/session", "keys": keys }));
    assert_eq!(logins["count"], 1);
    assert_eq!(logins["entries"][0]["login"], "octo");
    assert_eq!(logins["entries"][0]["password"], "s3cret");
    // "remember" stored the permission KeePassXC-style
    let allow = host.vaults.0.lock().unwrap()[&vid]
        .db()
        .iter_all_entries()
        .find(|e| e.get_title() == Some("GitHub"))
        .and_then(|e| cd_string(e.custom_data.get(ENTRY_SETTINGS)))
        .unwrap();
    assert!(allow.contains("\"Allow\":[\"github.com\"]"), "{allow}");

    assert_eq!(
        c.call(&host, &mut s2, "get-logins", json!({ "action": "get-logins", "url": "https://nothing.test", "keys": keys }))["errorCode"],
        "15"
    );

    // save a new login from the browser, then find it
    let set = c.call(
        &host,
        &mut s2,
        "set-login",
        json!({ "action": "set-login", "url": "https://shop.test/login", "login": "me", "password": "pw1", "id": "test-browser" }),
    );
    assert_eq!(set["error"], "success");
    let found = c.call(&host, &mut s2, "get-logins", json!({ "action": "get-logins", "url": "https://shop.test", "keys": keys }));
    assert_eq!(found["entries"][0]["login"], "me");
    assert_eq!(found["entries"][0]["group"], DEFAULT_GROUP);

    let pw = c.call(&host, &mut s2, "generate-password", json!({ "action": "generate-password" }));
    assert_eq!(pw["password"].as_str().unwrap().len(), 20);

    // the actions that only existed for the KeePassXC-Browser extension are gone
    for gone in ["create-new-group", "get-database-groups", "request-autotype", "delete-entry"] {
        assert_eq!(c.call(&host, &mut s2, gone, json!({ "action": gone }))["errorCode"], "12", "{gone}");
    }

    assert_eq!(c.call(&host, &mut s2, "passkeys-get", json!({ "action": "passkeys-get" }))["errorCode"], "24");

    // passkeys: register, then sign in with it
    let create = json!({ "challenge": "AAAAAAAAAAAAAAAAAAAAAAAAAAAA", "rp": { "id": "shop.test", "name": "Shop" },
        "user": { "id": "dXNlcjE", "name": "alice" }, "pubKeyCredParams": [{ "type": "public-key", "alg": -7 }] });
    let reg = c.call(
        &host,
        &mut s2,
        "passkeys-register",
        json!({ "action": "passkeys-register", "publicKey": create, "origin": "https://shop.test", "keys": keys }),
    );
    let cred_id = reg["response"]["id"].as_str().expect("credential").to_string();
    let get = json!({ "challenge": "BBBBBBBBBBBBBBBBBBBBBBBBBBBB", "rpId": "shop.test", "allowCredentials": [{ "type": "public-key", "id": cred_id }] });
    let login = c.call(
        &host,
        &mut s2,
        "passkeys-get",
        json!({ "action": "passkeys-get", "publicKey": get, "origin": "https://shop.test", "keys": keys }),
    );
    assert_eq!(login["response"]["id"], cred_id.as_str());
    assert!(login["response"]["response"]["signature"].as_str().is_some_and(|s| !s.is_empty()));
    let mut excluded = create.clone();
    excluded["excludeCredentials"] = json!([{ "type": "public-key", "id": cred_id }]);
    let again = c.call(
        &host,
        &mut s2,
        "passkeys-register",
        json!({ "action": "passkeys-register", "publicKey": excluded, "origin": "https://shop.test", "keys": keys }),
    );
    assert_eq!(again["response"]["errorCode"], 21);
    assert_eq!(
        c.call(
            &host,
            &mut s2,
            "passkeys-get",
            json!({ "action": "passkeys-get", "publicKey": get, "origin": "http://shop.test", "keys": keys })
        )["errorCode"],
        "25"
    );

    // lock: further requests report "database not opened"
    c.call(&host, &mut s2, "lock-database", json!({ "action": "lock-database" }));
    assert_eq!(c.call(&host, &mut s2, "get-databasehash", json!({ "action": "get-databasehash" }))["errorCode"], "1");
    let _ = std::fs::remove_file(vid);
}

#[test]
fn hash_matches_keepassxc_formula() {
    // SHA-256 over the root UUID rendered as 32 lowercase hex chars (Qt toRfc4122().toHex())
    let db = Database::new();
    let expected = hex(&Sha256::digest(db.root().id().uuid().as_simple().to_string().as_bytes()));
    assert_eq!(db_hash(&db), expected);
    assert_eq!(db.root().id().uuid().simple().to_string().len(), 32);
}

/// TestHost whose access answer is "allow everything for this connection" (nothing ticked).
struct TrustHost(TestHost);

impl Host for TrustHost {
    fn vaults(&self) -> &Vaults {
        self.0.vaults()
    }
    fn prefs(&self) -> BrowserPrefs {
        self.0.prefs()
    }
    fn active_vault(&self) -> Option<String> {
        None
    }
    fn ask(&self, ask: Ask) -> Option<Value> {
        match ask {
            Ask::Access { .. } => Some(json!({ "allow": [], "remember": false, "trustAll": true })),
            other => self.0.ask(other),
        }
    }
    fn vault_changed(&self, _dto: VaultDto) {}
    fn lock_all(&self) {}
    fn show_window(&self) {}
}

#[test]
fn trust_all_connection_then_forget() {
    let (vaults, vid) = test_vault();
    let host = TrustHost(TestHost { vaults, prefs: BrowserPrefs { enabled: true, ..Default::default() }, answer_access: false });
    let mut s = Session::default();
    let mut c = Client { secret: SecretKey::generate(&mut OsRng), host_pk: None };
    let client_pk = B64.encode(c.secret.public_key().as_bytes());
    let n = SalsaBox::generate_nonce(&mut OsRng);
    let r = handle(&host, &mut s, &json!({ "action": "change-public-keys", "publicKey": client_pk, "nonce": B64.encode(n) }));
    c.host_pk = Some(PublicKey::from_slice(&B64.decode(r["publicKey"].as_str().unwrap()).unwrap()).unwrap());
    let id_key = B64.encode(SecretKey::generate(&mut OsRng).public_key().as_bytes());
    assert_eq!(c.call(&host, &mut s, "associate", json!({ "key": client_pk, "idKey": id_key }))["success"], "true");
    let keys = json!([{ "id": "test-browser", "key": id_key }]);

    // the answer trusts the connection: logins come although no entry was ticked
    let logins = c.call(&host, &mut s, "get-logins", json!({ "url": "https://github.com", "keys": keys }));
    assert_eq!(logins["entries"][0]["login"], "octo");
    let trust = cd_string(host.vaults().0.lock().unwrap()[&vid].db().meta.custom_data.get("AKP_BROWSER_TRUST_test-browser"));
    assert_eq!(trust.as_deref(), Some("true"));
    // another site: no question any more (a TestHost would deny it)
    let host2 = TestHost { vaults: Vaults::default(), prefs: host.prefs(), answer_access: false };
    std::mem::swap(&mut *host2.vaults.0.lock().unwrap(), &mut *host.vaults().0.lock().unwrap());
    assert_eq!(c.call(&host2, &mut s, "get-logins", json!({ "url": "https://example.org", "keys": keys }))["entries"][0]["name"], "Other");

    // forgetting removes the pairing and the trust; the old key no longer works
    assert_eq!(forget_connections(&host2), 1);
    {
        let map = host2.vaults.0.lock().unwrap();
        let cd = &map[&vid].db().meta.custom_data;
        assert!(!cd.keys().any(|k| k.starts_with(ASSOC_PREFIX) || k.starts_with(TRUST_PREFIX)));
    }
    assert_eq!(c.call(&host2, &mut s, "test-associate", json!({ "id": "test-browser", "key": id_key }))["errorCode"], "8");
}

/// Two browsers that keep the suggested name must both stay connected.
#[test]
fn same_name_does_not_replace_another_browser() {
    let (vaults, vid) = test_vault();
    let host = TestHost { vaults, prefs: BrowserPrefs { enabled: true, ..Default::default() }, answer_access: true };
    let pair = |id_key: &str| {
        let mut s = Session { client: Some(SecretKey::generate(&mut OsRng).public_key()), client_b64: "k".into(), ..Session::default() };
        let r = associate(&host, &mut s, &json!({ "key": "k", "idKey": id_key })).unwrap();
        r["id"].as_str().unwrap().to_string()
    };
    assert_eq!(pair("first"), "test-browser");
    assert_eq!(pair("second"), "test-browser 2");
    assert_eq!(pair("third"), "test-browser 3");
    // the same browser connecting again keeps one entry
    assert_eq!(pair("second"), "test-browser 2");
    let map = host.vaults.0.lock().unwrap();
    let cd = &map[&vid].db().meta.custom_data;
    let stored = |name: &str| cd_string(cd.get(&format!("KPXC_BROWSER_{name}")));
    assert_eq!(stored("test-browser").as_deref(), Some("first"));
    assert_eq!(stored("test-browser 2").as_deref(), Some("second"));
    assert_eq!(cd.keys().filter(|k| k.starts_with("KPXC_BROWSER_")).count(), 3);
}

/// One "yes" covers all open vaults, and the key alone is enough to be recognised in each.
#[test]
fn one_yes_for_every_open_vault() {
    let (vaults, first) = test_vault();
    let (other, second) = test_vault();
    let extra = other.0.lock().unwrap().remove(&second).unwrap();
    vaults.0.lock().unwrap().insert(second.clone(), extra);
    let host = TestHost { vaults, prefs: BrowserPrefs { enabled: true, ..Default::default() }, answer_access: true };
    let mut s = Session { client: Some(SecretKey::generate(&mut OsRng).public_key()), client_b64: "k".into(), ..Session::default() };
    associate(&host, &mut s, &json!({ "key": "k", "idKey": "browser-key" })).unwrap();
    assert!(s.vaults.contains(&first) && s.vaults.contains(&second));
    let map = host.vaults.0.lock().unwrap();
    for id in [&first, &second] {
        let stored = cd_string(map[id].db().meta.custom_data.get("KPXC_BROWSER_test-browser"));
        assert_eq!(stored.as_deref(), Some("browser-key"), "{id}");
    }
    drop(map);
    let found = test_associate(&host, &mut Session::default(), &json!({ "id": "", "key": "browser-key" })).unwrap();
    assert_eq!(found["id"], "test-browser");
    assert!(test_associate(&host, &mut Session::default(), &json!({ "id": "test-browser", "key": "other" })).is_err());
}

/// The app's switches for the extension, and the list of connections in the settings.
#[test]
fn page_options_and_connections() {
    let (vaults, vid) = test_vault();
    let prefs = BrowserPrefs { enabled: true, page: PageOptions { icon: true, submit: true, ..Default::default() }, ..Default::default() };
    let host = TestHost { vaults, prefs, answer_access: true };
    let mut s = Session::default();
    let mut c = Client { secret: SecretKey::generate(&mut OsRng), host_pk: None };
    let client_pk = B64.encode(c.secret.public_key().as_bytes());
    let n = SalsaBox::generate_nonce(&mut OsRng);
    let r = handle(&host, &mut s, &json!({ "action": "change-public-keys", "publicKey": client_pk, "nonce": B64.encode(n) }));
    c.host_pk = Some(PublicKey::from_slice(&B64.decode(r["publicKey"].as_str().unwrap()).unwrap()).unwrap());

    let id_key = B64.encode(SecretKey::generate(&mut OsRng).public_key().as_bytes());
    assert_eq!(c.call(&host, &mut s, "associate", json!({ "key": client_pk, "idKey": id_key }))["success"], "true");
    assert_eq!(
        connections(&host),
        vec![Connection { name: "test-browser".into(), vaults: vec![vid.clone()], trusted: false, added: None }]
    );
    remove_connection(&host, "test-browser");
    assert!(connections(&host).is_empty());

    // no association needed, and also with every vault locked
    host.lock_all();
    let options = c.call(&host, &mut s, "akp-settings", json!({}))["options"].clone();
    assert_eq!(options["icon"], true);
    assert_eq!(options["submit"], true);
    assert_eq!(options["autoList"], false);

    // "ask to unlock" is off: only a click on the extension's button brings the window up
    c.call(&host, &mut s, "get-databasehash", json!({}));
    c.call(&host, &mut s, "get-databasehash", json!({ "triggerUnlock": "true" }));
    assert_eq!(SHOWN.get(), 0);
    c.call(&host, &mut s, "get-databasehash", json!({ "triggerUnlock": "true", "clicked": "true" }));
    assert_eq!(SHOWN.get(), 1);
}

/// Vault with a card, an old-style identity and a login; an associated own-extension session.
fn items_setup(answer: bool) -> (TestHost, Session, Client, Value, String) {
    let (vaults, vid) = test_vault();
    {
        let mut map = vaults.0.lock().unwrap();
        let db = map.get_mut(&vid).unwrap().db_mut();
        let mut root = db.root_mut();
        let mut c = root.add_entry();
        c.set_unprotected(fields::TITLE, "Visa");
        c.set_unprotected("Cardholder", "Anna Muster");
        c.set_protected("Card number", "4111 1111 1111 1234");
        c.set_unprotected("Card expiry", "3/27");
        c.set_protected("CVC", "987");
        c.custom_data.insert("AnotherKeepass.Type".into(), cd_item("card".into()));
        let mut i = root.add_entry();
        i.set_unprotected(fields::TITLE, "Home");
        i.set_unprotected("Full name", "Anna Maria Muster");
        i.set_unprotected("Address", "Lindenweg 4\nHinterhaus\n12345 Musterstadt");
        i.set_unprotected("Email", "anna@example.org");
    }
    let host = TestHost { vaults, prefs: BrowserPrefs { enabled: true, ..Default::default() }, answer_access: answer };
    let mut s = Session::default();
    let mut c = Client { secret: SecretKey::generate(&mut OsRng), host_pk: None };
    let client_pk = B64.encode(c.secret.public_key().as_bytes());
    let n = SalsaBox::generate_nonce(&mut OsRng);
    let r = handle(&host, &mut s, &json!({ "action": "change-public-keys", "publicKey": client_pk, "nonce": B64.encode(n) }));
    c.host_pk = Some(PublicKey::from_slice(&B64.decode(r["publicKey"].as_str().unwrap()).unwrap()).unwrap());
    let id_key = B64.encode(SecretKey::generate(&mut OsRng).public_key().as_bytes());
    assert_eq!(c.call(&host, &mut s, "associate", json!({ "key": client_pk, "idKey": id_key }))["success"], "true");
    let keys = json!([{ "id": "test-browser", "key": id_key }]);
    (host, s, c, keys, vid)
}

#[test]
fn cards_and_identities_for_the_own_extension() {
    let (host, mut s, mut c, keys, _) = items_setup(true);
    // a session without a known extension origin does not get them
    assert_eq!(c.call(&host, &mut s, "akp-get-cards", json!({ "keys": keys }))["errorCode"], "12");
    s.origin = Some("moz-extension://x".into());

    let cards = c.call(&host, &mut s, "akp-get-cards", json!({ "keys": keys }));
    let list = cards["items"].as_array().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["last4"], "1234");
    assert_eq!(list[0]["month"], "03");
    assert_eq!(list[0]["year"], "2027");
    // without the random uuid and nonce, which may contain these digits by chance
    let mut shown = list[0].clone();
    shown.as_object_mut().unwrap().remove("uuid");
    let text = shown.to_string();
    assert!(!text.contains("4111") && !text.contains("987"), "no secrets in the list: {text}");

    let card = c.call(&host, &mut s, "akp-get-card", json!({ "uuid": list[0]["uuid"], "keys": keys, "url": "https://shop.test" }));
    assert_eq!(card["number"], "4111111111111234");
    assert_eq!(card["cvc"], "987");
    assert_eq!(card["holder"], "Anna Muster");

    let ids = c.call(&host, &mut s, "akp-get-identities", json!({ "keys": keys }));
    let list = ids["items"].as_array().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["city"], "Musterstadt");
    let me = c.call(&host, &mut s, "akp-get-identity", json!({ "uuid": list[0]["uuid"], "keys": keys }));
    assert_eq!(me["given"], "Anna Maria");
    assert_eq!(me["family"], "Muster");
    assert_eq!(me["street"], "Lindenweg 4");
    assert_eq!(me["line2"], "Hinterhaus");
    assert_eq!(me["postal"], "12345");
    assert_eq!(me["email"], "anna@example.org");

    // a card uuid is no identity
    assert_eq!(c.call(&host, &mut s, "akp-get-identity", json!({ "uuid": card_uuid(&cards), "keys": keys }))["errorCode"], "18");
}

fn card_uuid(cards: &Value) -> Value {
    cards["items"][0]["uuid"].clone()
}

#[test]
fn card_needs_a_yes_unless_trusted() {
    let (host, mut s, mut c, keys, vid) = items_setup(false);
    s.origin = Some("chrome-extension://x".into());
    let cards = c.call(&host, &mut s, "akp-get-cards", json!({ "keys": keys }));
    let uuid = card_uuid(&cards);
    assert_eq!(c.call(&host, &mut s, "akp-get-card", json!({ "uuid": uuid, "keys": keys }))["errorCode"], "6", "denied in the app");
    host.vaults
        .0
        .lock()
        .unwrap()
        .get_mut(&vid)
        .unwrap()
        .db_mut()
        .meta
        .custom_data
        .insert(format!("{TRUST_PREFIX}test-browser"), cd_item("true".into()));
    assert_eq!(c.call(&host, &mut s, "akp-get-card", json!({ "uuid": uuid, "keys": keys }))["cvc"], "987", "trusted: no question");
}

/// Records what the extension asked the app to copy.
struct CopyHost {
    inner: TestHost,
    copied: std::sync::Mutex<Vec<(String, bool)>>,
}

impl Host for CopyHost {
    fn vaults(&self) -> &Vaults {
        self.inner.vaults()
    }
    fn prefs(&self) -> BrowserPrefs {
        self.inner.prefs()
    }
    fn active_vault(&self) -> Option<String> {
        None
    }
    fn ask(&self, ask: Ask) -> Option<Value> {
        self.inner.ask(ask)
    }
    fn vault_changed(&self, _dto: VaultDto) {}
    fn lock_all(&self) {}
    fn show_window(&self) {}
    fn copy_to_clipboard(&self, text: String, secret: bool) -> bool {
        self.copied.lock().unwrap().push((text, secret));
        true
    }
    fn show_search(&self) -> bool {
        SHOWN.set(SHOWN.get() + 1);
        true
    }
}

#[test]
fn copy_through_the_app_only_for_the_own_extension() {
    let (inner, mut s, mut c, keys, _) = items_setup(true);
    let host = CopyHost { inner, copied: Default::default() };
    // a session without a known extension origin may not use it
    assert_eq!(c.call(&host, &mut s, "akp-copy", json!({ "text": "s3cret", "keys": keys }))["errorCode"], "12");
    s.origin = Some("chrome-extension://x".into());
    assert_eq!(c.call(&host, &mut s, "akp-copy", json!({ "text": "", "keys": keys }))["errorCode"], "12", "nothing to copy");
    assert_eq!(c.call(&host, &mut s, "akp-copy", json!({ "text": "s3cret", "keys": keys }))["success"], "true");
    assert_eq!(c.call(&host, &mut s, "akp-copy", json!({ "text": "octo", "secret": false, "keys": keys }))["success"], "true");
    assert_eq!(*host.copied.lock().unwrap(), vec![("s3cret".to_string(), true), ("octo".to_string(), false)]);
    // a session that never proved its pairing gets nothing
    let mut fresh = Session { origin: Some("chrome-extension://x".into()), ..Session::default() };
    let n = SalsaBox::generate_nonce(&mut OsRng);
    let client_pk = B64.encode(c.secret.public_key().as_bytes());
    handle(&host, &mut fresh, &json!({ "action": "change-public-keys", "publicKey": client_pk, "nonce": B64.encode(n) }));
    assert_eq!(fresh.origin.as_deref(), Some("chrome-extension://x"), "the key exchange keeps the origin");
    let mut c2 = Client { secret: c.secret.clone(), host_pk: Some(fresh.secret.public_key()) };
    assert_eq!(c2.call(&host, &mut fresh, "akp-copy", json!({ "text": "x", "keys": keys }))["errorCode"], "8");
    assert_eq!(host.copied.lock().unwrap().len(), 2);
    // the same goes for opening the app's search
    assert_eq!(c2.call(&host, &mut fresh, "akp-search", json!({}))["errorCode"], "8");
    assert_eq!(SHOWN.get(), 0);
    assert_eq!(c.call(&host, &mut s, "akp-search", json!({}))["success"], "true");
    assert_eq!(SHOWN.get(), 1);
}

#[test]
fn card_expiry_formats() {
    assert_eq!(expiry("03/27"), Some(("03".into(), "2027".into())));
    assert_eq!(expiry("3/2027"), Some(("03".into(), "2027".into())));
    assert_eq!(expiry("2027-11"), Some(("11".into(), "2027".into())));
    assert_eq!(expiry("1127"), Some(("11".into(), "2027".into())));
    assert_eq!(expiry("13/27"), None);
    assert_eq!(expiry(""), None);
}

/// The same vault as it comes back after closing: saved and read again.
fn reopen(vaults: &Vaults, id: &str) {
    let key = keepass::DatabaseKey::new().with_password("pw");
    let mut map = vaults.0.lock().unwrap();
    let db = map.get_mut(id).unwrap().db_mut();
    let mut buf = Vec::new();
    db.save(&mut buf, key.clone()).unwrap();
    *db = Database::open(&mut buf.as_slice(), key).unwrap();
}

/// Pairs a browser with `id_key` (the protocol's encryption is covered elsewhere).
fn pair_with(host: &dyn Host, id_key: &str) -> Session {
    let mut s = Session { client: Some(SecretKey::generate(&mut OsRng).public_key()), client_b64: "k".into(), ..Session::default() };
    associate(host, &mut s, &json!({ "key": "k", "idKey": id_key })).unwrap();
    s
}

fn browser_key() -> String {
    B64.encode(SecretKey::generate(&mut OsRng).public_key().as_bytes())
}

/// A real browser key is base64: after reopening the vault the browser must still be connected,
/// also with "allow all".
#[test]
fn connection_survives_reopening_the_vault() {
    let (vaults, vid) = test_vault();
    let host = TestHost { vaults, prefs: BrowserPrefs { enabled: true, ..Default::default() }, answer_access: true };
    let key = browser_key();
    pair_with(&host, &key);
    let keys = vec![("test-browser".to_string(), key.clone())];
    trust_connection(&host, std::slice::from_ref(&vid), &keys);
    reopen(&host.vaults, &vid);
    let found = test_associate(&host, &mut Session::default(), &json!({ "id": "test-browser", "key": key })).unwrap();
    assert_eq!(found["id"], "test-browser");
    assert_eq!(associated_vaults(&host, &keys), vec![vid.clone()]);
    assert!(trusted(&host, &host.vaults.0.lock().unwrap()[&vid], &keys));
}

/// A test host that remembers browsers, like the app does.
struct KnownHost(TestHost, Browsers);

impl Host for KnownHost {
    fn known_browsers(&self) -> Option<&Browsers> {
        Some(&self.1)
    }
    fn vaults(&self) -> &Vaults {
        self.0.vaults()
    }
    fn prefs(&self) -> BrowserPrefs {
        self.0.prefs()
    }
    fn active_vault(&self) -> Option<String> {
        None
    }
    fn ask(&self, ask: Ask) -> Option<Value> {
        match ask {
            Ask::Associate { .. } => Some(json!({ "name": "test-browser", "trustAll": true })),
            other => self.0.ask(other),
        }
    }
    fn vault_changed(&self, _dto: VaultDto) {}
    fn lock_all(&self) {}
    fn show_window(&self) {}
}

/// One "yes" is remembered by the app: it holds for a vault opened later, until disconnected.
#[test]
fn app_remembers_the_browser_for_later_vaults() {
    let (vaults, first) = test_vault();
    let host = KnownHost(
        TestHost { vaults, prefs: BrowserPrefs { enabled: true, ..Default::default() }, answer_access: false },
        Browsers::default(),
    );
    let key = browser_key();
    pair_with(&host, &key);
    // the first vault is closed, another one is opened afterwards
    let (other, second) = test_vault();
    let later = other.0.lock().unwrap().remove(&second).unwrap();
    {
        let mut map = host.0.vaults.0.lock().unwrap();
        map.remove(&first);
        map.insert(second.clone(), later);
    }
    let keys = vec![("test-browser".to_string(), key.clone())];
    let found = test_associate(&host, &mut Session::default(), &json!({ "id": "", "key": key })).unwrap();
    assert_eq!(found["id"], "test-browser");
    assert_eq!(associated_vaults(&host, &keys), vec![second.clone()]);
    assert!(trusted(&host, &host.0.vaults.0.lock().unwrap()[&second], &keys), "\"allow all\" holds there too");
    assert!(connections(&host).iter().any(|c| c.name == "test-browser" && c.trusted && c.added.is_some()));

    remove_connection(&host, "test-browser");
    assert!(connections(&host).is_empty());
    assert!(test_associate(&host, &mut Session::default(), &json!({ "id": "test-browser", "key": key })).is_err());
}

/// Disconnecting also removes the entry the same browser has under an older name in a vault.
#[test]
fn disconnect_removes_older_names_of_the_browser() {
    let (vaults, vid) = test_vault();
    let host = KnownHost(TestHost { vaults, prefs: BrowserPrefs::default(), answer_access: false }, Browsers::default());
    let key = browser_key();
    pair_with(&host, &key);
    host.0
        .vaults
        .0
        .lock()
        .unwrap()
        .get_mut(&vid)
        .unwrap()
        .db_mut()
        .meta
        .custom_data
        .insert("KPXC_BROWSER_old name".into(), cd_item(key.clone()));
    remove_connection(&host, "test-browser");
    assert!(test_associate(&host, &mut Session::default(), &json!({ "id": "old name", "key": key })).is_err());
}

#[test]
fn saving_with_a_changed_file_keeps_connections() {
    let (vaults, vid) = test_vault();
    let host = TestHost { vaults, prefs: BrowserPrefs::default(), answer_access: true };
    let key = browser_key();
    pair_with(&host, &key);
    let map = host.vaults.0.lock().unwrap();
    // the other side of the merge: the file as it was before this browser connected
    let mut merged = map[&vid].db().clone();
    merged.meta.custom_data.clear();
    keep_connections(map[&vid].db(), &mut merged);
    assert_eq!(cd_string(merged.meta.custom_data.get("KPXC_BROWSER_test-browser")).as_deref(), Some(key.as_str()));
}

#[cfg(windows)]
#[test]
fn browser_list_is_sealed_and_reloads() {
    let file = std::env::temp_dir().join(format!("akp-browsers-{}.json", Uuid::new_v4()));
    let list = Browsers::load(Some(file.clone()));
    list.add("chrome", "c2VjcmV0LWtleQ==", false);
    let raw = std::fs::read(&file).unwrap();
    assert!(!String::from_utf8_lossy(&raw).contains("c2VjcmV0LWtleQ=="), "not in the clear");
    let again = Browsers::load(Some(file.clone()));
    assert_eq!(again.find("c2VjcmV0LWtleQ==").map(|b| b.name), Some("chrome".into()));
    let _ = std::fs::remove_file(file);
}

/// The number on the icon: matching logins, without asking and without handing anything out.
#[test]
fn count_logins_for_the_icon() {
    let (vaults, _) = test_vault();
    // answer_access false: a question to the user would deny everything
    let host = TestHost { vaults, prefs: BrowserPrefs { enabled: true, ..Default::default() }, answer_access: false };
    let key = browser_key();
    let mut s = pair_with(&host, &key);
    let count = |s: &mut Session, url: &str| {
        count_logins(&host, s, &json!({ "url": url, "keys": [{ "id": "test-browser", "key": key }] })).unwrap()
    };
    let found = count(&mut s, "https://github.com/session");
    assert_eq!(found["count"], 1);
    assert_eq!(found.len(), 1, "the number only");
    assert_eq!(count(&mut s, "https://nowhere.test/")["count"], 0);
    assert!(count_logins(&host, &mut Session::default(), &json!({ "url": "https://github.com/" })).is_err(), "needs a connection");
}

/// A new login from a session that never ran test-associate on the active vault (the active vault
/// changed, or the session is new) is saved when its keys are known there; unknown keys are not.
#[test]
fn new_login_with_known_keys_needs_no_test_associate() {
    let (vaults, vid) = test_vault();
    let host = TestHost { vaults, prefs: BrowserPrefs { enabled: true, ..Default::default() }, answer_access: true };
    let mut s = Session { client: Some(SecretKey::generate(&mut OsRng).public_key()), client_b64: "k".into(), ..Session::default() };
    associate(&host, &mut s, &json!({ "key": "k", "idKey": "browser-key" })).unwrap();
    let login = |keys: Value| {
        let mut fresh = Session { associated: true, ..Session::default() };
        set_login(&host, &mut fresh, &json!({ "url": "https://shop.test/login", "login": "me", "password": "pw1", "keys": keys }))
    };
    assert!(login(json!([{ "id": "test-browser", "key": "other" }])).is_err());
    assert!(login(json!([{ "id": "test-browser", "key": "browser-key" }])).is_ok());
    let map = host.vaults.0.lock().unwrap();
    assert!(map[&vid].db().iter_all_entries().any(|e| e.get_username() == Some("me")));
}
