// Background of the extension: owns the one connection to the app and answers the popup and
// the content scripts (inline.ts: lists in fields and the save bar, bridge.ts: passkeys).
// Logins for a frame are kept only until the vault locks or the frame shows another site; a
// content script gets the secret of an item only for the one the user picked. Requests that
// hand out passwords for any page (the popup's list, copy, fill) come only from the extension's
// own pages, never from a content script.
import { Link, type Login, type State } from './link';
import { fillFields } from './fill';
import { loadOptions, offSites } from './options';

const link = new Link();
const t = (key: string) => chrome.i18n.getMessage(key) || key;

/** What a list in a field shows: kind of items, from fields.ts groups. */
export type ListKind = 'login' | 'otp' | 'new' | 'card' | 'identity';
export type Item = { uuid: string; title: string; sub: string };
export type ListReply = { state: State; items?: Item[] | null };
export type PendingSave = { host: string; username: string; update: boolean };

export type Request =
  | { type: 'state'; unlock?: boolean }
  | { type: 'pair' }
  | { type: 'logins'; url: string }
  | { type: 'fill'; tabId: number; login: Login }
  | { type: 'copy'; text: string; secret: boolean }
  | { type: 'totp'; uuid: string }
  | { type: 'lock' }
  | { type: 'search' }
  | { type: 'list'; kind: ListKind }
  | { type: 'pick'; kind: ListKind; uuid: string; token: string }
  | { type: 'capture'; username: string; password: string }
  | { type: 'pending' }
  | { type: 'saveAnswer'; answer: 'save' | 'later' | 'never' }
  | { type: 'passkey'; op: 'register' | 'get'; publicKey: unknown }
  | { type: 'neverSave' }
  | { type: 'forgetNever'; host: string }
  | { type: 'site' }
  | { type: 'offSites' }
  | { type: 'setSite'; host: string; off: boolean };

/** Notes to the popup while it is open. */
export type PopupNote = { type: 'vault'; action: 'locked' | 'unlocked' | 'closed' };

type Sender = { tab?: { id?: number; url?: string }; frameId?: number; url?: string };
type Cached = { url: string; logins: Login[]; generated?: string };
const cache = new Map<string, Cached>();
const frameKey = (s: Sender) => `${s.tab?.id}:${s.frameId ?? 0}`;
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return ''; } };
const originOf = (url: string) => { try { return new URL(url).origin; } catch { return ''; } };

/** A login seen being submitted, waiting for "Save?" in the tab's top frame. */
type Pending = { url: string; host: string; username: string; password: string; uuid?: string; at: number };
const pending = new Map<number, Pending>();
/** first step of a two-step login: the user name, for the password step that follows */
const lastUser = new Map<number, { host: string; username: string; at: number }>();
const FRESH = 2 * 60_000;

/** The popup (an extension page, not in a tab) — content scripts always come with a tab. */
const fromExtension = (s: Sender) => !s.tab && (s.url ?? '').startsWith(chrome.runtime.getURL(''));
const EXTENSION_ONLY = new Set<Request['type']>(['logins', 'fill', 'copy', 'totp', 'lock', 'search', 'neverSave', 'forgetNever', 'offSites', 'setSite']);

chrome.runtime.onMessage.addListener((msg: Request, sender: Sender, reply) => {
  if (EXTENSION_ONLY.has(msg?.type) && !fromExtension(sender)) { reply(null); return; }
  handle(msg, sender).then(reply, e => reply({ error: String(e) }));
  return true; // answered asynchronously
});

/** Fetches the app's switches (only over a connection that is there anyway). */
let refreshed = 0;
async function refreshOptions(force = false) {
  if (!link.connected || (!force && Date.now() - refreshed < 2000)) return;
  refreshed = Date.now();
  const next = await link.settings();
  if (next && JSON.stringify(next) !== JSON.stringify(await loadOptions())) await chrome.storage.local.set({ options: next });
}

/** Switched off for the site the tab shows (frames of other sites in it too). */
async function isOff(sender: Sender): Promise<boolean> {
  const host = hostOf(sender.tab?.url ?? sender.url ?? '');
  return (await offSites()).includes(host);
}

async function setSite(host: string, off: boolean) {
  const rest = (await offSites()).filter(h => h !== host);
  await chrome.storage.local.set({ offSites: off ? [...rest, host] : rest });
  await badgeActiveTabs();
}

