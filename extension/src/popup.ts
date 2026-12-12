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
document.querySelector('header')!.append(lockBtn);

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
  if (!logins.length) return note(t('noLogins'));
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

/** Settings below the list: this site and passkeys on/off, sites where saving was turned off.
 *  Everything else is set in the app (Settings > Browser and filling). */
async function footer() {
  const f = document.querySelector('footer')!;
  const s = await chrome.storage.local.get('passkeys');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const site = tab?.url?.startsWith('http') ? new URL(tab.url).host : '';
  const off = site ? await ask<string[]>({ type: 'offSites' }) : [];
  const opts = [
    ...(site ? [toggle(t('siteOn'), site, !off.includes(site), on => ask({ type: 'setSite', host: site, off: !on }))] : []),
    toggle(t('passkeys'), t('passkeysHint'), s.passkeys !== false, on => chrome.storage.local.set({ passkeys: on })),
  ];
  const never = await ask<string[]>({ type: 'neverSave' });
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
