// Background of the extension: owns the one connection to the app and answers the popup.
// Filling runs in the page through chrome.scripting (activeTab), so the extension needs no
// access to any site until the user clicks it or presses the shortcut.
import { Link, type Login } from './link';
import { fillFields } from './fill';

const link = new Link();

export type Request =
  | { type: 'state'; unlock?: boolean }
  | { type: 'pair' }
  | { type: 'logins'; url: string }
  | { type: 'fill'; tabId: number; login: Login };

chrome.runtime.onMessage.addListener((msg: Request, _sender, reply) => {
  handle(msg).then(reply, e => reply({ error: String(e) }));
  return true; // answered asynchronously
});

async function handle(msg: Request): Promise<unknown> {
  switch (msg.type) {
    case 'state': return link.state(msg.unlock);
    case 'pair': return link.pair();
    case 'logins': return link.logins(msg.url);
    case 'fill': return fill(msg.tabId, msg.login);
  }
}

async function fill(tabId: number, login: Login): Promise<boolean> {
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: fillFields, args: [login.login, login.password] });
  return r?.result === true;
}

// keyboard shortcut: fill the first login for the current page
chrome.commands.onCommand.addListener(async command => {
  if (command !== 'fill-login') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url?.startsWith('http')) return;
  if ((await link.state(true)) !== 'ready') { chrome.action.openPopup?.().catch(() => {}); return; }
  const logins = await link.logins(tab.url);
  if (logins?.[0]) await fill(tab.id, logins[0]);
});
