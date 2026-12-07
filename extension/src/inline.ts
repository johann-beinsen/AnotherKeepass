// Content script: a small key button inside login fields, and on focus a list of the logins for
// this page right under the field ("Sign in as …"). Everything the page could see lives in a
// closed shadow root; the list sits in the top layer (popover), so the page cannot cover it, and
// only real clicks or key presses pick a login. Passwords are fetched only for the login picked.
import type { InlineReply } from './background';

(() => {
  if ((window as { __akpInline?: boolean }).__akpInline) return;
  (window as { __akpInline?: boolean }).__akpInline = true;

  const t = (key: string) => chrome.i18n.getMessage(key) || key;
  const send = <T>(msg: object) => chrome.runtime.sendMessage(msg) as Promise<T>;

  const CSS = `
    :host { all: initial; }
    .btn { position: fixed; z-index: 2147483646; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 8px;
      display: grid; place-items: center; cursor: pointer; background: #8f4c21; color: #fff; box-shadow: 0 1px 3px #0004; }
    .btn svg { width: 15px; height: 15px; fill: currentColor; }
    .btn b { position: absolute; right: -5px; top: -6px; min-width: 15px; height: 15px; border-radius: 8px; padding: 0 3px;
      box-sizing: border-box; font: 700 10px/15px system-ui, sans-serif; text-align: center; background: #ffb68b; color: #512400; }
    .menu { position: fixed; inset: auto; margin: 0; padding: 6px; border: 0; border-radius: 16px; width: 300px; max-height: 340px;
      overflow: auto; box-sizing: border-box; background: #221d18; color: #ece0d4; box-shadow: 0 8px 28px #0007;
      font: 14px/1.35 system-ui, "Segoe UI", sans-serif; }
    .head { padding: 8px 10px 6px; font-weight: 700; font-size: 13px; }
    .note { padding: 6px 10px 10px; color: #d3c4b4; }
    .item { display: flex; align-items: center; gap: 12px; width: 100%; padding: 8px 10px; border: 0; border-radius: 12px;
      background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .item:hover, .item:focus-visible, .item.sel { background: #3a332c; outline: none; }
    .av { flex: none; width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center;
      background: #ece0d4; color: #512400; font-weight: 700; font-size: 15px; }
    .txt { min-width: 0; display: grid; }
    .txt b, .txt small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .txt small { color: #d3c4b4; }
    .act { margin: 0 10px 8px; padding: 6px 14px; border: 0; border-radius: 999px; font: inherit; font-weight: 600;
      background: #ffb68b; color: #512400; cursor: pointer; }
    @media (prefers-color-scheme: light) {
      .menu { background: #fff8f3; color: #1f1b16; box-shadow: 0 8px 28px #0003; }
      .note, .txt small { color: #51453a; }
      .item:hover, .item:focus-visible, .item.sel { background: #efe5dc; }
      .av { background: #8f4c21; color: #fff; }
      .act { background: #8f4c21; color: #fff; }
    }`;
  const KEY = 'M12.65 10A5.99 5.99 0 0 0 7 6c-3.31 0-6 2.69-6 6s2.69 6 6 6a5.99 5.99 0 0 0 5.65-4H17v4h4v-4h2v-4H12.65zM7 14c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z';

  const host = document.createElement('akp-inline');
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = CSS;
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.popover = 'manual';
  root.append(style, menu);

  type Field = { input: HTMLInputElement; btn: HTMLButtonElement };
  const fields = new Map<HTMLInputElement, Field>();
  let open: HTMLInputElement | null = null;
  let reply: InlineReply | null = null; // logins of this page, fetched once
  let sel = -1;
  let filling = false; // our own focus() calls while filling must not open the list again

  // ---- which inputs are login fields
  const TEXT = ['text', 'email', 'tel', ''];
  const USERNAME = /user|login|mail|account|ident|e-?mail|benutzer|anmeld|konto/i;
  const shown = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    if (r.width < 60 || r.height < 18) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
  };
  const usable = (i: HTMLInputElement) => !i.disabled && !i.readOnly && shown(i);
  function loginFields(): HTMLInputElement[] {
    const all = Array.from(document.querySelectorAll<HTMLInputElement>('input')).filter(usable);
    const out = new Set<HTMLInputElement>();
    all.forEach((i, n) => {
      if (i.type === 'password') {
        if (/new-password/.test(i.autocomplete)) return; // sign-up / change forms: generator's job
        out.add(i);
        const before = all.slice(0, n).filter(x => TEXT.includes(x.type)).pop();
        if (before) out.add(before);
      } else if (TEXT.includes(i.type)) {
        const ac = i.autocomplete;
        if (/username|email/.test(ac) || (!/off|one-time-code|search/.test(ac) && i.type !== 'tel' && USERNAME.test(`${i.name} ${i.id} ${i.placeholder} ${i.getAttribute('aria-label') ?? ''}`)
          && !/search|suche|query/i.test(`${i.name} ${i.id} ${i.type}`))) out.add(i);
      }
    });
    return [...out];
  }

  // ---- the key button in each field
  function scan() {
    const now = loginFields();
    for (const [input, f] of fields) if (!now.includes(input) || !input.isConnected) { f.btn.remove(); fields.delete(input); }
    for (const input of now) {
      if (fields.has(input)) continue;
      const btn = document.createElement('button');
      btn.className = 'btn';
      btn.tabIndex = -1;
      btn.title = 'AnotherKeepass';
      btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${KEY}"/></svg>`;
      btn.addEventListener('mousedown', e => e.preventDefault()); // keep the focus in the field
      btn.addEventListener('click', e => { if (e.isTrusted) { input.focus(); if (open === input) close(); else show(input); } });
      input.addEventListener('focus', () => { if (!filling) show(input); });
      input.addEventListener('keydown', onKey);
      root.append(btn);
      fields.set(input, { input, btn });
    }
    if (fields.size && !host.isConnected) document.documentElement.append(host);
    badge();
    place();
  }
  function badge() {
    const n = reply?.logins?.length ?? 0;
    for (const { btn } of fields.values()) {
      btn.querySelector('b')?.remove();
      if (n) btn.append(Object.assign(document.createElement('b'), { textContent: String(n) }));
    }
  }
  function place() {
    for (const { input, btn } of fields.values()) {
      const r = input.getBoundingClientRect();
      const visible = r.bottom > 0 && r.top < innerHeight && r.width > 0;
      btn.style.display = visible ? '' : 'none';
      btn.style.left = `${r.right - 30}px`;
      btn.style.top = `${r.top + (r.height - 24) / 2}px`;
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
  async function show(input: HTMLInputElement) {
    open = input;
    sel = -1;
    if (!menu.matches(':popover-open')) menu.showPopover();
    place();
    if (!reply?.logins) {
      menu.replaceChildren(head(), note(t('checking')));
      reply = await send<InlineReply>({ type: 'inline' });
      badge();
    }
    if (open === input) render();
  }
  function close() {
    open = null;
    if (menu.matches(':popover-open')) menu.hidePopover();
  }
  const head = () => Object.assign(document.createElement('div'), { className: 'head', textContent: t('signInAs') });
  const note = (text: string) => Object.assign(document.createElement('div'), { className: 'note', textContent: text });
  function action(label: string, run: () => void) {
    const b = Object.assign(document.createElement('button'), { className: 'act', textContent: label });
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', e => { if (e.isTrusted) run(); });
    return b;
  }
  function render() {
    const r = reply;
    const retry = (msg: object) => async () => {
      menu.replaceChildren(head(), note(t('confirmInApp')));
      await send(msg);
      reply = null;
      if (open) show(open);
    };
    if (!r || r.state === 'offline') return menu.replaceChildren(head(), note(t('offline')), action(t('retry'), retry({ type: 'state' })));
    if (r.state === 'locked') return menu.replaceChildren(head(), note(t('locked')), action(t('unlock'), retry({ type: 'state', unlock: true })));
    if (r.state === 'unpaired') return menu.replaceChildren(head(), note(t('unpaired')), action(t('pair'), retry({ type: 'pair' })));
    if (!r.logins) return menu.replaceChildren(head(), note(t('denied')), action(t('retry'), () => { reply = null; if (open) show(open); }));
    if (!r.logins.length) return close();
    menu.replaceChildren(head(), ...r.logins.map((l, n) => {
      const b = document.createElement('button');
      b.className = 'item' + (n === sel ? ' sel' : '');
      b.tabIndex = -1;
      const av = Object.assign(document.createElement('span'), { className: 'av', textContent: (l.name || l.login || '?').trim().charAt(0).toUpperCase() });
      const txt = document.createElement('span');
      txt.className = 'txt';
      txt.append(Object.assign(document.createElement('b'), { textContent: l.name || l.login || '—' }),
        Object.assign(document.createElement('small'), { textContent: l.login }));
      b.append(av, txt);
      b.addEventListener('mousedown', e => e.preventDefault());
      b.addEventListener('click', e => { if (e.isTrusted) pick(l.uuid); });
      return b;
    }));
  }
  function onKey(e: KeyboardEvent) {
    if (!e.isTrusted || !open || !reply?.logins?.length) return;
    const n = reply.logins.length;
    if (e.key === 'ArrowDown') sel = (sel + 1) % n;
    else if (e.key === 'ArrowUp') sel = (sel - 1 + n) % n;
    else if (e.key === 'Enter' && sel >= 0) { pick(reply.logins[sel].uuid); }
    else if (e.key === 'Escape') { close(); return; }
    else return;
    e.preventDefault();
    e.stopPropagation();
    render();
  }

  // ---- filling
  async function pick(uuid: string) {
    const from = open;
    close();
    const l = await send<{ login: string; password: string } | null>({ type: 'inlineFill', uuid });
    if (!l || !from) return;
    const all = Array.from(document.querySelectorAll<HTMLInputElement>('input')).filter(usable);
    let user: HTMLInputElement | undefined;
    let pass: HTMLInputElement | undefined;
    if (from.type === 'password') {
      pass = from;
      user = all.slice(0, all.indexOf(from)).filter(x => TEXT.includes(x.type)).pop();
    } else {
      user = from;
      const scope = from.form ? Array.from(from.form.elements) : all;
      pass = all.slice(all.indexOf(from) + 1).find(x => x.type === 'password' && scope.includes(x));
    }
    filling = true;
    try {
      if (user && l.login) set(user, l.login);
      if (pass) set(pass, l.password);
      (pass ?? user)?.focus();
    } finally {
      filling = false;
    }
  }
  function set(el: HTMLInputElement, value: string) {
    // the native setter, so controlled inputs (React and co.) see the change
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    el.focus();
    if (setter) setter.call(el, value); else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // ---- keep up with the page
  document.addEventListener('mousedown', e => {
    if (open && e.target !== open && e.composedPath()[0] !== host && !e.composedPath().includes(host)) close();
  }, true);
  document.addEventListener('focusin', e => { if (open && e.target !== open && e.target !== host) close(); }, true);
  let frame = 0;
  const later = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; place(); }); };
  addEventListener('scroll', later, true);
  addEventListener('resize', later);
  let timer: ReturnType<typeof setTimeout> | undefined;
  // at most every 300 ms, also on pages that never stop changing
  new MutationObserver(() => { timer ??= setTimeout(() => { timer = undefined; scan(); }, 300); })
    .observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['type', 'style', 'class', 'hidden'] });
  // locked or unlocked in the app: fetch again
  chrome.runtime.onMessage.addListener((msg: { type?: string }) => {
    if (msg?.type !== 'locked' && msg?.type !== 'unlocked') return;
    reply = null;
    badge();
    if (open) show(open);
  });
  scan();
})();