// ---------------------------------------------------------------- number of logins on the icon

/** the latest request per tab: an older, slower answer must not overwrite a newer one */
const badgeRun = new Map<number, number>();

async function badge(tabId: number, url: string | undefined): Promise<void> {
  const run = (badgeRun.get(tabId) ?? 0) + 1;
  badgeRun.set(tabId, run);
  let count = 0;
  if (url?.startsWith('http') && !(await offSites()).includes(hostOf(url)) && (await link.state()) === 'ready') {
    count = await link.count(url);
  }
  if (badgeRun.get(tabId) !== run) return;
  // the tab may be gone by now
  await chrome.action.setBadgeText({ tabId, text: count ? (count > 99 ? '99+' : String(count)) : '' }).catch(() => {});
}

async function badgeActiveTabs(): Promise<void> {
  for (const tab of await chrome.tabs.query({ active: true })) {
    if (tab.id) await badge(tab.id, tab.url);
  }
}

async function clearBadges(): Promise<void> {
  for (const tab of await chrome.tabs.query({})) {
    if (!tab.id) continue;
    badgeRun.set(tab.id, (badgeRun.get(tab.id) ?? 0) + 1);
    chrome.action.setBadgeText({ tabId: tab.id, text: '' }).catch(() => {});
  }
}

chrome.action.setBadgeBackgroundColor({ color: '#8f4c21' }).catch(() => {});
chrome.action.setBadgeTextColor({ color: '#ffffff' }).catch(() => {});
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status === 'complete' || info.url) badge(tabId, tab.url).catch(() => {});
});
chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs.get(tabId).then(tab => badge(tabId, tab.url)).catch(() => {});
});

async function handle(msg: Request, sender: Sender): Promise<unknown> {
  if (msg.type === 'state' || msg.type === 'list' || msg.type === 'site') refreshOptions().catch(() => {});
  switch (msg.type) {
    case 'state': return link.state(msg.unlock ? 'click' : undefined);
    case 'pair': return link.pair().then(async ok => { if (ok) await badgeActiveTabs(); return ok; });
    case 'logins': return link.logins(msg.url);
    case 'fill': return fill(msg.tabId, msg.login);
    case 'site': return { off: await isOff(sender) };
    case 'offSites': return offSites();
    case 'setSite': return setSite(msg.host, msg.off);
    case 'copy': return link.copy(msg.text, msg.secret);
    case 'totp': return link.totp(msg.uuid);
    case 'lock': return link.lock();
    case 'search': return link.search();
    case 'list': return list(msg.kind, sender);
    case 'pick': return pick(msg.kind, msg.uuid, msg.token, sender);
    case 'capture': return capture(msg.username, msg.password, sender);
    case 'pending': return pendingFor(sender);
    case 'saveAnswer': return saveAnswer(msg.answer, sender);
    case 'passkey': return passkey(msg.op, msg.publicKey, sender);
    case 'neverSave': return neverSave();
    case 'forgetNever': return chrome.storage.local.set({ neverSave: (await neverSave()).filter(h => h !== msg.host) });
  }
}

// ---------------------------------------------------------------- lists and picks

async function list(kind: ListKind, sender: Sender): Promise<ListReply> {
  const url = sender.url ?? '';
  if (!sender.tab?.id || !url.startsWith('http') || await isOff(sender)) return { state: 'offline' };
  const state = await link.state();
  if (state !== 'ready') return { state };
  const key = frameKey(sender);
  if (kind === 'login' || kind === 'otp') {
    const logins = await link.logins(url);
    if (!logins) return { state, items: null };
    cache.set(key, { ...cache.get(key), url, logins });
    const shown = kind === 'otp' ? logins.filter(l => l.totp) : logins;
    return { state, items: shown.map(l => ({ uuid: l.uuid, title: l.name || l.login || '—', sub: l.login })) };
  }
  if (kind === 'new') {
    const pw = await link.generate();
    if (!pw) return { state, items: null };
    cache.set(key, { logins: [], ...cache.get(key), url, generated: pw });
    return { state, items: [{ uuid: 'generated', title: t('useStrong'), sub: pw }] };
  }
  const items = await link.items(kind);
  if (!items) return { state, items: null };
  return {
    state,
    items: items.map(i => kind === 'card'
      ? { uuid: i.uuid, title: i.title || '—', sub: [`•••• ${i.last4}`, i.month && `${i.month}/${(i.year ?? '').slice(2)}`].filter(Boolean).join(' · ') }
      : { uuid: i.uuid, title: i.title || i.name || '—', sub: [i.name, i.city].filter(Boolean).join(' · ') }),
  };
}

