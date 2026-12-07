// Background of the extension: owns the one connection to the app and answers the popup and
// the list in login fields (inline.ts). Logins for a frame are kept only until the vault locks
// or the frame loads another page; a content script gets a password only for the login picked.
import { Link, type Login, type State } from './link';
import { fillFields } from './fill';

const link = new Link();

export type Request =
  | { type: 'state'; unlock?: boolean }
  | { type: 'pair' }
  | { type: 'logins'; url: string }
  | { type: 'fill'; tabId: number; login: Login }
  | { type: 'inline' }
  | { type: 'inlineFill'; uuid: string };

/** What the list in a login field gets: the state, and logins without their passwords. */
export type InlineReply = { state: State; logins?: { name: string; login: string; uuid: string }[] | null };

type Sender = { tab?: { id?: number }; frameId?: number; url?: string };
const cache = new Map<string, { url: string; logins: Login[] }>();
const frameKey = (s: Sender) => `${s.tab?.id}:${s.frameId ?? 0}`;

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
    case 'inline': return inline(sender);
    case 'inlineFill': {
      const c = cache.get(frameKey(sender));
      // the frame must still show the page the logins were fetched for
      const l = c && c.url === sender.url ? c.logins.find(x => x.uuid === msg.uuid) : undefined;
      return l ? { login: l.login, password: l.password } : null;
    }
  }
}

async function inline(sender: Sender): Promise<InlineReply> {
  const url = sender.url ?? '';
  if (!sender.tab?.id || !url.startsWith('http')) return { state: 'offline' };
  const state = await link.state();
  if (state !== 'ready') return { state };
  const logins = await link.logins(url);
  if (logins) cache.set(frameKey(sender), { url, logins });
  return { state, logins: logins?.map(l => ({ name: l.name, login: l.login, uuid: l.uuid })) ?? null };
}

async function fill(tabId: number, login: Login): Promise<boolean> {
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: fillFields, args: [login.login, login.password] });
  return r?.result === true;
}

// lock / unlock in the app: forget the logins, and let the lists in open pages know
link.onNote = async action => {
  if (action === 'database-locked' || action === 'closed') cache.clear();
  if (action !== 'database-locked' && action !== 'database-unlocked') return;
  for (const tab of await chrome.tabs.query({})) {
    if (tab.id) chrome.tabs.sendMessage(tab.id, { type: action === 'database-locked' ? 'locked' : 'unlocked' }).catch(() => {});
  }
};
chrome.tabs.onRemoved.addListener(id => { for (const k of cache.keys()) if (k.startsWith(`${id}:`)) cache.delete(k); });

// keyboard shortcut: fill the first login for the current page
chrome.commands.onCommand.addListener(async command => {
  if (command !== 'fill-login') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url?.startsWith('http')) return;
  if ((await link.state(true)) !== 'ready') { chrome.action.openPopup?.().catch(() => {}); return; }
  const logins = await link.logins(tab.url);
  if (logins?.[0]) await fill(tab.id, logins[0]);
});
