# Store listing: AnotherKeepass browser extension

Texts and answers for the Chrome Web Store, Firefox Add-ons (AMO) and Microsoft Edge Add-ons.
Packages: `npm run extension` → `extension/dist/anotherkeepass-{chrome,firefox,source}-<version>.zip`.
Images: `node scripts/store-images.mjs` → `extension/store/images/{en,de}/`.

- Privacy policy: https://johann-beinsen.github.io/AnotherKeepass/en/privacy.html#extension
  (German: https://johann-beinsen.github.io/AnotherKeepass/datenschutz.html#erweiterung)
- Homepage: https://johann-beinsen.github.io/AnotherKeepass/
- Support: https://github.com/johann-beinsen/AnotherKeepass/issues
- Source: https://github.com/johann-beinsen/AnotherKeepass (GPL-3.0-or-later)
- Category: Chrome "Tools" (Productivity › Tools); Firefox "Privacy & Security"; Edge "Productivity"
- Images: screenshots 1280×800 (`1-login` … `5-popup`), small promo tile 440×280; icon
  128×128 comes from the package.

## English

**Name:** AnotherKeepass

**Summary** (Chrome ≤ 132 characters, Firefox ≤ 250):
Fill logins, cards and addresses from your AnotherKeepass vaults. Talks only to the app on your computer.

**Description:**

AnotherKeepass fills in logins, passwords, two-factor codes, payment cards and addresses from your KeePass vaults (.kdbx), right in the fields of the website you are on.

Requires the free AnotherKeepass desktop app (Windows and Linux): https://johann-beinsen.github.io/AnotherKeepass/

- Sign in with one click: pick a login from the list under the sign-in field, or press Alt+Shift+L.
- Save new logins: after you sign in or sign up, the extension offers to save the login, or to update a changed password.
- Strong passwords: on sign-up and change-password forms, a new password from the app's generator goes into both fields.
- Two-factor codes, payment cards and addresses fill in from the items in your vault.
- Passkeys from your vault, with the browser's own dialog as a fallback.
- Copy user names, passwords and codes from the toolbar; passwords copied through the app stay out of the Windows clipboard history and are cleared after a few seconds.

Private by design:
- The extension talks only to the AnotherKeepass app on your own computer (127.0.0.1), end-to-end encrypted. It sends nothing to the developer or anyone else: no account, no analytics, no ads.
- Every browser needs your approval in the app once before it gets anything, and the app asks before it hands out a login, unless you allowed that for good.
- Only the login you pick reaches the website. Hidden or covered fields are not filled (protection against clickjacking).

Open source (GPL-3.0): https://github.com/johann-beinsen/AnotherKeepass

## Deutsch

**Name:** AnotherKeepass

**Kurzbeschreibung:**
Füllt Logins, Karten und Adressen aus deinen AnotherKeepass-Tresoren aus. Spricht nur mit der App auf deinem Computer.

**Beschreibung:**

AnotherKeepass füllt Logins, Passwörter, Zwei-Faktor-Codes, Zahlungskarten und Adressen aus deinen KeePass-Tresoren (.kdbx) direkt in die Felder der Website ein, auf der du gerade bist.

Braucht die kostenlose Desktop-App AnotherKeepass (Windows und Linux): https://johann-beinsen.github.io/AnotherKeepass/

- Mit einem Klick anmelden: Login aus der Liste unter dem Anmeldefeld wählen oder Alt+Shift+L drücken.
- Neue Logins speichern: Nach der Anmeldung oder Registrierung bietet die Erweiterung an, den Login zu speichern oder ein geändertes Passwort zu aktualisieren.
- Starke Passwörter: Bei Registrierung und Passwortänderung kommt ein neues Passwort aus dem Generator der App in beide Felder.
- Zwei-Faktor-Codes, Zahlungskarten und Adressen aus den Einträgen deines Tresors.
- Passkeys aus deinem Tresor, mit dem Dialog des Browsers als Rückfall.
- Benutzernamen, Passwörter und Codes aus der Symbolleiste kopieren; über die App kopierte Passwörter landen nicht im Windows-Zwischenablageverlauf und werden nach wenigen Sekunden gelöscht.

Privat von Grund auf:
- Die Erweiterung spricht nur mit der AnotherKeepass-App auf deinem eigenen Computer (127.0.0.1), Ende-zu-Ende verschlüsselt. Sie sendet nichts an den Entwickler oder an Dritte: kein Konto, keine Analyse, keine Werbung.
- Jeder Browser braucht einmal deine Zustimmung in der App, bevor er etwas bekommt, und die App fragt, bevor sie einen Login herausgibt, wenn du das nicht dauerhaft erlaubt hast.
- Nur der gewählte Login erreicht die Website. Versteckte oder verdeckte Felder werden nicht ausgefüllt (Schutz gegen Clickjacking).

Open Source (GPL-3.0): https://github.com/johann-beinsen/AnotherKeepass

## Chrome Web Store: privacy tab

**Single purpose:**
Fill in and save logins, cards and addresses from the user's AnotherKeepass password vault, which runs as a desktop app on the same computer.

**Permission justifications:**
- `activeTab`: fill the login the user picks in the toolbar popup or with the keyboard shortcut into the current tab.
- `scripting`: put the picked login into the page's fields when the user picks it in the popup.
- `storage`: keep the connection key to each vault, the sites where the user chose "Never save", and the passkey switch, locally in the browser.
- Host permissions (`http://*/*`, `https://*/*`): recognise sign-in, sign-up, payment and address fields on any website the user signs in to, show the list of matching logins there and offer to save new logins. Logins are needed on any site, so no list of sites is possible.
- Remote code: No. All code is in the package; the only connection is a WebSocket to the AnotherKeepass app on 127.0.0.1.

**Data usage** (tick):
- Authentication information: yes (passwords, codes and passkeys are passed between the user's own vault app and the website the user fills).
- Personally identifiable information: yes (names and addresses, only when the user fills an address).
- Financial and payment information: yes (cards, only when the user fills a card).
- Website content: no. Web history: no. User activity: no. Location: no. Health: no. Personal communications: no.

Certify: not sold to third parties; not used or transferred for purposes unrelated to the single purpose; not used for creditworthiness or lending.

All of it goes only between the browser and the app on the same computer, never to the developer's or any other server.

## Firefox Add-ons (AMO)

- Distribution: "On this site".
- Source code: **Yes**. Upload `anotherkeepass-source-<version>.zip`; it has the build steps in SOURCE.md and rebuilds the Firefox zip byte for byte.
- Data collection: the manifest declares `none` (`data_collection_permissions`).
- License: GNU General Public License v3.0.

**Notes to reviewer:**
The extension needs the AnotherKeepass desktop app (https://github.com/johann-beinsen/AnotherKeepass/releases) to do anything. It connects only to ws://127.0.0.1:47811–47813, where the app listens when "Settings › Browser › Connect to the browser" is on. The protocol is the KeePassXC-Browser protocol (NaCl crypto_box via tweetnacl, unmodified from npm). The code is bundled by Vite but not minified. To try it: install the app, create a vault, switch on the browser connection, click the toolbar icon › Connect and confirm in the app.

## Microsoft Edge Add-ons

Same Chrome package (`anotherkeepass-chrome-<version>.zip`), texts and privacy answers as for Chrome. Edge takes 1280×800 screenshots and the 440×280 tile too.
