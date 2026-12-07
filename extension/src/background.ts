// Background of the extension: owns the one connection to the app and answers the popup and
// the content scripts (inline.ts: lists in fields and the save bar, bridge.ts: passkeys).
// Logins for a frame are kept only until the vault locks or the frame shows another page; a
// content script gets the secret of an item only for the one the user picked.
import { Link, type Login, type State } from './link';
import { fillFields } from './fill';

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
  | { type: 'list'; kind: ListKind }
  | { type: 'pick'; kind: ListKind; uuid: string; token: string }
  | { type: 'capture'; username: string; password: string }
  | { type: 'pending' }
  | { type: 'saveAnswer'; answer: 'save' | 'later' | 'never' }
  | { type: 'passkey'; op: 'register' | 'get'; publicKey: unknown }
  | { type: 'neverSave' }
  | { type: 'forgetNever'; host: string };

type Sender = { tab?: { id?: number }; frameId?: number; url?: string };
type Cached = { url: string; logins: Login[]; generated?: string };
const cache = new Map<string, Cached>();
const frameKey = (s: Sender) => `${s.tab?.id}:${s.frameId ?? 0}`;
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return ''; } };

/** A login seen being submitted, waiting for "Save?" in the tab's top frame. */
type Pending = { url: string; host: string; username: string; password: string; uuid?: string; at: number };
const pending = new Map<number, Pending>();
/** first step of a two-step login: the user name, for the password step that follows */
const lastUser = new Map<number, { host: string; username: string; at: number }>();
const FRESH = 2 * 60_000;

chrome.runtime.onMessage.addListener((msg: Request, sender: Sender, reply) => {
  handle(msg, sender).then(reply, e => reply({ error: String(e) }));
  return true; // answered asynchronously
});

async function handle(msg: Request, sender: Sender): Promise<unknown> {
  switch (msg.type) {
    case 'state': return link.state(msg.unlock);
    case 'pair': return link.pair();
    case 'logins': return link.logins(msg.url);
    case 'fill': return fill(msg.tabId, msg.login);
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
  if (!sender.tab?.id || !url.startsWith('http')) return { state: 'offline' };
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
  // the frame must still show the page the list was made for
  const same = c && c.url === url;
  switch (kind) {
    case 'login': {
      const l = same ? c.logins.find(x => x.uuid === uuid) : undefined;
      return l ? { login: l.login, password: l.password } : null;
    }
    case 'otp': return same && c.logins.some(x => x.uuid === uuid) ? { code: await link.totp(uuid) } : null;
    case 'new': return same && c.generated ? { password: c.generated } : null;
    case 'card': {
      const card = await link.item('card', uuid, url);
      // payment forms often split number, expiry and CVC into frames of one provider: fill those too
      if (card && sender.tab?.id) {
        chrome.tabs.sendMessage(sender.tab.id, { type: 'fillCard', origin: new URL(url).origin, card, token }).catch(() => {});
      }
      return card;
    }
    case 'identity': return link.item('identity', uuid, url);
  }
}

async function fill(tabId: number, login: Login): Promise<boolean> {
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: fillFields, args: [login.login, login.password] });
  return r?.result === true;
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
  if ((await neverSave()).includes(host)) return;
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
  if ((await link.state()) !== 'ready') return false;
  let uuid = p.uuid;
  if (!uuid) {
    // nothing was looked up on this page: ask the vault now whether this user name exists
    const known = await link.logins(p.url);
    uuid = known?.find(l => l.login === p.username)?.uuid;
  }
  return link.setLogin(p.url, p.username, p.password, uuid);
}

// ---------------------------------------------------------------- passkeys

async function passkey(op: 'register' | 'get', publicKey: unknown, sender: Sender): Promise<unknown> {
  const url = sender.url ?? '';
  if (!url.startsWith('http')) return { fallback: true };
  if ((await link.state()) !== 'ready') return { fallback: true };
  // the origin comes from the browser, never from the page
  const r = await link.passkey(op, publicKey, new URL(url).origin);
  return r.response && typeof r.response === 'object' ? { response: r.response } : { fallback: true };
}

// ---------------------------------------------------------------- lock, tabs, shortcut

link.onNote = async action => {
  if (action === 'database-locked' || action === 'closed') cache.clear();
  if (action !== 'database-locked' && action !== 'database-unlocked') return;
  for (const tab of await chrome.tabs.query({})) {
    if (tab.id) chrome.tabs.sendMessage(tab.id, { type: action === 'database-locked' ? 'locked' : 'unlocked' }).catch(() => {});
  }
};
chrome.tabs.onRemoved.addListener(id => {
  for (const k of cache.keys()) if (k.startsWith(`${id}:`)) cache.delete(k);
  pending.delete(id);
  lastUser.delete(id);
});

// keyboard shortcut: fill the first login for the current page
chrome.commands.onCommand.addListener(async command => {
  if (command !== 'fill-login') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url?.startsWith('http')) return;
  if ((await link.state(true)) !== 'ready') { chrome.action.openPopup?.().catch(() => {}); return; }
  const logins = await link.logins(tab.url);
  if (logins?.[0]) await fill(tab.id, logins[0]);
});
