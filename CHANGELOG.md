# Changelog

## 1.1.0

- **Quick search opens after unlocking.** Pressed with every vault locked, the shortcut brings up
  the app as before; once unlocked, the search now follows by itself and the app's window goes
  back to where it was.
- **Quick search: Ctrl+T copies the one-time code.**
- **Fixed: an open quick search kept showing entry names** when the app locked itself meanwhile.
- **Errors no longer go unseen in the background.** A failed save or Auto-Type brings the app to
  the front, but only once you have not typed or moved the mouse for two seconds. These notices and a
  failed Vaultwarden sync stay on screen until you close them.
- **Extension: "Search in AnotherKeepass"** in the popup when there is no login for the page. It
  opens the app's quick search; the extension learns nothing about other entries.
- **Extension: "Unlock" always brings the running app to the front**, also with "Ask to unlock
  when the browser needs a login" turned off.
- **Extension: one quiet icon per form.** The app's icon sits only in the first field, sized to
  fit it, instead of a coloured button in every field. The number of logins is on the toolbar icon.
  The list still opens in the other fields.

## 1.0.0

- **Settings > Browser and filling links to Firefox Add-ons** next to the Chrome Web Store.
- **Fixed: the YubiKey recovery code hint** said a replacement key could be set up in the app.
  It is done with Yubico Authenticator.
- **New logins start with an empty password field**, ready for pasting one; "Generate password"
  fills it. The old behaviour is the setting General > Entries > "Suggest a password for new
  logins" (now off for new installations; existing settings are kept).
- **Empty fields show an example** while editing: what goes in and in which format, such as
  "1234 1234 1234 1234" and "MM/YY" for cards, for every entry type and template, in all four
  languages.
- **Extension: the switches moved behind a gear** next to the lock in the popup.
- **Extension: "Browser's own autofill off"**, a new switch behind the gear. The browser's own
  suggestions open under the same field as the extension's list and can cover it; the switch
  turns off saving and filling of passwords, addresses and cards in the browser itself (after
  asking for the permission to do so) and gives these settings back when turned off.
- **The browser extension's questions open in a small window on the screen the mouse is on**
  (new connection, access to logins, saving a passkey, cards), like the quick search, instead of
  bringing the main window to the front. Esc says no.
- **Fields with one possible shape keep it while you type.** Card number in groups (4-6-5 for
  American Express), expiry as MM/YY with the slash set by itself (no month 13), CVC and PIN only
  digits (CVC three, four for American Express), IBAN in groups of four, port only digits. Pasted
  text is cleaned the same way; saved values are left alone until edited.
- **YubiKey setup picks a free slot by itself:** slot 2 first, else slot 1. If both are in use,
  the app says so and overwrites neither.
- **Fixed: saving a new login from the browser could fail** when another vault had become the
  active one since the page was loaded. The log now says for each save from the browser whether
  it worked and, if not, why (no user names or passwords).
- **The log says how each passkey request ended** (site and error code, no keys), so a request
  that ends in the browser's own dialog can be traced.
- **Linux stays a preview.** Some features depend on Windows interfaces (Windows Hello, the
  update installer, parts of Auto-Type) and are missing or untested there.
- **Known limits at 1.0:** the Windows exe is not code-signed yet (SmartScreen may warn; the Store
  version is signed by Microsoft), Vaultwarden SSO has only been tried against a mock server, and a
  screen reader pass is still to be done.

## 0.7.0

