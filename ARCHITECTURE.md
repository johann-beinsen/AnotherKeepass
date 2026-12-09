# Architecture

AnotherKeepass is a Tauri 2 app: a Rust process owns all vault data and secrets, a WebView
(React) shows the UI. Every Rust and TypeScript file starts with a short header comment
saying what it is for; this page is the map.

## Processes

```
browser extension ─ native messaging ─ anotherkeepass.exe --proxy ─┐
(KeePassXC-Browser)                    (proxy.rs)                  │ named pipe / socket
own extension (extension/) ── ws://127.0.0.1:47811 (browser_ws.rs) ┤
                                                                   ▼
WebView (React UI) ── Tauri commands ──► Rust main process ◄── SSH clients (ssh.rs, pipe)
                    ◄─ events ─────────  (vaults, crypto, tray, Auto-Type)
```

- The **UI never holds the vault**. It gets lists of entries without secrets (`VaultDto`).
  It asks for a password only to show or edit it, and copying goes Rust → clipboard
  directly.
- **Browser requests** are encrypted (NaCl box) and need a stored association. The UI only
  answers confirmations (`browser_server.rs` ↔ `BrowserAskDialog`).

## Data flow

```
.kdbx file ──┐
             ├─► OpenVault (keepass::Database in memory) ─► VaultDto ─► UI model (model.ts)
Vaultwarden ─┘    vault/mod.rs                              vault/mod.rs   backend.ts
account           bitwarden/ decrypts the account into the same Database type
```

A Vaultwarden account becomes an ordinary `keepass::Database` in memory. Because of that,
list, search, Auto-Type, browser, passkeys and health work the same for both. Saving
writes the file (`write_db`); for an account, only the changed items go to the server.
`sync.rs` links a `.kdbx` with an account (two-way, newer change wins).

## Rust (`src-tauri/src`)

| Module | Purpose |
|---|---|
| `lib.rs` | Starts the app: plugins, state, command list, tray, windows |
| `vault/` | Open vaults. `mod.rs` core and DTOs, `open.rs` lifecycle and Windows Hello, `entries.rs` entry/folder commands, `settings.rs`, `watch.rs` reload on external changes |
| `bitwarden/` | Vaultwarden: `crypto.rs` keys and EncStrings, `api.rs` HTTP, `mapping.rs` cipher ↔ entry |
| `sync.rs` | Two-way sync of a `.kdbx` and an account |
| `browser/` | KeePassXC-Browser protocol: `mod.rs` session and dispatch, `actions.rs` logins/save/TOTP/groups, `webauthn.rs` passkeys |
| `browser_server.rs`, `proxy.rs` | Pipe server for the extension, native-messaging proxy mode |
| `browser_ws.rs` | Local WebSocket for the own extension: same protocol, only browser-extension origins |
| `passkeys.rs` | WebAuthn software authenticator (signing, attestation) |
| `autotype.rs`, `quick.rs` | Auto-Type and the quick-access window |
| `desktop.rs` | Tray, autostart, window behaviour, locking on Windows events, screen-capture protection |
| `hardening.rs` | Process hardening, DPAPI, pipe owner checks |
| `ssh.rs`, `keeshare.rs`, `health.rs`, `favicon.rs`, `clipboard.rs`, `hello.rs`, `transfer.rs`, `update.rs` | One feature each, see the file header |

## Frontend (`src`)

| File | Purpose |
|---|---|
| `main.tsx` | Picks the main app or the quick window (`?quick=1` → `QuickApp.tsx`) |
| `App.tsx` | App state and layout: vault list, entry list, navigation, all actions |
| `Detail.tsx` | Entry view and edit form |
| `ItemList.tsx`, `Dialogs.tsx`, `Setup.tsx` | List rows, small dialogs, first start |
| `*Dialog.tsx`, `SettingsPage.tsx`, `HealthOverview.tsx`, `CommandPalette.tsx` | One view each |
| `backend.ts` | All calls into Rust. Its browser variant (`mock.ts`) is the demo for `npm run dev` |
| `model.ts` | UI model ↔ KDBX mapping |
| `importers.ts`, `generator.ts`, `totp.ts`, `listGroups.ts` | Pure logic, each with a `*.check.ts` |
| `i18n.ts`, `i18n-settings.ts` | Texts in en/de/fr/es |
| `settings.ts` | One schema for defaults, the settings page and import validation |

