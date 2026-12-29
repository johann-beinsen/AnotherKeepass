// Content script: a small button in the first recognised field of a form (fields.ts) and, on
// focus of any of them, a list right under the field: logins ("Sign in as …"), a generated password in sign-up forms,
// two-factor codes, cards, addresses. After a login form is sent, the top frame shows a bar
// "Save login?" / "Update password?".
// Everything the page could see lives in a closed shadow root in the top layer (popover), so
// the page can neither read nor cover it, and only real clicks or key presses act. Secrets are
// fetched only for the item picked.
// Against clickjacking (a page hides a form or lays a decoy over the list and lures a click into
// it): a click counts only once the list has stood still for a moment, not while the page shows
// something of its own over it, and values go only into fields a person can clearly see.
import type { Item, ListKind, ListReply, PendingSave } from './background';
import { type Control, type Group, type Hit, classify, covered, exposed, opacity, usable, watchFilled } from './fields';
import { type CardData, type IdentityData, fillCard, fillIdentity, fillLogin, fillNew, fillOtp } from './autofill';
import { DEFAULTS, loadOptions } from './options';

(() => {
  if ((window as { __akpInline?: boolean }).__akpInline) return;
  (window as { __akpInline?: boolean }).__akpInline = true;

  const t = (key: string) => chrome.i18n.getMessage(key) || key;
  const send = <T>(msg: object) => chrome.runtime.sendMessage(msg) as Promise<T>;
  /** tells this frame's own card fill apart from the copies other frames receive */
  const token = Math.random().toString(36).slice(2);
  const top = window === window.top;

  // soft motion: everything eases in and out within ~200 ms (well inside ARM_MS, so a click is
  // never armed while the list is still fading); reduced-motion users get none of it
  const EASE = 'cubic-bezier(.2, 0, 0, 1)';
  const CSS = `
    :host { all: initial; }
    .btn { position: fixed; z-index: 2147483646; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 50%;
      background: none; cursor: pointer; opacity: .92;
      transition: transform .16s ${EASE}, opacity .16s ${EASE};
      animation: pop .22s ${EASE} both; }
    .btn:hover { opacity: 1; transform: scale(1.08); }
    .btn:active { transform: scale(.94); }
    .btn svg { display: block; width: 100%; height: 100%; }
    .menu, .bar { position: fixed; inset: auto; margin: 0; padding: 6px; border: 0; border-radius: 20px; box-sizing: border-box;
      background: #221d18; color: #ece0d4; font: 14px/1.35 system-ui, "Segoe UI", sans-serif;
      box-shadow: 0 1px 2px #0006, 0 14px 36px #0007, inset 0 0 0 1px #ffffff14;
      opacity: 0; transform: translateY(var(--dy, -6px)) scale(.97); transform-origin: var(--origin, top center);
      transition: opacity .12s ${EASE}, transform .12s ${EASE};
      transition: opacity .12s ${EASE}, transform .12s ${EASE}, overlay .12s ${EASE} allow-discrete, display .12s ${EASE} allow-discrete; }
    .menu:popover-open, .bar:popover-open { opacity: 1; transform: none;
      transition: opacity .2s ${EASE}, transform .24s ${EASE};
      transition: opacity .2s ${EASE}, transform .24s ${EASE}, overlay .2s ${EASE} allow-discrete, display .2s ${EASE} allow-discrete; }
    @starting-style { .menu:popover-open, .bar:popover-open { opacity: 0; transform: translateY(var(--dy, -6px)) scale(.97); } }
    .menu { width: 300px; max-height: 340px; overflow: auto; }
    .menu.up { --dy: 6px; --origin: bottom center; }
    .bar { --dy: -14px; top: 12px; right: 12px; width: 340px; padding: 14px; --origin: top right; }
    .head { padding: 8px 10px 6px; font-weight: 700; font-size: 13px; }
    .bar .head { padding: 0 0 2px; font-size: 14px; }
    .note { padding: 6px 10px 10px; color: #d3c4b4; }
    .bar .note { padding: 0 0 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .menu[data-anim] > *, .bar > * { animation: rise .26s ${EASE} both; animation-delay: calc(var(--i, 0) * 26ms); }
    .item { display: flex; align-items: center; gap: 12px; width: 100%; padding: 8px 10px; border: 0; border-radius: 14px;
      background: none; color: inherit; font: inherit; text-align: left; cursor: pointer;
      transition: background-color .14s ${EASE}, transform .14s ${EASE}; }
    .item:hover, .item:focus-visible, .item.sel { background: #3a332c; outline: none; }
    .item:active { transform: scale(.985); }
    .av { flex: none; width: 34px; height: 34px; border-radius: 11px; display: grid; place-items: center;
      background: #ece0d4; color: #512400; font-weight: 700; font-size: 15px; transition: transform .2s ${EASE}; }
    .item:hover .av, .item.sel .av { transform: scale(1.06); }
    .av svg { width: 18px; height: 18px; fill: currentColor; }
    .txt { min-width: 0; display: grid; }
    .txt b, .txt small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .txt small { color: #d3c4b4; }
    .txt small.mono { font-family: ui-monospace, Consolas, monospace; }
    .row { display: flex; justify-content: flex-end; gap: 6px; flex-wrap: wrap; }
    .act { margin: 0 10px 8px; padding: 6px 14px; border: 0; border-radius: 999px; font: inherit; font-weight: 600;
      background: #ffb68b; color: #512400; cursor: pointer;
      transition: filter .14s ${EASE}, transform .14s ${EASE}, background-color .14s ${EASE}; }
    .act:hover { filter: brightness(1.07); }
    .act:active { transform: scale(.96); }
    .bar .act { margin: 0; }
    .act.text { background: none; color: #ffb68b; }
    .act.text:hover { background: #ffb68b1f; filter: none; }
    .glow { position: fixed; z-index: 2147483646; pointer-events: none; box-sizing: border-box;
      box-shadow: 0 0 0 3px #d9814a66, 0 0 20px 2px #d9814a55; animation: glow 1s ${EASE} both; }
    @keyframes rise { from { opacity: 0; transform: translateY(5px); } }
    @keyframes pop { from { opacity: 0; transform: scale(.8); } }
    @keyframes glow { 0% { opacity: 0; transform: scale(.985); } 22% { opacity: 1; transform: none; } 100% { opacity: 0; } }
    @media (prefers-color-scheme: light) {
      .menu, .bar { background: #fff8f3; color: #1f1b16; box-shadow: 0 1px 2px #0002, 0 14px 36px #0002, inset 0 0 0 1px #0000000f; }
      .note, .txt small { color: #51453a; }
      .item:hover, .item:focus-visible, .item.sel { background: #efe5dc; }
      .av { background: #8f4c21; color: #fff; }
      .act { background: #8f4c21; color: #fff; }
      .act.text { background: none; color: #8f4c21; }
      .act.text:hover { background: #8f4c2114; }
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { transition: none !important; animation: none !important; }
    }
    :host([data-still]) *, :host([data-still]) *::before, :host([data-still]) *::after { transition: none !important; animation: none !important; }`;
  // Material icons (24px grid)
  const ICON: Record<string, string> = {
    key: 'M12.65 10A5.99 5.99 0 0 0 7 6c-3.31 0-6 2.69-6 6s2.69 6 6 6a5.99 5.99 0 0 0 5.65-4H17v4h4v-4h2v-4H12.65zM7 14c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z',
    card: 'M20 4H4c-1.11 0-1.99.89-1.99 2L2 18c0 1.11.89 2 2 2h16c1.11 0 2-.89 2-2V6c0-1.11-.89-2-2-2zm0 14H4v-6h16v6zm0-10H4V6h16v2z',
    person: 'M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z',
    timer: 'M15 1H9v2h6V1zm-4 13h2V8h-2v6zm8.03-6.61 1.42-1.42c-.43-.51-.9-.99-1.41-1.41l-1.42 1.42A8.962 8.962 0 0 0 12 4c-4.97 0-9 4.03-9 9s4.02 9 9 9 9-4.03 9-9c0-2.12-.74-4.07-1.97-5.61zM12 20c-3.87 0-7-3.13-7-7s3.13-7 7-7 7 3.13 7 7-3.13 7-7 7z',
    dice: 'M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zM7.5 18c-.83 0-1.5-.67-1.5-1.5S6.67 15 7.5 15s1.5.67 1.5 1.5S8.33 18 7.5 18zm0-9C6.67 9 6 8.33 6 7.5S6.67 6 7.5 6 9 6.67 9 7.5 8.33 9 7.5 9zm4.5 4.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm4.5 4.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm0-9c-.83 0-1.5-.67-1.5-1.5S15.67 6 16.5 6s1.5.67 1.5 1.5S17.33 9 16.5 9z',
  };
  const svg = (name: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[name]}"/></svg>`;
  /** the app's own icon (src-tauri/icon.svg) without the thin ring, which blurs at this size */
  const MARK = '<svg viewBox="0 0 1024 1024" aria-hidden="true"><circle cx="512" cy="512" r="512" fill="#3a2a1e"/>'
    + '<path fill="#ffb68b" d="M512 190l262 102v212c0 172-112 297-262 350-150-53-262-178-262-350V292z"/>'
    + '<path fill="#3a2a1e" d="M512 400a80 80 0 0 1 38 150l22 130H452l22-130a80 80 0 0 1 38-150z"/></svg>';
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
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'AnotherKeepass');
  const bar = document.createElement('div');
  bar.className = 'bar';
  bar.popover = 'manual';
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'AnotherKeepass');
  bar.setAttribute('aria-live', 'polite');
  root.append(style, menu, bar);
  const attach = () => { if (!host.isConnected) document.documentElement.append(host); };

  // the switches from the app's settings, and whether the popup turned this site off
  let opt = DEFAULTS;
  let off = false;
  let hits = new Map<Control, Hit>();
  const buttons = new Map<Control, HTMLButtonElement>();
  const lists = new Map<ListKind, ListReply>(); // fetched once per page (until lock/unlock, save or pick)
  const loading = new Map<ListKind, Promise<ListReply>>();
  let open: Control | null = null;
  let showing = 0; // the latest show() wins
  let sel = -1;
  let query = ''; // typed into the user name field the list belongs to: filters the logins
  let filling = false; // our own focus() calls while filling must not open the list again
  const listed = new WeakSet<Control>(); // fields that already have our listeners
  const kindOf = (el: Control): ListKind | null => {
    const h = hits.get(el);
    if (off || !h || (h.group === 'new' && h.role === 'username')) return null;
    return !opt.cards && (h.group === 'card' || h.group === 'identity') ? null : KIND[h.group];
  };

  // ---- clickjacking guards
  const ARM_MS = 400;
  let armedAt = 0; // clicks into the list count from this moment on
  const arm = () => { armedAt = performance.now() + ARM_MS; };
  /** What the page itself has in the top layer (ours sits in a closed shadow root, never matches). */
  const pageTopLayer = () => {
    try { return new Set(document.querySelectorAll(':popover-open, dialog:modal, :fullscreen')); } catch { return new Set<Element>(); }
  };
  let below = new Set<Element>(); // the page's top-layer elements that lie under our list
  /** Puts the list on top of everything again and waits a moment before it takes clicks. */
  function raise() {
    if (!menu.matches(':popover-open')) return;
    menu.hidePopover();
    menu.showPopover();
    below = pageTopLayer();
    arm();
  }
  /** May a click (or Enter) in the list act now? */
  function safeToPick(click: boolean): boolean {
    if (click && performance.now() < armedAt) return false;
    // something of the page opened over our list since it was shown: it could look like anything
    if ([...pageTopLayer()].some(el => !below.has(el))) { raise(); return false; }
    // our layer made see-through by the page
    return opacity(menu) >= 0.9;
  }
  // the page opens a popover or dialog while our list is open: ours goes back on top
  document.addEventListener('toggle', e => { if ((e as ToggleEvent).newState === 'open' && open) raise(); }, true);
  document.addEventListener('fullscreenchange', () => { if (open) close(); });

  // ---- the button in the field
  /** Where the button goes: the topmost field of each kind in a form, one is enough to reach the
   *  list. Only fields it fits in (no code cells, split card numbers or selects). */
  function buttonFields(): Set<Control> {
    const first = new Map<HTMLFormElement | null, Map<ListKind, Control>>();
    for (const el of hits.keys()) {
      const kind = kindOf(el);
      if (!opt.icon || !kind || el instanceof HTMLSelectElement || el.getBoundingClientRect().width < 100) continue;
      const kinds = first.get(el.form) ?? new Map<ListKind, Control>();
      first.set(el.form, kinds);
      const other = kinds.get(kind);
      if (!other || el.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) kinds.set(kind, el);
    }
    return new Set([...first.values()].flatMap(kinds => [...kinds.values()]));
  }
  function scan() {
    hits = classify();
    const wanted = buttonFields();
    for (const [el, b] of buttons) if (!wanted.has(el)) { b.remove(); buttons.delete(el); }
    for (const el of hits.keys()) {
      if (!kindOf(el) || listed.has(el)) continue;
      listed.add(el);
      el.addEventListener('focus', () => { if (!filling && opt.autoList && kindOf(el)) show(el, false); });
      el.addEventListener('keydown', e => onKey(e as KeyboardEvent));
      el.addEventListener('input', e => onInput(e));
    }
    for (const el of wanted) {
      if (buttons.has(el)) continue;
      const b = document.createElement('button');
      b.className = 'btn';
      b.tabIndex = -1;
      b.title = 'AnotherKeepass';
      b.setAttribute('aria-label', 'AnotherKeepass');
      b.innerHTML = MARK;
      b.addEventListener('mousedown', e => e.preventDefault()); // keep the focus in the field
      b.addEventListener('click', e => {
        if (!e.isTrusted) return;
        if (open === el && menu.matches(':popover-open')) { close(); return; }
        filling = true; // the focus below must not open the quiet way first
        el.focus();
        filling = false;
        show(el, true);
      });
      root.append(b);
      buttons.set(el, b);
    }
    if (buttons.size || hits.size) attach();
    place();
  }
  function place() {
    for (const [ring, el] of glows) {
      const r = el.getBoundingClientRect();
      Object.assign(ring.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    }
    for (const [el, b] of buttons) {
      const r = el.getBoundingClientRect();
      // no button floating over whatever covers the field (a sticky header, an overlay)
      b.style.display = r.bottom > 0 && r.top < innerHeight && r.width > 0 && !covered(el, host) ? '' : 'none';
      // grows with the field, with the same air to the right as above and below (at most 10 px)
      const size = Math.min(24, Math.max(16, Math.round(r.height * 0.55)));
      const air = Math.max(4, Math.min(10, (r.height - size) / 2));
      b.style.width = b.style.height = `${size}px`;
      b.style.left = `${r.right - size - air}px`;
      b.style.top = `${r.top + (r.height - size) / 2}px`;
    }
    if (open && menu.matches(':popover-open')) {
      const r = open.getBoundingClientRect();
      const left = Math.min(Math.max(8, r.right - 300), innerWidth - 308);
      const under = r.bottom + 6 + 200 < innerHeight || r.top < 220;
      menu.style.left = `${left}px`;
      menu.style.top = under ? `${r.bottom + 6}px` : '';
      menu.style.bottom = under ? '' : `${innerHeight - r.top + 6}px`;
      menu.classList.toggle('up', !under);
      // the list moved (the page moved the field): it must stand still a moment before a click counts
      const pos = `${menu.style.left} ${menu.style.top} ${menu.style.bottom}`;
      if (pos !== lastPos) { lastPos = pos; arm(); }
    }
  }
  let lastPos = '';

  // ---- a soft glow around every field that was just filled
  const glows = new Map<HTMLElement, Control>();
  let burst = 0; // the fields of one fill light up one after the other
  let burstTimer: ReturnType<typeof setTimeout> | undefined;
  function glow(el: Control) {
    // without motion the ring would never end, so there is none
    if (!el.isConnected || !opt.animations || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ring = document.createElement('div');
    ring.className = 'glow';
    ring.style.borderRadius = getComputedStyle(el).borderRadius;
    ring.style.animationDelay = `${Math.min(burst++, 8) * 70}ms`;
    clearTimeout(burstTimer);
    burstTimer = setTimeout(() => { burst = 0; }, 250);
    ring.addEventListener('animationend', () => { ring.remove(); glows.delete(ring); });
    glows.set(ring, el);
    root.append(ring);
    attach();
    place();
  }
  watchFilled(glow);

  // ---- the list under the field
  /** `user`: asked for (button, shortcut). Opened by focus alone, the list stays away unless it
   *  has something to pick or the vault waits to be unlocked: no "not reachable" on every login
   *  field while the app is closed. */
  async function show(el: Control, user: boolean) {
    const kind = kindOf(el);
    if (!kind || !usable(el)) return;
    const me = ++showing;
    open = el;
    sel = -1;
    query = '';
    if (user) {
      reveal();
      if (!lists.get(kind)?.items) put(head(kind), note(t('checking')));
    }
    if (!lists.get(kind)?.items) {
      let p = loading.get(kind);
      if (!p) {
        p = send<ListReply>({ type: 'list', kind }).catch((): ListReply => ({ state: 'offline' }));
        loading.set(kind, p);
        p.then(r => { lists.set(kind, r); loading.delete(kind); });
      }
      await p;
    }
    if (me !== showing || open !== el) return;
    if (!user) {
      const r = lists.get(kind);
      if (!(r?.state === 'locked' || r?.items?.length)) { open = null; return; }
      reveal();
    }
    render();
  }
  function reveal() {
    attach();
    if (!menu.matches(':popover-open')) {
      menu.showPopover();
      below = pageTopLayer();
      lastPos = '';
      arm();
    }
    place();
  }
  function close() {
    open = null;
    showing++;
    if (menu.matches(':popover-open')) menu.hidePopover();
  }
  /** Puts new content into the list. It slides in (one after the other) only when the list
   *  appears or changes its kind of content, not on each key typed into the filter. */
  function put(...nodes: HTMLElement[]) {
    const animate = !menu.querySelector('.item');
    nodes.forEach((n, i) => n.style.setProperty('--i', String(Math.min(i, 7))));
    menu.toggleAttribute('data-anim', animate);
    menu.replaceChildren(...nodes);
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
  /** The items of the list, narrowed to what was typed into the user name field. */
  function shown(kind: ListKind): Item[] {
    const items = lists.get(kind)?.items ?? [];
    const q = query.toLowerCase();
    return q && kind === 'login' ? items.filter(it => `${it.title}\n${it.sub}`.toLowerCase().includes(q)) : items;
  }
  function render() {
    const kind = current();
    if (!kind) return;
    const r = lists.get(kind);
    const again = () => { lists.clear(); if (open) show(open, true); };
    const retry = (msg: object) => async () => {
      put(head(kind), note(t('confirmInApp')));
      await send(msg).catch(() => {});
      again();
    };
    if (!r || r.state === 'offline') return put(head(kind), note(t('offline')), action(t('retry'), retry({ type: 'state' })));
    if (r.state === 'locked') return put(head(kind), note(t('locked')), action(t('unlock'), retry({ type: 'state', unlock: true })));
    if (r.state === 'unpaired') return put(head(kind), note(t('unpaired')), action(t('pair'), retry({ type: 'pair' })));
    if (!r.items) return put(head(kind), note(t('denied')), action(t('retry'), again));
    if (!r.items.length) return close();
    put(head(kind), ...shown(kind).map((it, n) => row(kind, it, n)));
  }
  function row(kind: ListKind, it: Item, n: number) {
    const b = document.createElement('button');
    b.className = 'item' + (n === sel ? ' sel' : '');
    b.tabIndex = -1;
    b.setAttribute('role', 'menuitem');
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
    b.addEventListener('click', e => { if (e.isTrusted && open && safeToPick(true)) pick(kind, it.uuid, open); });
    return b;
  }
  function onKey(e: KeyboardEvent) {
    const kind = current();
    if (!e.isTrusted || !open || !kind || !menu.matches(':popover-open')) return;
    if (e.key === 'Escape') { close(); e.preventDefault(); return; }
    const items = shown(kind);
    if (!lists.get(kind)?.items?.length || !items.length) return;
    const n = items.length;
    if (e.key === 'ArrowDown') sel = (sel + 1) % n;
    else if (e.key === 'ArrowUp') sel = (sel - 1 + n) % n;
    else if (e.key === 'Enter' && sel >= 0) { if (safeToPick(false)) pick(kind, items[sel].uuid, open); }
    else return;
    e.preventDefault();
    e.stopPropagation();
    menu.querySelectorAll<HTMLElement>('.item').forEach((b, i) => {
      b.classList.toggle('sel', i === sel);
      if (i === sel) b.scrollIntoView({ block: 'nearest' });
    });
  }
  /** Typing into the user name field narrows the logins; the list hides when nothing fits. */
  function onInput(e: Event) {
    const h = open && hits.get(open);
    if (!e.isTrusted || !open || e.target !== open || filling || h?.group !== 'login' || h.role !== 'username') return;
    if (!lists.get('login')?.items?.length) return;
    query = open.value.trim();
    sel = -1;
    if (!shown('login').length) { if (menu.matches(':popover-open')) menu.hidePopover(); return; }
    reveal();
    render();
  }

  // ---- filling
  /** Values go only into fields a person can clearly see (fields.ts `exposed`). */
  const visibleHits = () => new Map([...hits].filter(([el]) => exposed(el, host)));
  function warnHidden(el: Control) {
    open = el;
    reveal();
    put(note(t('hiddenField')));
    setTimeout(() => { if (open === el && !menu.querySelector('.item')) close(); }, 4000);
  }
  async function pick(kind: ListKind, uuid: string, from: Control) {
    close();
    hits = classify();
    if (!hits.has(from) || !exposed(from, host)) return warnHidden(from);
    const data = await send<Record<string, string> | null>({ type: 'pick', kind, uuid, token }).catch(() => null);
    if (!data) return;
    const safe = visibleHits();
    if (!safe.has(from)) return warnHidden(from);
    filling = true;
    try {
      if (kind === 'login') {
        fillLogin(from, safe, data as { login: string; password: string });
        if (opt.submit) submit(from, safe);
      }
      else if (kind === 'new') { fillNew(from, safe, data.password); lists.delete('new'); } // next time a fresh one
      else if (kind === 'otp' && data.code) fillOtp(from, safe, data.code);
      else if (kind === 'card') fillCard(from, safe, data as CardData);
      else if (kind === 'identity') fillIdentity(from, safe, data as IdentityData);
    } finally {
      filling = false;
    }
  }

  /** Option "send the form": only a form whose password field was just filled. */
  function submit(from: Control, safe: Map<Control, Hit>) {
    const pass = [...safe].find(([el, h]) => el.form && el.form === from.form && h.group === 'login' && h.role === 'password' && el.value)?.[0];
    const form = pass?.form;
    if (!form) return;
    const button = form.querySelector<HTMLElement>('button[type=submit], input[type=submit], button:not([type])');
    // a moment for the page's own handlers to see the values
    setTimeout(() => { if (button?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) button.click(); else form.requestSubmit(); }, 100);
  }

  /** Alt+Shift+L in a recognised field: the list, or the only login straight away. */
  async function command(el: Control) {
    await show(el, true);
    const items = open === el && kindOf(el) === 'login' ? lists.get('login')?.items : null;
    if (items?.length === 1 && safeToPick(false)) pick('login', items[0].uuid, el);
  }

  // ---- seeing a login being sent (for "Save login?")
  let lastSent = '';
  function capture(form: HTMLFormElement | null) {
    if (off) return;
    hits = classify();
    const group = [...hits].filter(([el]) => el.form === form);
    const value = (g: Group, role: string) => group.find(([el, h]) => h.group === g && h.role === role && el.value)?.[0].value ?? '';
    const news = group.filter(([el, h]) => h.group === 'new' && h.role === 'password' && el.value).map(([el]) => el.value);
    // a change-password form: the new password is the one typed twice
    const password = news.find((v, i) => news.indexOf(v) !== i) ?? news[news.length - 1] ?? value('login', 'password');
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
    if (!e.isTrusted || e.key !== 'Enter') return;
    if (open === el && sel >= 0 && menu.matches(':popover-open')) return; // Enter picks from our list, sends nothing
    if (hits.get(el) && ['login', 'new'].includes(hits.get(el)!.group)) capture(el.form);
  }, true);

  // ---- "Save login?" bar (top frame only)
  let barArmedAt = 0;
  async function offerSave() {
    if (!top || off || !opt.offerSave) return;
    const p = await send<PendingSave | null>({ type: 'pending' }).catch(() => null);
    if (!p) return;
    attach();
    const answer = (a: 'save' | 'later' | 'never') => async () => {
      if (performance.now() < barArmedAt) return;
      if (a !== 'save') { send({ type: 'saveAnswer', answer: a }).catch(() => {}); bar.hidePopover(); return; }
      bar.replaceChildren(Object.assign(document.createElement('div'), { className: 'head', textContent: t('confirmInApp') }));
      const ok = await send<boolean>({ type: 'saveAnswer', answer: 'save' }).catch(() => false);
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
    [...bar.children].forEach((c, i) => (c as HTMLElement).style.setProperty('--i', String(i)));
    if (!bar.matches(':popover-open')) bar.showPopover();
    barArmedAt = performance.now() + ARM_MS;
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
  type Note = { type?: string; origin?: string; card?: CardData; token?: string };
  chrome.runtime.onMessage.addListener((msg: Note, _sender: unknown, reply: (r: unknown) => void) => {
    if (msg?.type === 'locked' || msg?.type === 'unlocked' || msg?.type === 'reset') {
      // vault locked or unlocked, app gone, a login saved: fetch the lists again
      lists.clear();
      if (open && menu.matches(':popover-open')) show(open, true);
    } else if (msg?.type === 'savePending') {
      offerSave();
    } else if (msg?.type === 'command') {
      // keyboard shortcut: only the frame with the focus answers
      const el = document.activeElement as Control | null;
      if (document.hasFocus() && el && hits.has(el) && kindOf(el)) { reply(true); command(el); }
    } else if (!off && msg?.type === 'fillCard' && msg.card && msg.token !== token && msg.origin === location.origin) {
      // split payment fields in other frames of the same provider
      hits = classify();
      filling = true;
      try { fillCard(null, visibleHits(), msg.card); } finally { filling = false; }
    }
  });
  /** Applies the switches, now and whenever they change. */
  async function configure() {
    const [next, site] = await Promise.all([loadOptions().catch(() => DEFAULTS), send<{ off?: boolean } | null>({ type: 'site' }).catch(() => null)]);
    opt = next;
    off = site?.off === true;
    host.toggleAttribute('data-still', !opt.animations);
    if (off) { close(); if (bar.matches(':popover-open')) bar.hidePopover(); }
    scan();
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && ('options' in changes || 'offSites' in changes)) configure();
  });
  configure().then(offerSave);
})();