- **The browser extension is in the [Chrome Web Store](https://chromewebstore.google.com/detail/anotherkeepass/ipnohcajjdlbmlobomlpokjhdefhjahd).**
  Settings > Browser and filling links to it.
- **Browser extension: the number of logins on the toolbar icon** for the page you are on.
  Passwords are not handed out for it and the app asks nothing. App and extension both need this
  version.
- **Fixed: Vaultwarden SSO sign-in could hang** until it timed out when the browser's answer
  arrived in pieces.
- **Fixed: the browser extension had to be connected again after every restart.** The same
  fault made entries lose their type (card, note, identity, Wi-Fi) and "allow all" stop working
  once a vault was closed and opened again. Nothing was lost in the files.
- **Browser extension: connect once.** The browser now keeps one key and the app remembers it,
  so one "yes" covers all your vaults, also ones you open later, and survives another device
  saving the file. Settings > Browser and filling lists the connected browsers. A second browser
  no longer replaces the first one when both keep the suggested name. App and extension both
  need this version.
- **Security updates** of libraries the app is built with (web addresses, JSON, cookies).
- **More settings for the browser extension** (Settings > Browser and filling): button in
  input fields, list on click, offering to save, cards and addresses, animations, copying the
  two-factor code after a fill, signing in right after filling (off by default), and a list of
  connected browsers that can be removed one by one. The popup can switch the extension off
  for a single site. App and extension both need this version.

- **Browser extension: softer motion.** The list, field button and save bar fade and slide in
  and out, rows and buttons react to hover and press, and the popup rises in gently. Filled
  fields glow briefly. All of it is off with "reduce motion" in the system settings.
- **KeePassXC-Browser is no longer supported.** Use the AnotherKeepass extension instead;
  "Connect to the browser" is the only switch.

- **YubiKey: set up in Settings → Security, in a few clicks.** Plug in the key and press
  "Find key". A slot that already answers challenge-response (for example from KeePassXC) is
  used as it is. An empty slot 2 is set up by the app itself (HMAC-SHA1, no touch, like
  `ykman otp chalresp`). It shows a recovery code once and can write the same secret to a
  second key. A slot that is in use is never overwritten. After confirming with the master
  password the vault needs the key, and removing it works the same way.
- **The lock screen shows the YubiKey only once it is set up**, as one line. For vaults from
  KeePassXC, "Protected with a YubiKey?" appears after a wrong key. "New vault" and "Change
  master password" no longer have YubiKey options.
- **No-warranty note in the open.** Settings → General → Help now has "Free and without
  warranty", which opens the new "Warranty and liability" section of the privacy page. The
  website footer, README and store texts say the same, and the website's security section no
  longer promises more than the hardening does.

## 0.6.2

- **YubiKey: the unlock screen no longer loads forever.** The USB library waited for the key
  without end, so a slot without challenge-response, a touch that never came or a key pulled
  out hung the unlock, and the next attempt fought the stuck one over the key. It now gives up
  after 3 s (20 s while the key blinks for a touch), and the keys are asked one at a time.
- **YubiKey: a key that does not answer is no longer reported as a wrong password**, and the
  reason is written to the log. While unlocking with a YubiKey the screen asks to touch it.
- **"New entry" menu: more compact**, with plain icons, so it fits in the default window; in
  a smaller window it scrolls instead of being cut off.

## 0.6.1

- **Extension: cards and addresses work over the real connection.** The key exchange dropped
  the extension's origin, so the app refused cards and addresses and the connection dialog
  did not show which extension asked. A test now goes through the real socket.
- **Extension: protection against clickjacking.** A click in the list counts only after it
  has stood still for a moment; if the page opens something of its own over the list, ours
  goes back on top; logins, cards and addresses go only into fields that are clearly visible
  (not see-through, not covered by something else). Otherwise the list says that nothing was
  filled.
- **Extension: copying goes through the app**, so copied passwords stay out of the Windows
  clipboard history and are cleared after the app's clipboard time. The popup also copies
  two-factor codes and has a button to lock the vault, and it updates by itself once the
  vault is unlocked.
- **Extension: quieter when the app is closed.** Focusing a field opens the list only when it
  has something to offer or the vault is locked; the button in the field still explains any
  other state. No "Save login?" bar while the app is not reachable or not connected.
- **Extension: saving with the vault locked** brings up the app for unlocking and then saves.
- **Extension: Alt+Shift+L** opens the list in the focused field (also inside frames) and
  fills straight away when there is only one login.
- **Extension: typing narrows the list** of logins in the user name field.
- **Extension, field detection:** change-password forms with three fields keep the current
  password apart (the generator fills only the new ones, saving takes the new one); a CVC field
  of type password no longer shows logins; postal and voucher codes no longer count as
  two-factor codes, which broke address forms; "Street and house number" and "MM/YY" fields
  are recognised as one field.
- **Extension, robustness:** passkey requests no longer hang in tabs that were open while the
  extension was updated; a page's cancel (AbortSignal) ends a passkey request at once; a
  program that answers on the extension's port no longer blocks the connection; single-page
  apps that change their address keep working; after saving a login the lists are fetched
  again; content scripts can no longer ask for the logins of other pages.
- **Browser dialogs:** a request nobody answered within two minutes disappears from the app,
  and two requests in a row no longer share the state of one dialog.
- **Extension packages:** `npm run extension` also writes the zips for the Chrome Web Store
  and addons.mozilla.org, with the version from `package.json`. Firefox declares that the
  extension collects no data. `npm run check` checks the extension's translations.
- **Ready for the stores:** a source package for addons.mozilla.org that rebuilds the Firefox
  zip byte for byte, store texts and privacy answers (`extension/store/LISTING.md`), store
  images in English and German (`scripts/store-images.mjs`), and a section about the
  extension on the privacy page.

## 0.6.0

- **Extension: save and update logins.** After you sign in or sign up, a bar asks "Save
  login?" or "Update password?", with "Not now" and "Never here" (sites can be taken off that
  list again in the popup).
