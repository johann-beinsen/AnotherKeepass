# AnotherKeepass

KeePass the way you’d expect it today. Browser autofill, passkeys, no account, and your file
stays with you.

**[Microsoft Store](https://apps.microsoft.com/detail/9PCKF146N4SV)** ·
**[Download](https://github.com/johann-beinsen/AnotherKeepass/releases/latest)** ·
**[Website](https://johann-beinsen.github.io/AnotherKeepass/en/)**

![Main window of AnotherKeepass in the dark theme](docs/img/app-dark.webp)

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
without warranty of any kind (see sections 15 and 16 of the [license](LICENSE)). It is built
with AI, there has been no external security audit yet, and bugs that lose data cannot be ruled
out: keep backups of your vaults and of your master password, key file and spare YubiKey.
Please report security problems privately as described in [SECURITY.md](SECURITY.md). Details:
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

### 1.0 (Windows release)

Windows is the supported platform; the Windows exe is not code-signed yet (SignPath is applied
for) and Linux stays a preview. Vaultwarden SSO has only been tried against a mock server and
the screen reader pass (NVDA) is still to be done; anything found there is handled as a bug.

### After 1.0

- Code signing for the Windows exe (SignPath Foundation).
- Vaultwarden SSO against a real server; a screen reader pass with NVDA.
- macOS: active window for Auto-Type, screen lock signals.
- Linux: Secret Service for the "remember 2FA" token (without it the token is not stored),
  unlock through Polkit.
- New major versions of the crypto crates, which removes the `cargo audit` exceptions.
- Vaultwarden organizations: moving items between collections.
- An external security audit.
