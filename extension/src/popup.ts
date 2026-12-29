// Popup: connection state, then the logins for the current page (click fills, buttons copy).
import type { PopupNote, Request } from './background';
import type { Login, State } from './link';
import { loadOptions } from './options';

const t = (key: string) => chrome.i18n.getMessage(key) || key;
const ask = <T>(msg: Request) => chrome.runtime.sendMessage(msg) as Promise<T>;
const main = document.querySelector('main')!;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
// Material Icons paths (24px grid), inline: an extension page loads no remote fonts
const PATHS: Record<string, string> = {
  person: 'M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z',
  key: 'M12.65 10A5.99 5.99 0 0 0 7 6c-3.31 0-6 2.69-6 6s2.69 6 6 6a5.99 5.99 0 0 0 5.65-4H17v4h4v-4h2v-4H12.65zM7 14c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z',
  timer: 'M15 1H9v2h6V1zm-4 13h2V8h-2v6zm8.03-6.61 1.42-1.42c-.43-.51-.9-.99-1.41-1.41l-1.42 1.42A8.962 8.962 0 0 0 12 4c-4.97 0-9 4.03-9 9s4.02 9 9 9 9-4.03 9-9c0-2.12-.74-4.07-1.97-5.61zM12 20c-3.87 0-7-3.13-7-7s3.13-7 7-7 7 3.13 7 7-3.13 7-7 7z',
  gear: 'M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.488.488 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z',
  lock: 'M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z',
};
const icon = (name: string) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return svg;
};
function show(...nodes: Node[]) { main.replaceChildren(...nodes); }
function note(text: string, ...actions: HTMLButtonElement[]) {
  show(el('p', { className: 'note', textContent: text }), ...(actions.length ? [el('div', { className: 'row' }, ...actions)] : []));
}
const button = (label: string, onclick: () => void, cls = 'btn') => el('button', { className: cls, textContent: label, onclick });
function iconButton(name: string, label: string, onclick: (b: HTMLButtonElement) => void) {
  const b = el('button', { className: 'icon-btn', title: label, onclick: (e: Event) => { e.stopPropagation(); onclick(b); } }, icon(name));
  b.setAttribute('aria-label', label);
  return b;
}

const ALL_SITES = { origins: ['http://*/*', 'https://*/*'] };

// lock button in the header, shown while the vault is open and this browser connected
const lockBtn = iconButton('lock', t('lock'), async () => { await ask({ type: 'lock' }); render(); });
lockBtn.hidden = true;
// the switches below the list stay folded away behind the gear until asked for
const foot = document.querySelector('footer')!;
foot.hidden = true;
const gearBtn = iconButton('gear', t('popupSettings'), b => {
  foot.hidden = !foot.hidden;
  b.setAttribute('aria-expanded', String(!foot.hidden));
  b.classList.toggle('on', !foot.hidden);
});
gearBtn.setAttribute('aria-expanded', 'false');
gearBtn.setAttribute('aria-controls', 'settings');
foot.id = 'settings';
document.querySelector('header')!.append(lockBtn, gearBtn);

let rendering = 0;
async function render(unlock = false) {
  const me = ++rendering;
  // Firefox (and Chrome when the user restricted it) starts without site access: one click
  // grants it for good, and the list in login fields works everywhere from then on
  if (!document.querySelector('.banner') && !(await chrome.permissions.contains(ALL_SITES))) {
    const banner = el('div', { className: 'banner' }, el('p', { className: 'note', textContent: t('allSites') }),
      el('div', { className: 'row' }, button(t('allSitesBtn'), async () => { if (await chrome.permissions.request(ALL_SITES)) banner.remove(); })));
    main.before(banner);
  }
  note(t('checking'));
  const state = await ask<State>({ type: 'state', unlock });
  if (me !== rendering) return;
  lockBtn.hidden = state !== 'ready';
  if (state === 'offline') return note(t('offline'), button(t('retry'), () => render()));
  // after "Unlock" the app's note brings the list (onMessage below)
  if (state === 'locked') return note(unlock ? t('unlockInApp') : t('locked'), button(t('unlock'), () => render(true)));
  if (state === 'unpaired') {
    return note(t('unpaired'), button(t('pair'), async () => {
      note(t('confirmInApp'));
      if (await ask<boolean>({ type: 'pair' })) render(); else note(t('pairDenied'), button(t('retry'), () => render()));
    }));
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url?.startsWith('http')) return note(t('noPage'));
  note(t('confirmInApp'));
  const logins = await ask<Login[] | null>({ type: 'logins', url: tab.url });
  if (me !== rendering) return;
  if (!logins) return note(t('denied'), button(t('retry'), () => render()));
  if (!logins.length) return note(t('noLogins'), button(t('searchInApp'), async () => {
    if (await ask<boolean>({ type: 'search' })) window.close(); else note(t('searchTooOld'));
  }));
  const tabId = tab.id;
  show(el('ul', { className: 'logins' }, ...logins.map((l, i) => {
    const li = row(tabId, l);
    li.style.setProperty('--i', String(Math.min(i, 8)));
    return li;
  })));
}