async function pick(kind: ListKind, uuid: string, token: string, sender: Sender): Promise<unknown> {
  const url = sender.url ?? '';
  const c = cache.get(frameKey(sender));
  // the frame must still show the site the list was made for (same origin: single-page apps
  // change path and hash without a new page)
  const same = c && originOf(c.url) === originOf(url);
  switch (kind) {
    case 'login': {
      const l = same ? c.logins.find(x => x.uuid === uuid) : undefined;
      if (l) copyCode(l).catch(() => {});
      return l ? { login: l.login, password: l.password } : null;
    }
    case 'otp': return same && c.logins.some(x => x.uuid === uuid) ? { code: await link.totp(uuid) } : null;
    case 'new': return same && c.generated ? { password: c.generated } : null;
    case 'card': {
      const card = await link.item('card', uuid, url);
      // payment forms often split number, expiry and CVC into frames of one provider: fill those too
      if (card && sender.tab?.id) {
        chrome.tabs.sendMessage(sender.tab.id, { type: 'fillCard', origin: originOf(url), card, token }).catch(() => {});
      }
      return card;
    }
    case 'identity': return link.item('identity', uuid, url);
  }
}

async function fill(tabId: number, login: Login): Promise<boolean> {
  const { submit } = await loadOptions();
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: fillFields, args: [login.login, login.password, submit] });
  if (r?.result === true) copyCode(login).catch(() => {});
  return r?.result === true;
}

/** Option "copy the two-factor code after a login fill". */
async function copyCode(l: Login) {
  if (!l.totp || !(await loadOptions()).copyTotp) return;
  const code = await link.totp(l.uuid);
  if (code) await link.copy(code, true);
}

// ---------------------------------------------------------------- save / update logins

async function neverSave(): Promise<string[]> {
  return ((await chrome.storage.local.get('neverSave')).neverSave as string[] | undefined) ?? [];
}

/** The tab's cached logins for a host (from any frame), to tell "new" from "update". */
function knownLogins(tabId: number, host: string): Login[] | null {
  for (const [k, c] of cache) if (k.startsWith(`${tabId}:`) && hostOf(c.url) === host) return c.logins;
  return null;
}

async function capture(username: string, password: string, sender: Sender): Promise<void> {
  const tabId = sender.tab?.id;
  const url = sender.url ?? '';
  const host = hostOf(url);
  if (!tabId || !url.startsWith('http') || !host) return;
  if (!password) {
    if (username) lastUser.set(tabId, { host, username, at: Date.now() });
    return;
  }
  if (!(await loadOptions()).offerSave || await isOff(sender) || (await neverSave()).includes(host)) return;
  // no bar while the app is closed or this browser is not connected: saving could not work
  const state = await link.state();
  if (state === 'offline' || state === 'unpaired') return;
  const before = lastUser.get(tabId);
  if (!username && before && before.host === host && Date.now() - before.at < FRESH) username = before.username;
  const known = knownLogins(tabId, host);
  let uuid: string | undefined;
  if (known) {
    const same = known.find(l => l.login === username) ?? (!username && known.length === 1 ? known[0] : undefined);
    if (same && same.password === password) return; // filled from the vault, nothing new
    if (same) { uuid = same.uuid; username ||= same.login; }
  }
  pending.set(tabId, { url, host, username, password, uuid, at: Date.now() });
  chrome.tabs.sendMessage(tabId, { type: 'savePending' }, { frameId: 0 }).catch(() => {});
}

function pendingFor(sender: Sender): PendingSave | null {
  const tabId = sender.tab?.id;
  if (!tabId || sender.frameId) return null;
  const p = pending.get(tabId);
  if (!p || Date.now() - p.at > FRESH) { pending.delete(tabId); return null; }
  return { host: p.host, username: p.username, update: !!p.uuid };
}

