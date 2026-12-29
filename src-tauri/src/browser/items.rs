//! Cards and addresses for the own extension (not part of the KeePassXC protocol).
//!
//! The list has no secrets (card: last four digits). The full item only comes with
//! `akp-get-card` / `akp-get-identity`, after a yes in the app unless the connection was
//! trusted with "Allow all" (or the user turned off access confirmation).

use super::*;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Kind {
    Card,
    Identity,
}

const CD_TYPE: &str = "AnotherKeepass.Type";

/// Item type like the UI decides it (`typeOf` in src/model.ts): custom data first, then fields.
pub(super) fn kind_of(e: &Entry) -> Option<Kind> {
    match cd_string(e.custom_data.get(CD_TYPE)).as_deref() {
        Some("card") => Some(Kind::Card),
        Some("identity") => Some(Kind::Identity),
        Some(_) => None,
        None if e.get("Card number").is_some() => Some(Kind::Card),
        None if ["Full name", "First name", "Last name"].iter().any(|n| e.get(n).is_some()) => Some(Kind::Identity),
        None => None,
    }
}

fn get(e: &Entry, name: &str) -> String {
    e.get(name).unwrap_or_default().trim().to_string()
}

pub(super) fn in_trash(db: &Database, parent: GroupId) -> bool {
    let bin = db.recycle_bin().map(|g| g.id());
    let mut g = Some(parent);
    while let Some(gid) = g {
        if Some(gid) == bin {
            return true;
        }
        g = db.group(gid).and_then(|x| x.parent().map(|p| p.id()));
    }
    false
}

/// Vaults the extension may read from: proven associations, only the active one unless "search all".
fn readable_vaults(host: &dyn Host, s: &Session, p: &Value) -> Vec<String> {
    let mut ids: Vec<String> = allowed_vaults(host, s, p).into_iter().collect();
    if !host.prefs().search_all {
        let active = active_id(host);
        ids.retain(|v| Some(v) == active.as_ref());
    }
    ids.sort();
    ids
}

fn own_extension(s: &Session) -> Result<(), u32> {
    if s.origin.is_none() {
        return Err(E_INCORRECT_ACTION);
    }
    if !s.associated {
        return Err(E_ASSOCIATION_FAILED);
    }
    Ok(())
}

/// "MM/YY", "MM/YYYY", "M/YYYY", "MM-YY", "YYYY-MM" → ("MM", "YYYY").
pub(super) fn expiry(raw: &str) -> Option<(String, String)> {
    let parts: Vec<&str> = raw.split(|c: char| !c.is_ascii_digit()).filter(|p| !p.is_empty()).collect();
    let (m, y) = match parts.as_slice() {
        [a, b] if a.len() == 4 => (*b, *a),
        [a, b] => (*a, *b),
        [one] if one.len() == 4 => (&one[..2], &one[2..]), // "0327"
        _ => return None,
    };
    let month: u32 = m.parse().ok().filter(|m| (1..=12).contains(m))?;
    let year = match y.len() {
        2 => format!("20{y}"),
        4 => y.to_string(),
        _ => return None,
    };
    Some((format!("{month:02}"), year))
}

/// Identity as structured parts. Items typed in older versions have "Full name" and one
/// multi-line "Address"; their parts are derived (last line "12345 City").
pub(super) fn identity_parts(e: &Entry) -> Map<String, Value> {
    let mut given = get(e, "First name");
    let mut family = get(e, "Last name");
    let full = get(e, "Full name");
    if given.is_empty() && family.is_empty() && !full.is_empty() {
        let (g, f) = full.rsplit_once(' ').unwrap_or((full.as_str(), ""));
        given = g.to_string();
        family = f.to_string();
    }
    let name = if full.is_empty() {
        [given.as_str(), get(e, "Middle name").as_str(), family.as_str()]
            .iter()
            .filter(|s| !s.is_empty())
            .copied()
            .collect::<Vec<_>>()
            .join(" ")
    } else {
        full
    };
    let address = get(e, "Address");
    let (mut street, mut line2, mut postal, mut city) = (address.clone(), get(e, "Address 2"), get(e, "Postal code"), get(e, "City"));
    let lines: Vec<&str> = address.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    if lines.len() > 1 {
        street = lines[0].to_string();
        let last = lines[lines.len() - 1];
        let mut middle = &lines[1..lines.len() - 1];
        match last.split_once(' ').filter(|(code, _)| code.len() >= 3 && code.chars().any(|c| c.is_ascii_digit())) {
            Some((code, town)) if postal.is_empty() && city.is_empty() => {
                postal = code.to_string();
                city = town.trim().to_string();
            }
            _ => middle = &lines[1..],
        }
        if line2.is_empty() {
            line2 = middle.join(", ");
        }
    }
    params(&[
        ("given", json!(given)),
        ("middle", json!(get(e, "Middle name"))),
        ("family", json!(family)),
        ("name", json!(name)),
        ("email", json!(get(e, "Email"))),
        ("phone", json!(get(e, "Phone"))),
        ("company", json!(get(e, "Company"))),
        ("street", json!(street)),
        ("line2", json!(line2)),
        ("postal", json!(postal)),
        ("city", json!(city)),
        ("state", json!(get(e, "State"))),
        ("country", json!(get(e, "Country"))),
        ("birthday", json!(get(e, "Date of birth"))),
    ])
}

