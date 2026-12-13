# AnotherKeepass

KeePass-compatible desktop password manager (KDBX 4) with a Material 3 Expressive UI.
Tauri 2 + Rust (`keepass` crate) + React/TypeScript.

Your vaults stay ordinary `.kdbx` files that KeePassXC, KeePass2 and KeePassDX open too.

- Several vaults at once, folders, tags, pinned items, templates, attachments, history
- TOTP, password generator, password health (weak / reused / old / breached)
- Search with KeePassXC-style operators (`user:`, `url:`, `tag:`, `is:weak`, `-exclude`, …)
- Eight color schemes plus your own, light / dark / OLED / follow the system; resizable columns
- Auto-Type, quick-access window (Ctrl+Alt+K), command palette (Ctrl+K), tray
- Own browser extension for Chrome, Edge and Firefox: logins, cards, addresses, codes, saving, passkeys
- SSH agent (KeeAgent compatible), KeeShare, Windows Hello quick unlock, YubiKey challenge-response
- Vaultwarden accounts as vaults, two-way sync between a `.kdbx` and an account
- Import from Bitwarden, 1Password, Proton Pass and KeePassXC CSV

How the code is organised: [ARCHITECTURE.md](ARCHITECTURE.md). How to contribute:
[CONTRIBUTING.md](CONTRIBUTING.md). License: [GPL-3.0-or-later](LICENSE).

## No warranty

AnotherKeepass is a free, non-commercial hobby project by one person. It is provided as is,
without warranty of any kind (see sections 15 and 16 of the [license](LICENSE)). There has
been no external security audit yet, and bugs that lose data cannot be ruled out: keep backups
of your vaults and of your master password, key file and spare YubiKey. Please report security
problems privately as described in [SECURITY.md](SECURITY.md). Details:
[warranty and liability](https://johann-beinsen.github.io/AnotherKeepass/en/privacy.html#liability).

## Develop

```bash
npm install
npm run dev          # browser preview with in-memory demo vaults (any password)
npx tauri dev        # desktop app with real .kdbx files
```

## Install and update

On Windows, install it from the [Microsoft Store](https://apps.microsoft.com/detail/9PCKF146N4SV), which also updates it. Or download
the installer from the [releases](https://github.com/johann-beinsen/AnotherKeepass/releases).
With the installer the app updates itself: it checks at start and once a day, downloads in the background and
installs on a click (or on its own while idle in the tray). An update is installed only if
it carries the project's update signature (minisign, public key in `src-tauri/tauri.conf.json`).

Windows is the supported platform; the Linux packages are a preview and hardly tested.

Releases are built by GitHub Actions from the tagged source (`.github/workflows/build.yml`).
Windows code signing (SignPath Foundation) is being set up; until then Windows may warn about an
unknown publisher, and Microsoft Defender's ML scanner may flag a fresh build.

Making a release: see [CONTRIBUTING.md](CONTRIBUTING.md#releases-maintainers).

## Build

```bash
npx tauri build --bundles nsis       # Windows: exe + installer
npx tauri build --bundles appimage   # Linux (or use .github/workflows/build.yml)
```

## Tests

```bash
npx tsc -b
node src/totp.check.ts
node src/generator.check.ts
node src/model.check.ts
node src/importers.check.ts
node src/listGroups.check.ts
cd src-tauri && cargo test --lib
```

Own browser extension: install it from the [Chrome Web Store](https://chromewebstore.google.com/detail/anotherkeepass/ipnohcajjdlbmlobomlpokjhdefhjahd)
(Chrome, Edge, Brave and other Chromium browsers) or from [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/anotherkeepass-browser/).

To build it yourself, `npm run extension` builds `extension/dist/chrome` and
`extension/dist/firefox` (load unpacked) plus one zip per browser for the stores and the
source package for addons.mozilla.org, with the version from `package.json`. Store texts and
privacy answers are in `extension/store/LISTING.md`; `node scripts/store-images.mjs` makes the
store images.

Browser integration: the extension connects to the app over a local WebSocket
(`127.0.0.1:47811–47813`), no native messaging and no registry entries. Switch it on under
Settings > Browser and filling.

KeePassXC compatibility in both directions (needs `keepassxc-cli`; CI runs it on Linux):

```bash
bash scripts/compat.sh
```

## How data maps to KDBX

| UI | KDBX |
|---|---|
| Vault | one `.kdbx` file |
| Folder | group (Recycle Bin = KeePass recycle bin) |
| Title / username / password / website / note | standard strings |
| Custom fields, card, identity | custom strings (hidden/TOTP = protected) |
| TOTP | `otp` string (`otpauth://`, KeePassXC format) |
| Pinned | tag `pinned` |
| Item type, field kinds | entry custom data `AnotherKeepass.*` |
| Attachments, expiry, history | native KDBX features |

KDBX 3.1 files are read; on first save they are upgraded to KDBX 4 (like KeePassXC)
and the original is kept as `<file>.kdbx3-backup`.

Secrets stay in the Rust process: the UI fetches protected values only to show or edit
them, and copying goes straight to the clipboard (excluded from Windows clipboard history,
cleared after the configured time only if unchanged).

## Roadmap

Done: KDBX core, entry lifecycle, desktop integration, own browser extension, Vaultwarden,
import, hardening, auto-update. Confirmed by hand on Windows: master key change, in-app
update, the extension with the exe and the Store version, Vaultwarden against a real server.

### Before 1.0 (Windows release)

No new features until 1.0, only fixes, checks and shipping. In this order:

1. **CI green again:** a Clippy error that only shows on Linux
   (`src-tauri/src/vault/yubikey.rs`) and six `cargo audit` advisories in dependencies. Until
   it is green, the KeePassXC check in CI does not run either.
2. **0.7.0-beta.1:** the changes to the browser extension go out as a beta first, not as a
   regular update.
3. **YubiKey:** done. Setting it up and removing it in Settings > Security works on real
   hardware (tested with 0.7.0-beta.1).
4. **Extension in the stores:** the Chrome Web Store and Firefox listings are live and linked from
   the website and this README; the app links the Chrome Web Store so far.
5. **0.7.0** once the listings are live.
6. **Windows distribution:** the exe installer stays (the in-app updater only works there, and
   not everyone can use the Store). The unsigned MSIX goes to the Store only, not into the
   public release. SignPath signing if it is approved in time, otherwise 1.0 ships an unsigned
   exe. No build for Windows before 10.
7. **Remaining checks:** Vaultwarden SSO against a real server (or label SSO experimental), a
   pass with the NVDA screen reader, French and Spanish proofread. Linux stays a preview.
8. **1.0.0-rc.1** through the beta channel, three weeks of fixes only, then 1.0.0.

### After 1.0

- macOS: active window for Auto-Type, screen lock signals.
- Linux: Secret Service for the "remember 2FA" token (without it the token is not stored),
  unlock through Polkit.
- New major versions of the crypto crates, which removes the `cargo audit` exceptions.
- Vaultwarden organizations: moving items between collections.
- An external security audit.