## Security model

- Secrets stay in Rust. Protected values are zeroized when a vault locks.
- `hardening.rs` applies these protections at start:
  - Other processes of the same user cannot read our memory (process DACL).
  - DLLs load only from safe folders.
  - Crash reports contain no heap memory.
  - For troubleshooting, `AKP_NO_HARDENING=1` turns these off.
- The browser and SSH pipes are owner-only. The proxy checks that the pipe server is ours.
- The WebSocket for the own extension listens on 127.0.0.1 only and accepts only
  `chrome-extension://` and `moz-extension://` origins (a web page cannot fake its origin);
  every extension still has to be approved once, and the dialog names it.
- Account data on disk is protected with Windows DPAPI. Master passwords are never stored.
- Not protected: the WebView itself. Anything shown on screen is in its memory while it is
  shown.

## Own browser extension (`extension/`)

Manifest V3 for Chrome, Edge and Firefox, TypeScript, built with `npm run extension` into
`extension/dist/chrome` and `extension/dist/firefox`. `link.ts` speaks the KeePassXC-Browser
protocol (tweetnacl) to `browser_ws.rs`; pairings are kept per vault in `storage.local`. It
needs no registry entries, which is why it works the same in the Microsoft Store version.

- `popup.ts`: state, logins of the page, fill (`scripting.executeScript`), copy (through the
  app with `akp-copy`, so the copy skips the clipboard history and passwords get cleared;
  the browser's clipboard only as a fallback), two-factor code, lock.
- `inline.ts`: content script on all http(s) pages. A key button in login fields and, on
  focus, the list "Sign in as …" under the field (opened by focus alone only when it has
  something to pick or the vault is locked; the button shows every state). Typing into the
  user name field narrows the list. Closed shadow root, list in the top layer (popover), only
  trusted clicks and keys pick. It gets logins without passwords; the background hands out
  the password of the picked login only, and only to the frame that fetched the list for the
  same origin. Clickjacking guards: clicks count 400 ms after the list appeared or moved; a
  popover or dialog of the page opened over it puts ours back on top; `fields.ts exposed()`
  lets values only into fields that are visible (`checkVisibility`, effective opacity of all
  ancestors ≥ 0.5) and not covered (`elementsFromPoint`).
- `background.ts`: requests that hand out secrets for any page (`logins`, `fill`, `copy`,
  `totp`, `lock`) are answered only for the extension's own pages, never for content scripts.
  Alt+Shift+L asks the frame with the focus first (its list, or the only login at once).
- `fields.ts` decides per form what each field is (login, new password, one-time code,
  card, address) from `autocomplete`, names, placeholders and labels; `autofill.ts` fills a
  group. `background.ts` answers lists without secrets and hands out the picked item only.
- Saving: `inline.ts` sees a login being sent (submit, a submit-like button, Enter), the
  background keeps it for two minutes and the top frame shows the bar; `set-login` saves it.
- Cards and addresses travel only over the own WebSocket: `akp-get-cards/-identities` (lists)
  and `akp-get-card/-identity` (one item, `Ask::Fill` unless trusted) in `browser/items.rs`.
- Passkeys: `passkeys.ts` runs in the page's world and wraps `navigator.credentials`;
  `bridge.ts` passes requests to the background, which adds the origin from the browser and
  calls `passkeys-register/get`.
- Access per connection: "Allow all" in the app stores `AKP_BROWSER_TRUST_<name>` next to
  `KPXC_BROWSER_<name>` in the vault; Settings > Browser > "Disconnect all browsers" removes
  both.

## Where to start

- **New field type or item type**: edit `model.ts` (mapping) and `Detail.tsx` (UI). If it has
  to survive in Vaultwarden, also edit `bitwarden/mapping.rs`.
- **New language**: add a block to `i18n.ts` and to `i18n-settings.ts`, then add the language
  to `LANGS`.
- **New import format**: add a parser function in `importers.ts` and a case in
  `importers.check.ts`.
- **New setting**: add it to `settings.ts`. If Rust needs it, also add it to `DesktopPrefs` in
  `desktop.rs`.
- **New Tauri command**: write the function in the matching Rust module, register it in
  `lib.rs`, and add the wrapper in `backend.ts`.