- **Extension: password generator** in sign-up and change-password fields: the list offers a
  strong password and fills it into both fields.
- **Extension: two-factor codes** fill into code fields, also into a row of one-digit boxes.
- **Extension: credit cards** fill into payment forms (number, also split into four boxes or
  into the frames of a payment provider, expiry as one field or two lists, holder, CVC). The
  list shows only the last four digits; the full card comes after a yes in the app or with
  "Allow all".
- **Extension: addresses** fill into address forms in English, German, French and Spanish
  (name, company, street and house number, postal code, city, country lists, email, phone,
  birthday).
- **Extension: passkeys** from the vault on websites; when the vault has none, or you cancel,
  the browser's own passkey dialog takes over. Can be turned off in the popup.
- **Identities** now have separate fields for first and last name, company, postal code, city
  and country. Older identities with one name and one address field keep working.

- **Allow all:** the access dialog has an "Allow all" button, and the connection dialog a
  switch for it: that browser then gets every matching login on every site without asking.
  "Remember this decision" is on by default.
- **Disconnect all browsers:** Settings > Browser > Advanced removes all browser connections
  (and "Allow all") of the unlocked vaults.
- **Extension:** a list of the matching logins right in login fields ("Sign in as …"), with a
  key button and the number of logins; arrow keys and Enter work too. The popup asks once for
  access to all websites when the browser has not granted it yet.

## 0.5.0

- **Own browser extension (preview):** `extension/` holds a first AnotherKeepass extension for
  Chrome, Edge and Firefox. It connects to the app over a local port instead of native
  messaging, so it needs no registry entries and no PowerShell step in the Store version. It
  shows the logins for the current page, fills them (click or Alt+Shift+L) and copies user
  name or password. Not in the browser stores yet; load it unpacked after `npm run extension`.
- **Browser connection dialog** shows which extension asks to connect.
- New setting under Browser > Advanced: "Allow the AnotherKeepass extension" (on).

## 0.4.2

- **Microsoft Store version, browser:** while the one-time PowerShell step for the browser
  integration is still missing, the main window says so and opens the right settings page. The
  step itself says to open PowerShell from the Start menu and to restart the browser afterwards.
- **Help and support:** Settings > General has a link to the support form on the website.

