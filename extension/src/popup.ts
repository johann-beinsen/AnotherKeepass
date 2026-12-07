// Popup: connection state, then the logins for the current page (click fills, buttons copy).
import type { Request } from './background';
import type { Login, State } from './link';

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

const ALL_SITES = { origins: ['http://*/*', 'https://*/*'] };

async function render(unlock = false) {
  // Firefox (and Chrome when the user restricted it) starts without site access: one click
  // grants it for good, and the list in login fields works everywhere from then on
  if (!document.querySelector('.banner') && !(await chrome.permissions.contains(ALL_SITES))) {
    const banner = el('div', { className: 'banner' }, el('p', { className: 'note', textContent: t('allSites') }),
      el('div', { className: 'row' }, button(t('allSitesBtn'), async () => { if (await chrome.permissions.request(ALL_SITES)) banner.remove(); })));
    main.before(banner);
  }
  note(t('checking'));
  const state = await ask<State>({ type: 'state', unlock });
  if (state === 'offline') return note(t('offline'), button(t('retry'), () => render()));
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
  if (!logins) return note(t('denied'), button(t('retry'), () => render()));
  if (!logins.length) return note(t('noLogins'));
  const tabId = tab.id;
  show(el('ul', { className: 'logins' }, ...logins.map(l => row(tabId, l))));
}

function row(tabId: number, l: Login) {
  const copy = (value: string, label: string) => {
    const b = el('button', { className: 'icon-btn', title: label, onclick: async (e: Event) => {
      e.stopPropagation();
      await navigator.clipboard.writeText(value);
      b.classList.add('done');
      setTimeout(() => b.classList.remove('done'), 1200);
    } }, icon(label === t('copyUser') ? 'person' : 'key'));
    b.setAttribute('aria-label', label);
    return b;
  };
  const fill = el('button', { className: 'entry', onclick: async () => {
    if (await ask<boolean>({ type: 'fill', tabId, login: l })) window.close();
    else note(t('noFields'));
  } }, el('b', { textContent: l.name || l.login || '—' }), el('small', { textContent: l.login }));
  fill.title = t('fill');
  return el('li', {}, fill, copy(l.login, t('copyUser')), copy(l.password, t('copyPassword')));
}

/** Settings below the list: passkeys on/off, sites where saving was turned off. */
async function footer() {
  const f = document.querySelector('footer')!;
  const s = await chrome.storage.local.get('passkeys');
  const box = document.createElement('input');
  Object.assign(box, { type: 'checkbox', className: 'switch', checked: s.passkeys !== false });
  box.addEventListener('change', () => chrome.storage.local.set({ passkeys: box.checked }));
  const opt = el('label', { className: 'opt' }, el('span', {}, el('b', { textContent: t('passkeys') }), el('small', { textContent: t('passkeysHint') })), box);
  const never = await ask<string[]>({ type: 'neverSave' });
  const list = never.length ? [el('p', { className: 'label', textContent: t('neverList') }), el('ul', { className: 'never' }, ...never.map(h => {
    const li = el('li', {}, el('span', { textContent: h }), button(t('forget'), async () => { await ask({ type: 'forgetNever', host: h }); footer(); }, 'link'));
    return li;
  }))] : [];
  f.replaceChildren(opt, ...list);
}

document.documentElement.lang = chrome.i18n.getUILanguage();
render();
footer();