/** Waits for the app's "unlocked" note (the user unlocks in the app); false after `ms`. */
function unlocked(ms: number): Promise<boolean> {
  return new Promise(resolve => {
    const t = setTimeout(() => { waiters.delete(done); resolve(false); }, ms);
    const done = (ok: boolean) => { clearTimeout(t); waiters.delete(done); resolve(ok); };
    waiters.add(done);
  });
}
const waiters = new Set<(ok: boolean) => void>();

async function saveAnswer(answer: 'save' | 'later' | 'never', sender: Sender): Promise<boolean> {
  const tabId = sender.tab?.id;
  const p = tabId ? pending.get(tabId) : undefined;
  if (!tabId || !p) return false;
  pending.delete(tabId);
  if (answer === 'never') {
    await chrome.storage.local.set({ neverSave: [...new Set([...(await neverSave()), p.host])] });
    return true;
  }
  if (answer === 'later') return true;
  let state = await link.state();
  if (state === 'locked') {
    // "Save" with the vault locked: the app comes up for unlocking, then the save goes on
    const wait = unlocked(120_000);
    await link.state('need');
    if (await wait) state = await link.state();
  }
  if (state !== 'ready') return false;
  let uuid = p.uuid;
  if (!uuid) {
    // nothing was looked up on this page: ask the vault now whether this user name exists
    const known = await link.logins(p.url);
    uuid = known?.find(l => l.login === p.username)?.uuid;
  }
  const ok = await link.setLogin(p.url, p.username, p.password, uuid);
  // the tab's lists are out of date now
  if (ok) for (const k of cache.keys()) if (k.startsWith(`${tabId}:`)) cache.delete(k);
  if (ok) chrome.tabs.sendMessage(tabId, { type: 'reset' }).catch(() => {});
  if (ok) badgeActiveTabs().catch(() => {});
  return ok;
}

// ---------------------------------------------------------------- passkeys

async function passkey(op: 'register' | 'get', publicKey: unknown, sender: Sender): Promise<unknown> {
  const url = sender.url ?? '';
  if (!url.startsWith('http')) return { fallback: true };
  if (await isOff(sender) || (await link.state()) !== 'ready') return { fallback: true };
  // the origin comes from the browser, never from the page
  const r = await link.passkey(op, publicKey, originOf(url));
  return r.response && typeof r.response === 'object' ? { response: r.response } : { fallback: true };
}

// ---------------------------------------------------------------- lock, tabs, shortcut

link.onNote = async action => {
  if (action === 'connected' || action === 'database-unlocked') refreshOptions(true).catch(() => {});
  if (action === 'database-locked' || action === 'closed') cache.clear();
  if (action === 'database-unlocked') for (const w of [...waiters]) w(true);
  if (action === 'database-locked' || action === 'closed') clearBadges().catch(() => {});
  if (action === 'database-unlocked') badgeActiveTabs().catch(() => {});
  const popup = action === 'database-locked' ? 'locked' : action === 'database-unlocked' ? 'unlocked' : action === 'closed' ? 'closed' : null;
  if (!popup) return;
  chrome.runtime.sendMessage({ type: 'vault', action: popup } satisfies PopupNote).catch(() => {}); // the popup, if open
  // content scripts drop their lists ("closed": the app quit, a pick would find nothing)
  const type = popup === 'closed' ? 'reset' : popup;
  for (const tab of await chrome.tabs.query({})) {
    if (tab.id) chrome.tabs.sendMessage(tab.id, { type }).catch(() => {});
  }
};
chrome.tabs.onRemoved.addListener(id => {
  for (const k of cache.keys()) if (k.startsWith(`${id}:`)) cache.delete(k);
  pending.delete(id);
  lastUser.delete(id);
  badgeRun.delete(id);
});

// keyboard shortcut: the list in the focused field (any frame), else the first login for the page
chrome.commands.onCommand.addListener(async command => {
  if (command !== 'fill-login') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url?.startsWith('http')) return;
  if ((await chrome.tabs.sendMessage(tab.id, { type: 'command' }).catch(() => false)) === true) return;
  if ((await link.state('need')) !== 'ready') { chrome.action.openPopup?.().catch(() => {}); return; }
  const logins = await link.logins(tab.url);
  if (logins?.[0]) await fill(tab.id, logins[0]);
});