## 0.4.1

- **YubiKey, explained:** the YubiKey row shows what it is for and has a "Check YubiKey" button
  (is a key plugged in, does the slot answer, nothing is written to the key) and a fold-out
  guide for setting up the slot, with a note to keep a backup. Written for hardware this
  project could not test with: please report what a real key does.
- **YubiKey for an existing vault:** "Change master password" can now add or remove the YubiKey, not
  only keep it. Adding asks you to confirm that you checked it and keep a backup. After every key
  change the vault is opened again with the new key; if that fails the old key goes back, so a
  change cannot lock you out.
- **Wrong key hint:** the unlock error names the YubiKey and key file as possible causes.
- **Dropdowns in the app's look** instead of the grey system list (vault mode, folder, settings,
  import, key derivation and more), with keyboard use and Escape closing the list first.
- **Close the details:** an entry's details have a close button (and Escape), and opening
  Password health shows the overview instead of the last entry.
- **One show-password button** on the unlock screen (the browser's own one is hidden).
- **Microsoft Store version, browser integration:** the package no longer asks for the
  restricted `unvirtualizedResources` capability, which the Store refused. Windows therefore
  keeps the Store app from writing the browsers' registry entries, so the browser settings show
  lines to paste once into PowerShell (no admin rights needed). They keep an existing KeePassXC
  entry and put it back when the integration is switched off. The manifest files are kept in
  `%USERPROFILE%\.anotherkeepass`. The installer and AppImage versions are unchanged.
- **Microsoft Store version, icon:** the taskbar and Start show the round icon at full size
  instead of a small one on a dark tile.

## 0.4.0

- **Nothing lost after a failed save:** if a save failed for good, the change was kept in
  `<file>.unsaved.kdbx` but nothing picked it up. Opening the vault now merges that copy back
  in, saves and removes it, and says so.
- **Backup before saving is on by default** for new installations: the previous version of the
  file stays next to the vault as `<name>.old.kdbx`. Switch it off under Settings > Entries >
  Advanced.
- **Keyboard and screen reader:** Escape closes the dialog on top (the generator did not
  react to it, and the edit form behind it reacted instead); Tab stays inside a dialog and
  focus returns afterwards; dialogs and switches announce themselves as such; filter chips say
  whether they are on; animations stop when the system asks for reduced motion.
- **SECURITY.md:** how to report a problem, what the app protects and what it does not.
- **Tests:** contrast of all color schemes (WCAG AA), the four languages having the same keys
  and placeholders; saving is covered for an unreadable file on disk, leftover temp files and a
  crash in the middle of a write; CI checks every push against KeePassXC in both directions.

## 0.3.7

- **Vaultwarden SSO:** accounts can sign in through single sign-on (Vaultwarden 1.35+). The
  browser opens for the identity provider; the master password still decrypts the vault. Servers
  that only allow SSO switch the dialog to it.
- **Safer saving:** a change made in another program meanwhile is merged instead of
  overwritten; a failed save is retried, kept as `<file>.unsaved.kdbx` and reported when
  closing; a change that fails halfway is rolled back instead of staying half applied.
- **Master key change:** works with a key file and YubiKey; if writing fails, the old key stays.
- **Vaultwarden:** saving no longer drops fields AnotherKeepass does not show (passkeys and
  others); items this device cannot decrypt are no longer deleted from a linked file.
- **Auto-Type:** matches by registrable domain instead of any part of the address, and types
  only if the target window is still in front.
- **Browser approvals:** buttons only respond after a short moment, "remember" is off by default,
  several requests queue instead of replacing each other.
- **Linux:** the browser socket sits in a private folder and is checked for its owner; the
  "remember 2FA" token is not stored without system protection.
- **Look:** focus rings are no longer cut off, theme previews have matching corners, and
  interface text can no longer be selected by accident (text fields still can).

## 0.3.6

- **Microsoft Store:** releases also contain an MSIX package for the Store. Inside it the Store
  installs updates, "Open at login" uses the package's startup task, and the browser
  integration starts the app through its alias.
- **New GitHub name:** links point to github.com/johann-beinsen; installed versions keep finding
  updates through GitHub's redirect.

## 0.3.5

- **Simpler settings:** six sections instead of ten, plain wording, times as one-tap choices
  ("5 min", "Never") instead of seconds to type. Technical options sit under "Advanced" at the
  end of each section; search still finds everything. Connecting the browser sets up the
  installed browsers on its own.
- **Settings look:** times and short lists show their value as a tonal pill that opens a menu;
  switches with sub-options fold out in place. Theme cards, own colors and the YubiKey choice
  follow Material 3 Expressive.

## 0.3.4

- **Faster:** pinning, moving to the recycle bin, restoring, editing and other changes show at
  once. The vault file is saved in the background (a change took ~270 ms before, now ~1 ms);
  locking, closing, quitting and updates wait until it is written. A failed save is reported.
  Creating a vault, changing the master key and importing no longer freeze the window.

## 0.3.3

- **Linux packages:** besides the AppImage, every release now has a `.deb` (Debian, Ubuntu,
  Mint), an `.rpm` (Fedora, openSUSE) and a Flatpak bundle. They install with a double-click and
  add a menu entry. Only the AppImage updates itself; the packages report a new version.

## 0.3.2

- **New program icon:** a dark round seal with a ring and the shield with keyhole, for the
  taskbar, Start menu, installer and website. The logo inside the app stays as it is.
- **Settings:** the "show planned options" switch is gone; options that are not built yet no
  longer show up anywhere.

## 0.3.1

- **Menu footer:** the lock sits next to the settings gear; the gear has the same distance to the
  left and the bottom edge. The line above the footer only shows when the menu list scrolls.

## 0.3.0

- **Settings, look:** theme and color scheme are picked from preview cards (a small app window
  in each scheme) instead of drop-down lists.
- **Follow the system:** new theme option that switches between light and dark with Windows,
  live. A sub-option decides whether dark means the normal dark theme or OLED black.
- **Own colors:** a ninth scheme with your own background, text and accent color for dark and
  light; the app warns when the contrast is too low.
- **Search operators** like KeePassXC: `user:`, `url:`, `notes:`, `tag:`, `title:`, `is:weak`,
  `is:reused`, `is:old`, `is:breached`, `is:expired`, `is:pinned`, `is:totp`, phrases in quotes and
  `-` to exclude. Listed in the shortcuts overview (F1) and the search field's tooltip.
- **YubiKey:** vaults protected with a YubiKey in KeePassXC (HMAC-SHA1 challenge-response, slot 1
  or 2) open and save. Pick the slot next to the key file when unlocking; it is remembered per
  vault. Not tested with real hardware yet.
- **Linux (untested):** Auto-Type reads and focuses the active window on X11 through `xdotool`;
  the browser manifests for Chrome, Chromium, Brave, Vivaldi, Edge and Firefox are written (an
  existing KeePassXC one is kept and restored); vaults lock when the screen locks (D-Bus screen
  saver signal). CI now also builds on Linux.
- **Website:** English version of the homepage (`/en/`) with a language switch; the guide stays German for now.
- **Reset column widths:** button in the settings (double-clicking a column border still works).
- **Tray icon:** a thin shield outline with a keyhole and some space around it, drawn at the
  exact tray size, so it matches the other Windows tray icons.
- **Large vaults:** the entry list only draws the rows in view once it is long (over 300 rows).
  With 5000 entries: list after unlock in 0.1 s instead of 3 s, smooth scrolling, search without
  lag. The arrow keys now scroll the list along with the selection.

## 0.2.3

- **Autostart:** with "start minimized" and the tray icon, the window could open white and
  unresponsive after logging in to Windows. The first time it is shown, it is now built fresh.
- **White window after a crash:** if WebView2 crashes (graphics driver, standby), the page
  reloads or the window is rebuilt instead of staying white. Open vaults are locked first.
- **Updates:** on by default and checked at start and once a day (was weekly and off). The
  update downloads in the background; one click installs it, and with "install automatically"
  it installs on its own while the app sits unused in the tray, then goes back there.
  "Check now" in the settings turns into "Install and restart". New switch for the notice.
- **Columns:** drag the borders between menu, list and entry to resize them (arrow keys work
  too, a double-click restores the default). Dragging the menu narrow folds it into the icon
  rail. The widths are saved.
- **Color schemes:** the accent colors are replaced by eight full color schemes, each with a
  light and a dark variant: Terracotta (default), Nord, Gruvbox, Solarized, Rosé Pine,
  Everforest, Tokyo Night and Dracula.
- **OLED black:** a new theme with pure black surfaces; it works with every color scheme.
- **Search:** also finds user names, websites, notes and custom fields (not passwords).
- **Menu footer:** settings on the left, lock on the right. The light/dark button is gone;
  the theme is in the settings and the command palette.
- **Menu header:** shows the app version and the number of entries, or a waiting update,
  instead of the "KeePass compatible" tagline.

## 0.2.2

- **Tray icon:** white shield by default, to match the Windows taskbar. It fades while every
  vault is locked, and the tooltip says "Locked".
- **Browser:** entries filled in by the browser extension count as used and show up under
  "last used" in the desktop app.
- **Unlock:** a wrong master password marks the field red, shakes it and selects the text, so
  retyping replaces it.
- **Dropdowns:** lists open in the app's colours instead of the grey Windows list.

## 0.2.1

- **Entry list and quick access:** sorted by last use by default (KeePass "last access", set
  when copying or typing). The times are saved on lock, close and quit, not on every copy, and
  never over a file that changed on disk in the meantime.
- **Quick access:** opens on the screen with the mouse, takes the keyboard focus and closes with
  Esc or a click outside it.
- **Auto-Type:** the global shortcut now picks the entry in the quick access window, with the
  matching entries on top. Enter types, Shift+Enter copies the user name, Ctrl+Enter the password.

## 0.2.0

First release with automatic updates.

- **Updates:** install from inside the app. Every update is checked against the project's
  signature before it is installed.
- **Vaultwarden organizations:** items can be edited. Collections appear as folders, new items
  go into their collection. Read-only items are refused with a clear message.
- **Password strength:** now uses zxcvbn. Words, dates, keyboard patterns and the entry's own
  data (title, user name, website) count as weak.
- **Passkeys:** a public suffix (`co.uk`, `github.io`, …) is refused as the site of a passkey.
- **Import:** damaged export files no longer break the import (found by fuzzing).
- **Quick access:** the window only exists while it is open. This fixes the empty white box
  that screen tools like TeamViewer could show.
- **Defender:** autostart and browser registration are written only when they change.
- **Hardening:**
  - Other programs can't read the app's memory.
  - The browser and SSH pipes are protected.
  - The browser protocol is stricter.
  - Account data is protected with DPAPI.
  - Vaultwarden needs https.
- **Code:**
  - GPL-3.0 license.
  - Architecture and contribution guides.
  - CI with lint, format, clippy, tests and `cargo audit`.

## 0.1.0

First version.

- **KeePass vaults:** KDBX 4 vaults with folders, tags, templates, attachments, history and TOTP.
- **Password tools:** generator and password health.
- **Typing and search:** Auto-Type, quick access, command palette and tray.
- **Integrations:**
  - KeePassXC-Browser extension, including passkeys.
  - SSH agent and KeeShare.
  - Windows Hello quick unlock.
- **Vaultwarden:** accounts as vaults, with two-way sync to a `.kdbx`.
- **Import:** from Bitwarden, 1Password, Proton Pass and KeePassXC.
