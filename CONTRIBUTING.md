# Contributing

Thanks for helping. AnotherKeepass is a password manager, so two things matter most: other
people must be able to read the code, and it must stay small.

## Before you open a pull request

```bash
npm run check                      # types, lint, frontend self-checks
cd src-tauri
cargo fmt
cargo clippy --all-targets -- -D warnings
cargo test --lib
cargo audit
```

CI (`.github/workflows/check.yml`) runs the same commands on Windows, and clippy and the tests
on Linux too. A red check means no merge.

To narrow down a crash or a hang, start the app with `AKP_NO_HARDENING=1`: the process
hardening (`src-tauri/src/hardening.rs`) stays off. The log is in
`%LOCALAPPDATA%\app.anotherkeepass.desktop\logs\anotherkeepass.log`.

## House rules

- **Read [ARCHITECTURE.md](ARCHITECTURE.md) first.** It says where things live.
- **Small modules.** If a file grows past ~800 lines, split it by topic before adding more.
- **No new dependency without a reason.** Use the standard library or a crate that is already
  in `Cargo.toml` / `package.json` when it can do the job. Say why in the PR when you add one.
- **Every logic change comes with a test.** Rust: `#[test]` in the same file. Frontend: a pure
  function plus a `*.check.ts` script (see `src/listGroups.check.ts`). Add the script to the
  `check` script in `package.json`.
- **Comments explain why, not what.** Every module starts with a `//!` (Rust) or `//` (TS)
  header that says what it is for.
- **English in code, UI text only through i18n.** Add the key to all four languages in
  `src/i18n.ts` or `src/i18n-settings.ts`. The type system shows a missing language.
- **The `.kdbx` stays compatible.** Data that KeePassXC does not know goes into entry
  custom data `AnotherKeepass.*`. Test with `keepassxc-cli` (see README).
- **Secrets stay in Rust.** The UI only gets protected values to show or edit them.
- **Security reports:** please do not open a public issue. Contact the maintainer privately
  first.

## Releases (maintainers)

1. Make sure CI on `main` is green (`check.yml`, both jobs).
2. Raise the version in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`.
3. Rename `## Unreleased` in `CHANGELOG.md` to the version and add a `<release>` line to
   `flatpak/app.anotherkeepass.desktop.metainfo.xml`. Commit and push.
4. Tag and push: `git tag -a v1.2.3 -m "AnotherKeepass 1.2.3"`, then `git push origin v1.2.3`.
   A tag with a hyphen (`v1.2.3-beta.1`) becomes a pre-release. Installed apps only offer it
   with "Include beta releases" and then open the release page instead of installing it.
   Pre-releases have no `.rpm` (RPM versions cannot contain a hyphen).
5. `.github/workflows/build.yml` builds Windows (NSIS exe and the Store MSIX) and Linux
   (AppImage, deb, rpm, Flatpak), signs the update packages and creates a **draft** release
   (about 10 minutes). It needs the repository secret `TAURI_SIGNING_PRIVATE_KEY`, the full
   content of the update key file.
6. Check the draft: `.exe` and `.AppImage`, each with a `.sig`, the `.deb`, `.rpm` and
   `.flatpak`, `latest.json` and `SHA256SUMS.txt`. Then publish it; installed apps only see
   the update after that.

## Microsoft Store (MSIX)

The release workflow also packs the Windows build as `AnotherKeepass_<version>_x64.msix`
(`msix/AppxManifest.xml`, `scripts/build-msix.mjs`). It is unsigned (the Store signs it), so it
is not part of the GitHub release, only an artifact of the workflow run.

1. In Partner Center reserve the name and open *Product management > Product identity*.
2. Add three repository variables (Settings > Secrets and variables > Actions > Variables):
   `MSIX_IDENTITY_NAME` (Package/Identity/Name), `MSIX_PUBLISHER` (Package/Identity/Publisher,
   starts with `CN=`) and `MSIX_PUBLISHER_NAME` (Package/Properties/PublisherDisplayName).
3. Make a release as above, then take the `.msix` from the run's `anotherkeepass-msix` artifact
   and upload it to the Store submission.
4. The package asks for one restricted capability, `runFullTrust` (a desktop app). Do not add
   `unvirtualizedResources`: the Store refused it (certification 10.6.3, November 2026).

Inside the package the app turns its own updater off (the Store updates it) and uses the
package's StartupTask for "Open at login". The browser extension needs nothing from the
package: it connects over a local WebSocket.

## License

By contributing you agree that your work is published under the
[GPL-3.0-or-later](LICENSE), like the rest of the project.
