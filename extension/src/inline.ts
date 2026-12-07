// Content script: a small button inside recognised fields (fields.ts) and, on focus, a list
// right under the field: logins ("Sign in as …"), a generated password in sign-up forms,
// two-factor codes, cards, addresses. After a login form is sent, the top frame shows a bar
// "Save login?" / "Update password?".
// Everything the page could see lives in a closed shadow root in the top layer (popover), so
// the page can neither read nor cover it, and only real clicks or key presses act. Secrets are
// fetched only for the item picked.
import type { Item, ListKind, ListReply, PendingSave } from './background';
import { type Control, type Group, type Hit, classify } from './fields';
import { type CardData, type IdentityData, fillCard, fillIdentity, fillLogin, fillNew, fillOtp } from './autofill';

(() => {
  if ((window as { __akpInline?: boolean }).__akpInline) return;
  (window as { __akpInline?: boolean }).__akpInline = true;

  const t = (key: string) => chrome.i18n.getMessage(key) || key;
  const send = <T>(msg: object) => chrome.runtime.sendMessage(msg) as Promise<T>;
  /** tells this frame's own card fill apart from the copies other frames receive */
  const token = Math.random().toString(36).slice(2);
  const top = window === window.top;

  const CSS = `
    :host { all: initial; }
    .btn { position: fixed; z-index: 2147483646; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 8px;
      display: grid; place-items: center; cursor: pointer; background: #8f4c21; color: #fff; box-shadow: 0 1px 3px #0004; }
    .btn svg { width: 15px; height: 15px; fill: currentColor; }
    .btn b { position: absolute; right: -5px; top: -6px; min-width: 15px; height: 15px; border-radius: 8px; padding: 0 3px;
      box-sizing: border-box; font: 700 10px/15px system-ui, sans-serif; text-align: center; background: #ffb68b; color: #512400; }
    .menu, .bar { position: fixed; inset: auto; margin: 0; padding: 6px; border: 0; border-radius: 16px; box-sizing: border-box;
      background: #221d18; color: #ece0d4; box-shadow: 0 8px 28px #0007; font: 14px/1.35 system-ui, "Segoe UI", sans-serif; }
    .menu { width: 300px; max-height: 340px; overflow: auto; }
    .bar { top: 12px; right: 12px; width: 340px; padding: 12px; }
    .head { padding: 8px 10px 6px; font-weight: 700; font-size: 13px; }
    .bar .head { padding: 0 0 2px; font-size: 14px; }
    .note { padding: 6px 10px 10px; color: #d3c4b4; }
    .bar .note { padding: 0 0 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .item { display: flex; align-items: center; gap: 12px; width: 100%; padding: 8px 10px; border: 0; border-radius: 12px;
      background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .item:hover, .item:focus-visible, .item.sel { background: #3a332c; outline: none; }
    .av { flex: none; width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center;
      background: #ece0d4; color: #512400; font-weight: 700; font-size: 15px; }
    .av svg { width: 18px; height: 18px; fill: currentColor; }
    .txt { min-width: 0; display: grid; }
    .txt b, .txt small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .txt small { color: #d3c4b4; }
    .txt small.mono { font-family: ui-monospace, Consolas, monospace; }
    .row { display: flex; justify-content: flex-end; gap: 6px; flex-wrap: wrap; }
    .act { margin: 0 10px 8px; padding: 6px 14px; border: 0; border-radius: 999px; font: inherit; font-weight: 600;
      background: #ffb68b; color: #512400; cursor: pointer; }
    .bar .act { margin: 0; }
    .act.text { background: none; color: #ffb68b; }
    @media (prefers-color-scheme: light) {
      .menu, .bar { background: #fff8f3; color: #1f1b16; box-shadow: 0 8px 28px #0003; }
      .note, .txt small { color: #51453a; }
      .item:hover, .item:focus-visible, .item.sel { background: #efe5dc; }
      .av { background: #8f4c21; color: #fff; }
      .act { background: #8f4c21; color: #fff; }
      .act.text { background: none; color: #8f4c21; }
    }`;
  // Material icons (24px grid)
  const ICON: Record<string, string> = {
    key: 'M12.65 10A5.99 5.99 0 0 0 7 6c-3.31 0-6 2.69-6 6s2.69 6 6 6a5.99 5.99 0 0 0 5.65-4H17v4h4v-4h2v-4H12.65zM7 14c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z',
    card: 'M20 4H4c-1.11 0-1.99.89-1.99 2L2 18c0 1.11.89 2 2 2h16c1.11 0 2-.89 2-2V6c0-1.11-.89-2-2-2zm0 14H4v-6h16v6zm0-10H4V6h16v2z',
    person: 'M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z',
    timer: 'M15 1H9v2h6V1zm-4 13h2V8h-2v6zm8.03-6.61 1.42-1.42c-.43-.51-.9-.99-1.41-1.41l-1.42 1.42A8.962 8.962 0 0 0 12 4c-4.97 0-9 4.03-9 9s4.02 9 9 9 9-4.03 9-9c0-2.12-.74-4.07-1.97-5.61zM12 20c-3.87 0-7-3.13-7-7s3.13-7 7-7 7 3.13 7 7-3.13 7-7 7z',
    dice: 'M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zM7.5 18c-.83 0-1.5-.67-1.5-1.5S6.67 15 7.5 15s1.5.67 1.5 1.5S8.33 18 7.5 18zm0-9C6.67 9 6 8.33 6 7.5S6.67 6 7.5 6 9 6.67 9 7.5 8.33 9 7.5 9zm4.5 4.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm4.5 4.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm0-9c-.83 0-1.5-.67-1.5-1.5S15.67 6 16.5 6s1.5.67 1.5 1.5S17.33 9 16.5 9z',
  };
  const svg = (name: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[name]}"/></svg>`;
  const KIND: Record<Group, ListKind> = { login: 'login', new: 'new', otp: 'otp', card: 'card', identity: 'identity' };
  const HEAD: Record<ListKind, string> = { login: 'signInAs', new: 'strongPassword', otp: 'otpHead', card: 'payWith', identity: 'fillAddress' };
  const BTN_ICON: Record<ListKind, string> = { login: 'key', new: 'dice', otp: 'timer', card: 'card', identity: 'person' };

  const host = document.createElement('akp-inline');
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = CSS;
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.popover = 'manual';
  const bar = document.createElement('div');
  bar.className = 'bar';
  bar.popover = 'manual';
  root.append(style, menu, bar);
  const attach = () => { if (!host.isConnected) document.documentElement.append(host); };

  let hits = new Map<Control, Hit>();
  const buttons = new Map<Control, HTMLButtonElement>();
  const lists = new Map<ListKind, ListReply>(); // fetched once per page (until lock/unlock or pick)
  let open: Control | null = null;
  let sel = -1;
  let filling = false; // our own focus() calls while filling must not open the list again
  const listed = new WeakSet<Control>(); // fields that already have our listeners
  const kindOf = (el: Control): ListKind | null => {
    const h = hits.get(el);
    return h && !(h.group === 'new' && h.role === 'username') ? KIND[h.group] : null;
  };

  // ---- the button in each field
  function scan() {
    hits = classify();
    for (const [el, b] of buttons) if (!kindOf(el) || !el.isConnected) { b.remove(); buttons.delete(el); }
    for (const el of hits.keys()) {
      const kind = kindOf(el);
      if (!kind) continue;
      if (!listed.has(el)) {
        listed.add(el);
        el.addEventListener('focus', () => { if (!filling && kindOf(el)) show(el); });
        el.addEventListener('keydown', e => onKey(e as KeyboardEvent));
      }
      // a button only where it fits (not in code cells, split card numbers or selects)
      if (buttons.has(el) || el instanceof HTMLSelectElement || el.getBoundingClientRect().width < 100) continue;
      const b = document.createElement('button');
      b.className = 'btn';
      b.tabIndex = -1;
      b.title = 'AnotherKeepass';
      b.innerHTML = svg(BTN_ICON[kind]);
      b.addEventListener('mousedown', e => e.preventDefault()); // keep the focus in the field
      b.addEventListener('click', e => { if (e.isTrusted) { el.focus(); if (open === el) close(); else show(el); } });
      root.append(b);
      buttons.set(el, b);
    }
    if (buttons.size || hits.size) attach();
    badge();
    place();
  }
  function badge() {
    const n = lists.get('login')?.items?.length ?? 0;
    for (const [el, b] of buttons) {
      b.querySelector('b')?.remove();
      if (n && kindOf(el) === 'login') b.append(Object.assign(document.createElement('b'), { textContent: String(n) }));
    }
  }
  function place() {
    for (const [el, b] of buttons) {
      const r = el.getBoundingClientRect();
      b.style.display = r.bottom > 0 && r.top < innerHeight && r.width > 0 ? '' : 'none';
      b.style.left = `${r.right - 30}px`;
      b.style.top = `${r.top + (r.height - 24) / 2}px`;
    }
    if (open) {
      const r = open.getBoundingClientRect();
      const left = Math.min(Math.max(8, r.right - 300), innerWidth - 308);
      const below = r.bottom + 6 + 200 < innerHeight || r.top < 220;
      menu.style.left = `${left}px`;
      menu.style.top = below ? `${r.bottom + 6}px` : '';
      menu.style.bottom = below ? '' : `${innerHeight - r.top + 6}px`;
    }
  }

  // ---- the list under the field
  async function show(el: Control) {
    const kind = kindOf(el);
    if (!kind) return;
    attach();
    open = el;
    sel = -1;
    if (!menu.matches(':popover-open')) menu.showPopover();
    place();
    if (!lists.get(kind)?.items) {
      menu.replaceChildren(head(kind), note(t('checking')));
      lists.set(kind, await send<ListReply>({ type: 'list', kind }));
      badge();
    }
    if (open === el) render();
  }
  function close() {
    open = null;
    if (menu.matches(':popover-open')) menu.hidePopover();
  }
  const head = (kind: ListKind) => Object.assign(document.createElement('div'), { className: 'head', textContent: t(HEAD[kind]) });
  const note = (text: string) => Object.assign(document.createElement('div'), { className: 'note', textContent: text });
  function action(label: string, run: () => void, cls = 'act') {
    const b = Object.assign(document.createElement('button'), { className: cls, textContent: label });
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', e => { if (e.isTrusted) run(); });
    return b;
  }
  const current = () => (open && kindOf(open)) || null;
  function render() {
    const kind = current();
    if (!kind) return;
    const r = lists.get(kind);
    const again = () => { lists.clear(); if (open) show(open); };
    const retry = (msg: object) => async () => {
      menu.replaceChildren(head(kind), note(t('confirmInApp')));
      await send(msg);
      again();
    };
    if (!r || r.state === 'offline') return menu.replaceChildren(head(kind), note(t('offline')), action(t('retry'), retry({ type: 'state' })));
    if (r.state === 'locked') return menu.replaceChildren(head(kind), note(t('locked')), action(t('unlock'), retry({ type: 'state', unlock: true })));
    if (r.state === 'unpaired') return menu.replaceChildren(head(kind), note(t('unpaired')), action(t('pair'), retry({ type: 'pair' })));
    if (!r.items) return menu.replaceChildren(head(kind), note(t('denied')), action(t('retry'), again));
    if (!r.items.length) return close();
    menu.replaceChildren(head(kind), ...r.items.map((it, n) => row(kind, it, n)));
  }
  function row(kind: ListKind, it: Item, n: number) {
    const b = document.createElement('button');
    b.className = 'item' + (n === sel ? ' sel' : '');
    b.tabIndex = -1;
    const av = document.createElement('span');
    av.className = 'av';
    if (kind === 'login' || kind === 'otp') av.textContent = (it.title || '?').trim().charAt(0).toUpperCase();
    else av.innerHTML = svg(BTN_ICON[kind]);
    const txt = document.createElement('span');
    txt.className = 'txt';
    txt.append(Object.assign(document.createElement('b'), { textContent: it.title }),
      Object.assign(document.createElement('small'), { textContent: it.sub, className: kind === 'new' ? 'mono' : '' }));
    b.append(av, txt);
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', e => { if (e.isTrusted) pick(kind, it.uuid); });
    return b;
  }
  function onKey(e: KeyboardEvent) {
    const kind = current();
    const items = kind ? lists.get(kind)?.items : null;
    if (!e.isTrusted || !open || !kind) return;
    if (e.key === 'Escape' && menu.matches(':popover-open')) { close(); e.preventDefault(); return; }
    if (!items?.length) return;
    const n = items.length;
    if (e.key === 'ArrowDown') sel = (sel + 1) % n;
    else if (e.key === 'ArrowUp') sel = (sel - 1 + n) % n;
    else if (e.key === 'Enter' && sel >= 0) pick(kind, items[sel].uuid);
    else return;
    e.preventDefault();
    e.stopPropagation();
    render();
  }

  // ---- filling
  async function pick(kind: ListKind, uuid: string) {
    const from = open;
    close();
    if (!from) return;
    const data = await send<Record<string, string> | null>({ type: 'pick', kind, uuid, token });
    if (!data) return;
    filling = true;
    try {
      if (kind === 'login') fillLogin(from, hits, data as { login: string; password: string });
      else if (kind === 'new') { fillNew(from, hits, data.password); lists.delete('new'); } // next time a fresh one
      else if (kind === 'otp' && data.code) fillOtp(from, hits, data.code);
      else if (kind === 'card') fillCard(from, hits, data as CardData);
      else if (kind === 'identity') fillIdentity(from, hits, data as IdentityData);
    } finally {
      filling = false;
    }
  }

  // ---- seeing a login being sent (for "Save login?")
  let lastSent = '';
  function capture(form: HTMLFormElement | null) {
    hits = classify();
    const group = [...hits].filter(([el]) => el.form === form);
    const value = (g: Group, role: string) => group.find(([el, h]) => h.group === g && h.role === role && el.value)?.[0].value ?? '';
    const password = value('new', 'password') || value('login', 'password');
    const username = value('login', 'username') || value('new', 'username');
    if (!password && !username) return;
    const sig = `${location.href}\n${username}\n${password}`;
    if (sig === lastSent) return;
    lastSent = sig;
    send({ type: 'capture', username, password }).catch(() => {});
  }
  const SUBMIT = /log.?in|sign.?(in|up)|anmeld|einlogg|weiter|next|continue|submit|save|speicher|regist|connexion|connecter|suivant|entrar|iniciar|crear|create|best(ä|ae)tig|confirm|change|(ä|ae)nder|ok\b/i;
  document.addEventListener('submit', e => { if (e.isTrusted) capture(e.target as HTMLFormElement); }, true);
  document.addEventListener('click', e => {
    if (!e.isTrusted) return;
    const b = (e.target as Element | null)?.closest?.('button, input[type=submit], input[type=button], [role=button]');
    if (!b) return;
    const text = `${b.textContent ?? ''} ${(b as HTMLInputElement).value ?? ''} ${b.getAttribute('aria-label') ?? ''} ${b.id}`;
    if ((b as HTMLButtonElement).type !== 'submit' && !SUBMIT.test(text)) return;
    capture((b as HTMLButtonElement).form ?? b.closest('form'));
  }, true);
  document.addEventListener('keydown', e => {
    const el = e.target as Control;
    if (e.isTrusted && e.key === 'Enter' && hits.get(el) && ['login', 'new'].includes(hits.get(el)!.group)) capture(el.form);
  }, true);

  // ---- "Save login?" bar (top frame only)
  async function offerSave() {
    if (!top) return;
    const p = await send<PendingSave | null>({ type: 'pending' }).catch(() => null);
    if (!p) return;
    attach();
    const answer = (a: 'save' | 'later' | 'never') => async () => {
      if (a !== 'save') { send({ type: 'saveAnswer', answer: a }); bar.hidePopover(); return; }
      bar.replaceChildren(Object.assign(document.createElement('div'), { className: 'head', textContent: t('confirmInApp') }));
      const ok = await send<boolean>({ type: 'saveAnswer', answer: 'save' });
      bar.replaceChildren(Object.assign(document.createElement('div'), { className: 'head', textContent: t(ok ? 'saved' : 'saveFailed') }));
      setTimeout(() => { if (bar.matches(':popover-open')) bar.hidePopover(); }, 2500);
    };
    bar.replaceChildren(
      Object.assign(document.createElement('div'), { className: 'head', textContent: t(p.update ? 'updateLogin' : 'saveLogin') }),
      Object.assign(document.createElement('div'), { className: 'note', textContent: [p.host, p.username].filter(Boolean).join(' · ') }),
      Object.assign(document.createElement('div'), { className: 'row' }),
    );
    bar.lastElementChild!.append(
      action(t('neverHere'), answer('never'), 'act text'),
      action(t('notNow'), answer('later'), 'act text'),
      action(t(p.update ? 'update' : 'save'), answer('save')),
    );
    if (!bar.matches(':popover-open')) bar.showPopover();
  }

  // ---- keep up with the page
  document.addEventListener('mousedown', e => {
    if (open && e.target !== open && !e.composedPath().includes(host)) close();
  }, true);
  document.addEventListener('focusin', e => { if (open && e.target !== open && e.target !== host) close(); }, true);
  let frame = 0;
  const later = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; place(); }); };
  addEventListener('scroll', later, true);
  addEventListener('resize', later);
  let timer: ReturnType<typeof setTimeout> | undefined;
  // at most every 300 ms, also on pages that never stop changing
  new MutationObserver(() => { timer ??= setTimeout(() => { timer = undefined; scan(); }, 300); })
    .observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['type', 'style', 'class', 'hidden', 'autocomplete'] });
  chrome.runtime.onMessage.addListener((msg: { type?: string; origin?: string; card?: CardData; token?: string }) => {
    if (msg?.type === 'locked' || msg?.type === 'unlocked') {
      lists.clear();
      badge();
      if (open) show(open);
    } else if (msg?.type === 'savePending') {
      offerSave();
    } else if (msg?.type === 'fillCard' && msg.card && msg.token !== token && msg.origin === location.origin) {
      // split payment fields in other frames of the same provider
      hits = classify();
      filling = true;
      try { fillCard(null, hits, msg.card); } finally { filling = false; }
    }
  });
  scan();
  offerSave();
})();
