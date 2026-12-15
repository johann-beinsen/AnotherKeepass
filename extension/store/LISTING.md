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

Style: short, plain sentences, like the listing of a typical password-manager extension. The permissions block
mirrors what the store shows on its own under "Permissions and data".

## English

**Name:** AnotherKeepass

**Summary** (Chrome ≤ 132 characters, Firefox ≤ 250):
Fills logins, cards and addresses from your AnotherKeepass vault. Works only with the AnotherKeepass app on your computer.

**Description:**

AnotherKeepass fills in logins, passwords, two-factor codes, payment cards and addresses from your KeePass database (.kdbx).

The extension needs the free AnotherKeepass desktop app for Windows and Linux. Without the app running, it does nothing: https://johann-beinsen.github.io/AnotherKeepass/

The thing computers do best is storing information. You shouldn't have to remember and type your passwords.

Features
- Fill in a login from the list under the sign-in field, or press Alt+Shift+L.
- Offer to save new logins and changed passwords after you sign in or sign up.
- See on the toolbar icon how many logins fit the page you are on.
- Generate a strong password on sign-up and password change forms.
- Fill in two-factor codes, payment cards and addresses.
- Use passkeys stored in your vault.
- Copy user names, passwords and codes from the toolbar. Copied passwords stay out of the Windows clipboard history and are cleared after a few seconds.

Permissions and data
- Access your data for all websites: needed to recognise login, payment and address fields on any site and to offer your items there. Only the item you choose is put into the page.
- Store data in your browser: the connection key for each vault, the sites where you chose "Never save", and the passkey setting. Passwords are not stored.
- Exchange messages with the AnotherKeepass app on this computer only (127.0.0.1), end-to-end encrypted.
- Nothing is sent to the developer or anyone else. No account, no analytics, no ads.

Every browser needs your one-time approval in the app before it receives anything. The app asks before it hands out a login, unless you have allowed that for good.

Open source under GPL-3.0: https://github.com/johann-beinsen/AnotherKeepass

A free hobby project, provided without warranty. There has been no external security audit yet: https://johann-beinsen.github.io/AnotherKeepass/en/privacy.html#liability

## Deutsch

**Name:** AnotherKeepass

**Kurzbeschreibung:**
Füllt Logins, Karten und Adressen aus deinem AnotherKeepass-Tresor aus. Funktioniert nur mit der AnotherKeepass-App auf deinem Computer.

**Beschreibung:**

AnotherKeepass füllt Logins, Passwörter, Zwei-Faktor-Codes, Zahlungskarten und Adressen aus deiner KeePass-Datenbank (.kdbx) aus.

Die Erweiterung braucht die kostenlose Desktop-App AnotherKeepass für Windows und Linux. Ohne laufende App tut sie nichts: https://johann-beinsen.github.io/AnotherKeepass/

Computer können Informationen am besten speichern. Du musst dir deine Passwörter nicht merken und abtippen.

Funktionen
- Login aus der Liste unter dem Anmeldefeld wählen oder Alt+Shift+L drücken.
- Nach Anmeldung oder Registrierung anbieten, neue Logins und geänderte Passwörter zu speichern.
- Am Symbol sehen, wie viele Logins zur offenen Seite passen.
- Bei Registrierung und Passwortänderung ein starkes Passwort aus dem Generator einsetzen.
- Zwei-Faktor-Codes, Zahlungskarten und Adressen ausfüllen.
- Passkeys aus deinem Tresor verwenden.
- Benutzernamen, Passwörter und Codes aus der Symbolleiste kopieren. Kopierte Passwörter landen nicht im Windows-Zwischenablageverlauf und werden nach wenigen Sekunden gelöscht.

Berechtigungen und Daten
- Auf Daten aller Websites zugreifen: nötig, um Anmelde-, Zahlungs- und Adressfelder auf jeder Seite zu erkennen und dort deine Einträge anzubieten. Ausgefüllt wird nur, was du auswählst.
- Daten im Browser speichern: den Verbindungsschlüssel zu jedem Tresor, die Seiten, für die du „Nie speichern“ gewählt hast, und die Passkey-Einstellung. Passwörter werden nicht gespeichert.
- Nachrichten nur mit der AnotherKeepass-App auf diesem Computer austauschen (127.0.0.1), Ende-zu-Ende verschlüsselt.
- Nichts geht an den Entwickler oder an Dritte. Kein Konto, keine Analyse, keine Werbung.

Jeder Browser braucht einmal deine Zustimmung in der App, bevor er etwas bekommt. Die App fragt vor jedem Login, außer du hast das dauerhaft erlaubt.

Open Source unter GPL-3.0: https://github.com/johann-beinsen/AnotherKeepass

Ein kostenloses Hobbyprojekt, ohne Gewähr. Ein externes Sicherheitsaudit gab es noch nicht: https://johann-beinsen.github.io/AnotherKeepass/datenschutz.html#haftung

## Chrome Web Store: privacy tab

**Single purpose:**
Fill in and save logins, cards and addresses from the user's AnotherKeepass password vault, which runs as a desktop app on the same computer.

**Permission justifications:**
- `activeTab`: fill the login the user picks in the toolbar popup or with the keyboard shortcut into the current tab.
- `scripting`: put the picked login into the page's fields when the user picks it in the popup.
- `storage`: keep the connection key to each vault, the sites where the user chose "Never save", and the passkey switch, locally in the browser.
- `privacy` (optional, requested only when the user turns on "Browser's own autofill off" in the popup): switch off the browser's own password saving and address/card autofill, whose suggestions open under the same field as the extension's list. Turning the switch off again hands the settings back to the browser.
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
The extension needs the AnotherKeepass desktop app (https://github.com/johann-beinsen/AnotherKeepass/releases) to do anything. It connects only to ws://127.0.0.1:47811–47813, where the app listens when "Settings › Browser › Connect to the browser" is on. The messages are NaCl crypto_box (tweetnacl, unmodified from npm). The code is bundled by Vite but not minified. To try it: install the app, create a vault, switch on the browser connection, click the toolbar icon › Connect and confirm in the app.

## Microsoft Edge Add-ons

Same Chrome package (`anotherkeepass-chrome-<version>.zip`), texts and privacy answers as for Chrome. Edge takes 1280×800 screenshots and the 440×280 tile too.