fn card_parts(e: &Entry) -> Map<String, Value> {
    let number: String = get(e, "Card number").chars().filter(char::is_ascii_digit).collect();
    let (month, year) = expiry(&get(e, "Card expiry")).unwrap_or_default();
    params(&[
        ("holder", json!(get(e, "Cardholder"))),
        ("number", json!(number)),
        ("month", json!(month)),
        ("year", json!(year)),
        ("cvc", json!(get(e, "CVC"))),
    ])
}

/// The list for the dropdown: no secrets.
pub(super) fn list_items(host: &dyn Host, s: &mut Session, p: &Value, kind: Kind) -> ActionResult {
    own_extension(s)?;
    let vaults = readable_vaults(host, s, p);
    let map = host.vaults().0.lock().map_err(|_| E_NO_LOGINS)?;
    let mut items = Vec::new();
    for vid in &vaults {
        let Some(v) = map.get(vid) else { continue };
        for e in v.db().iter_all_entries() {
            if kind_of(&e) != Some(kind) || in_trash(v.db(), e.parent().id()) {
                continue;
            }
            let title = e.get_title().unwrap_or_default().to_string();
            let item = match kind {
                Kind::Card => {
                    let c = card_parts(&e);
                    let number = c["number"].as_str().unwrap_or_default();
                    let last4 = &number[number.len().saturating_sub(4)..];
                    json!({ "uuid": uuid_hex(e.id().uuid()), "title": title, "holder": c["holder"], "last4": last4,
                        "month": c["month"], "year": c["year"] })
                }
                Kind::Identity => {
                    let i = identity_parts(&e);
                    json!({ "uuid": uuid_hex(e.id().uuid()), "title": title, "name": i["name"], "city": i["city"] })
                }
            };
            items.push(item);
        }
    }
    items.sort_by_key(|i| i["title"].as_str().unwrap_or_default().to_lowercase());
    Ok(params(&[("items", json!(items))]))
}

/// The popup's copy buttons: the extension already holds the value (a login it was given, a
/// code), the app only puts it on the clipboard its own way. Nothing is read from the vault.
pub(super) fn copy(host: &dyn Host, s: &mut Session, p: &Value) -> ActionResult {
    own_extension(s)?;
    let text = p["text"].as_str().filter(|t| !t.is_empty() && t.len() <= 64 * 1024).ok_or(E_INCORRECT_ACTION)?;
    let secret = p["secret"].as_bool().unwrap_or(true);
    if host.copy_to_clipboard(text.to_string(), secret) { Ok(Map::new()) } else { Err(E_CANCELLED_OR_DENIED) }
}

/// The popup found no login for the page: the user looks for it in the app. Nothing goes back.
pub(super) fn search(host: &dyn Host, s: &mut Session) -> ActionResult {
    own_extension(s)?;
    if !s.associated {
        return Err(E_ASSOCIATION_FAILED);
    }
    if host.show_search() { Ok(Map::new()) } else { Err(E_INCORRECT_ACTION) }
}

/// One full item; asks in the app unless the connection is trusted.
pub(super) fn get_item(host: &dyn Host, s: &mut Session, p: &Value, kind: Kind) -> ActionResult {
    own_extension(s)?;
    let uuid = p["uuid"].as_str().and_then(parse_uuid_hex).ok_or(E_NO_VALID_UUID)?;
    let keys = keys_of(p);
    let vaults = readable_vaults(host, s, p);
    let (vid, title, ask) = {
        let map = host.vaults().0.lock().map_err(|_| E_NO_VALID_UUID)?;
        let (vid, v, e) = vaults
            .iter()
            .filter_map(|vid| map.get(vid).map(|v| (vid, v)))
            .find_map(|(vid, v)| v.db().entry(EntryId::from(uuid)).map(|e| (vid.clone(), v, e)))
            .ok_or(E_NO_VALID_UUID)?;
        if kind_of(&e) != Some(kind) || in_trash(v.db(), e.parent().id()) {
            return Err(E_NO_VALID_UUID);
        }
        let ask = !host.prefs().no_access_confirm && !trusted(host, v, &keys);
        (vid, e.get_title().unwrap_or_default().to_string(), ask)
    };
    if ask {
        let what = if kind == Kind::Card { "card" } else { "identity" };
        let site = p["url"].as_str().and_then(site).map(|s| s.host).unwrap_or_default();
        let answer = host.ask(Ask::Fill { what, title, site }).filter(|a| a["ok"].as_bool() == Some(true)).ok_or(E_CANCELLED_OR_DENIED)?;
        if answer["trustAll"].as_bool() == Some(true) {
            trust_connection(host, std::slice::from_ref(&vid), &keys);
        }
    }
    let mut map = host.vaults().0.lock().map_err(|_| E_NO_VALID_UUID)?;
    let v = map.get_mut(&vid).ok_or(E_NO_VALID_UUID)?;
    let e = v.db().entry(EntryId::from(uuid)).ok_or(E_NO_VALID_UUID)?;
    let mut out = match kind {
        Kind::Card => card_parts(&e),
        Kind::Identity => identity_parts(&e),
    };
    out.insert("title".into(), json!(e.get_title().unwrap_or_default()));
    host.entry_used(v, &vid, EntryId::from(uuid));
    Ok(out)
}