/** Copies through the app when it can (kept out of the Windows clipboard history, passwords
 *  cleared after the app's timeout); otherwise with the browser's clipboard. */
async function copy(text: string, secret: boolean, b: HTMLButtonElement) {
  if (!text) return;
  const viaApp = await ask<boolean>({ type: 'copy', text, secret }).catch(() => false);
  if (viaApp !== true) await navigator.clipboard.writeText(text);
  b.classList.add('done');
  setTimeout(() => b.classList.remove('done'), 1200);
}

function row(tabId: number, l: Login) {
  const fill = el('button', { className: 'entry', onclick: async () => {
    if (await ask<boolean>({ type: 'fill', tabId, login: l })) window.close();
    else note(t('noFields'));
  } }, el('b', { textContent: l.name || l.login || '—' }), el('small', { textContent: l.login }));
  fill.title = t('fill');
  const buttons = [
    iconButton('person', t('copyUser'), b => copy(l.login, false, b)),
    iconButton('key', t('copyPassword'), b => copy(l.password, true, b)),
  ];
  // the code changes every 30 seconds: fetch it when the button is pressed
  if (l.totp) buttons.push(iconButton('timer', t('copyCode'), async b => copy((await ask<string | null>({ type: 'totp', uuid: l.uuid })) ?? '', true, b)));
  return el('li', {}, fill, ...buttons);
}

function toggle(label: string, hint: string, checked: boolean, change: (on: boolean) => void) {
  const box = document.createElement('input');
  Object.assign(box, { type: 'checkbox', className: 'switch', checked });
  box.addEventListener('change', () => change(box.checked));
  return el('label', { className: 'opt' }, el('span', {}, el('b', { textContent: label }), el('small', { textContent: hint })), box);
}

// ---- the browser's own password manager and autofill: its suggestions open under the same field
// as our list and cover it. Switched off only on request, with the optional permission "privacy";
// switching back hands the settings back to the browser (and the user's own choice there).
const PRIVACY = { permissions: ['privacy'] };
const browserFill = () => {
  const s = chrome.privacy?.services;
  return [s?.passwordSavingEnabled, s?.autofillAddressEnabled, s?.autofillCreditCardEnabled].filter(x => !!x);
};
async function browserFillOff(): Promise<boolean> {
  if (!(await chrome.permissions.contains(PRIVACY).catch(() => false))) return false;
  const [first] = browserFill();
  const r = await first?.get({}).catch(() => null);
  return !!r && r.value === false && r.levelOfControl === 'controlled_by_this_extension';
}
async function setBrowserFill(off: boolean): Promise<boolean> {
  if (off && !(await chrome.permissions.request(PRIVACY).catch(() => false))) return false;
  for (const s of browserFill()) await (off ? s.set({ value: false }) : s.clear({})).catch(() => {});
  return off ? browserFillOff() : true;
}

/** Settings behind the gear: this site and passkeys on/off, sites where saving was turned off.
 *  Everything else is set in the app (Settings > Browser and filling). */
async function footer() {
  const f = document.querySelector('footer')!;
  const s = await chrome.storage.local.get('passkeys');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const site = tab?.url?.startsWith('http') ? new URL(tab.url).host : '';
  const off = (site ? await ask<string[] | null>({ type: 'offSites' }) : null) ?? [];
  const opts = [
    ...(site ? [toggle(t('siteOn'), site, !off.includes(site), on => ask({ type: 'setSite', host: site, off: !on }))] : []),
    toggle(t('passkeys'), t('passkeysHint'), s.passkeys !== false, on => chrome.storage.local.set({ passkeys: on })),
    toggle(t('browserFillOff'), t('browserFillOffHint'), await browserFillOff(), async on => {
      // refused permission or a setting the browser's policy locks: show how it really is
      if ((await setBrowserFill(on)) !== on || on !== (await browserFillOff())) footer();
    }),
  ];
  const never = (await ask<string[] | null>({ type: 'neverSave' })) ?? [];
  const list = never.length ? [el('p', { className: 'label', textContent: t('neverList') }), el('ul', { className: 'never' }, ...never.map(h => {
    const li = el('li', {}, el('span', { textContent: h }), button(t('forget'), async () => { await ask({ type: 'forgetNever', host: h }); footer(); }, 'link'));
    return li;
  }))] : [];
  f.replaceChildren(...opts, ...list);
}

// the vault was unlocked or locked in the app, or the app quit: show the new state
chrome.runtime.onMessage.addListener((msg: PopupNote) => {
  if (msg?.type === 'vault') render();
});

document.documentElement.lang = chrome.i18n.getUILanguage();
loadOptions().then(o => document.documentElement.toggleAttribute('data-still', !o.animations));
render();
footer();
