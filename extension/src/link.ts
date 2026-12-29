// Connection to the AnotherKeepass app over ws://127.0.0.1 (browser_ws.rs). Speaks the
// KeePassXC-Browser protocol: a key exchange, then every message NaCl-box encrypted.
// The browser has one key, made once; the app knows it by that key in every vault. The name the
// app files it under is kept per vault (database hash) in chrome.storage.local.
import nacl from 'tweetnacl';
import { type Options } from './options';

export const PORTS = [47811, 47812, 47813];
const CLIENT_ID = 'anotherkeepass-extension';

export type Login = { name: string; login: string; password: string; uuid: string; totp?: string };
export type State = 'offline' | 'locked' | 'unpaired' | 'ready';
type Pairing = { id: string; idKey: string };
export type Reply = Record<string, unknown> & { error?: string; errorCode?: string };

const b64 = (u: Uint8Array) => {
  let s = '';
  for (const b of u) s += String.fromCharCode(b); // no spread: large messages would overflow the stack
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const utf8 = new TextEncoder();
// libsodium's sodium_increment: little-endian +1
const inc = (n: Uint8Array) => {
  const r = new Uint8Array(n);
  for (let i = 0; i < r.length; i++) { r[i] = (r[i] + 1) & 255; if (r[i]) break; }
  return r;
};

/** Error codes of the protocol that matter here. */
export const E_DB_NOT_OPENED = '1';
export const E_NO_LOGINS = '15';

export class Link {
  private ws: WebSocket | null = null;
  private keys = nacl.box.keyPair();
  private hostKey: Uint8Array | null = null;
  private waiting: ((r: Reply) => void)[] = [];
  private ping: ReturnType<typeof setInterval> | undefined;
  private opening: Promise<boolean> | null = null;
  /** lock/unlock notes from the app */
  onNote: (action: string) => void = () => {};

  get connected() { return !!this.ws && this.ws.readyState === WebSocket.OPEN && !!this.hostKey; }

  /** Opens the socket and exchanges keys; false if the app is not reachable. */
  connect(): Promise<boolean> {
    if (this.connected) return Promise.resolve(true);
    this.opening ??= this.open().finally(() => { this.opening = null; });
    return this.opening;
  }

  private async open(): Promise<boolean> {
    // one after the other, not all at once: Chromium holds back new sockets for seconds after
    // failed ones, so trying ports nobody listens on would slow down the one that works
    for (const port of PORTS) {
      const ws = await tryPort(port);
      if (!ws) continue;
      this.ws = ws;
      this.keys = nacl.box.keyPair();
      ws.onmessage = e => { if (this.ws === ws) this.receive(String(e.data)); };
      ws.onclose = () => this.closed(ws);
      const nonce = nacl.randomBytes(24);
      // something else may listen on the port and never answer: give the key exchange 3 seconds
      const r = await Promise.race([
        this.send({ action: 'change-public-keys', publicKey: b64(this.keys.publicKey), nonce: b64(nonce), clientID: CLIENT_ID }),
        new Promise<Reply>(res => setTimeout(() => res({ error: 'timeout', errorCode: 'timeout' }), 3000)),
      ]);
      if (r.success !== 'true' || r.nonce !== b64(inc(nonce)) || typeof r.publicKey !== 'string') {
        this.closed(ws);
        ws.close();
        continue;
      }
      this.hostKey = unb64(r.publicKey);
      // traffic keeps a Chrome MV3 service worker alive while the socket is open
      this.ping = setInterval(() => this.ws?.send(JSON.stringify({ action: 'ping' })), 20_000);
      this.onNote('connected');
      return true;
    }
    return false;
  }

  /** The socket `ws` went away; a late close of an earlier, refused socket changes nothing. */
  private closed(ws: WebSocket) {
    if (this.ws !== ws) return;
    const was = !!this.hostKey; // only a connection that worked was "closed"; a refused port is not
    clearInterval(this.ping);
    this.ws = null;
    this.hostKey = null;
    for (const w of this.waiting.splice(0)) w({ error: 'closed', errorCode: 'closed' });
    if (was) this.onNote('closed');
  }

  private receive(text: string) {
    let r: Reply;
    try { r = JSON.parse(text); } catch { return; }
    if (r.action === 'pong') return;
    if (r.action === 'database-locked' || r.action === 'database-unlocked') { this.onNote(r.action); return; }
    // the app answers requests in order
    this.waiting.shift()?.(r);
  }

  private send(msg: object): Promise<Reply> {
    return new Promise(resolve => {
      if (!this.ws) { resolve({ error: 'closed', errorCode: 'closed' }); return; }
      this.waiting.push(resolve);
      this.ws.send(JSON.stringify(msg));
    });
  }

  /** Encrypted request; returns the decrypted answer or the plain error reply. */
  async call(action: string, payload: object = {}): Promise<Reply> {
    if (!(await this.connect()) || !this.hostKey) return { error: 'offline', errorCode: 'offline' };
    const nonce = nacl.randomBytes(24);
    const message = nacl.box(utf8.encode(JSON.stringify({ action, ...payload })), nonce, this.hostKey, this.keys.secretKey);
    const r = await this.send({ action, message: b64(message), nonce: b64(nonce), clientID: CLIENT_ID });
    if (r.error || typeof r.message !== 'string' || typeof r.nonce !== 'string') return r;
    if (r.nonce !== b64(inc(nonce))) return { error: 'nonce', errorCode: 'nonce' };
    const plain = nacl.box.open(unb64(r.message), unb64(r.nonce), this.hostKey, this.keys.secretKey);
    if (!plain) return { error: 'decrypt', errorCode: 'decrypt' };
    return JSON.parse(new TextDecoder().decode(plain));
  }

  /** The app's switches for the extension; null when not connected (or an older app). */
  async settings(): Promise<Options | null> {
    const r = await this.call('akp-settings');
    return r.options && typeof r.options === 'object' ? r.options as Options : null;
  }

  /** Where we stand with the active vault: app reachable, unlocked, paired? `unlock` brings a
   *  locked app to the front: 'click' (the "Unlock" button) always, 'need' (shortcut, saving)
   *  only if the app's setting allows it. */
  async state(unlock?: 'click' | 'need'): Promise<State> {
    const h = await this.call('get-databasehash', unlock ? { triggerUnlock: 'true', ...(unlock === 'click' && { clicked: 'true' }) } : {});
    if (h.errorCode === 'offline' || h.errorCode === 'closed') return 'offline';
    if (h.errorCode === E_DB_NOT_OPENED || typeof h.hash !== 'string') return 'locked';
    const all = await pairings();
    const own = await ownKey();
    const known = all[h.hash];
    // the stored pairing first; else our key, which the app may know from another vault's "yes"
    const tries = [...(known ? [known] : []), ...(known?.idKey === own ? [] : [{ id: '', idKey: own }])];
    for (const p of tries) {
      const t = await this.call('test-associate', { id: p.id, key: p.idKey });
      if (t.success !== 'true') continue;
      if (typeof t.id === 'string' && t.id !== p.id) {
        all[h.hash] = { id: t.id, idKey: p.idKey };
        await chrome.storage.local.set({ pairings: all });
      }
      return 'ready';
    }
    return 'unpaired';
  }

  /** Asks the app to pair (a dialog there); true once the user agreed. */
  async pair(): Promise<boolean> {
    if (!this.connected && !(await this.connect())) return false;
    const idKey = await ownKey();
    const r = await this.call('associate', { key: b64(this.keys.publicKey), idKey });
    if (r.success !== 'true' || typeof r.id !== 'string' || typeof r.hash !== 'string') return false;
    const all = await pairings();
    all[r.hash] = { id: r.id, idKey };
    await chrome.storage.local.set({ pairings: all });
    return true;
  }

  /** Logins for a page; the app may ask the user first. */
  async logins(url: string): Promise<Login[] | null> {
    const r = await this.call('get-logins', { url, keys: await keys() });
    if (r.errorCode === E_NO_LOGINS) return [];
    return Array.isArray(r.entries) ? r.entries as Login[] : null;
  }

  /** How many logins fit a page, for the icon; no passwords, no question in the app. 0 if the
   *  app is too old to answer. */
  async count(url: string): Promise<number> {
    const r = await this.call('akp-count-logins', { url, keys: await keys() });
    return typeof r.count === 'number' ? r.count : 0;
  }

  /** A fresh random password from the app. */
  async generate(): Promise<string | null> {
    const r = await this.call('generate-password');
    return typeof r.password === 'string' && r.password ? r.password : null;
  }

  /** Current TOTP code of a login. */
  async totp(uuid: string): Promise<string | null> {
    const r = await this.call('get-totp', { uuid, keys: await keys() });
    return typeof r.totp === 'string' && r.totp ? r.totp : null;
  }

  /** Saves a new login (no uuid) or updates one; the app may ask first. */
  async setLogin(url: string, login: string, password: string, uuid = ''): Promise<boolean> {
    const k = await keys();
    const r = await this.call('set-login', { url, submitUrl: url, login, password, uuid, id: k[0]?.id ?? '', keys: k });
    return r.success === 'true';
  }

  /** Cards or addresses of the vault, without secrets. */
  async items(kind: 'card' | 'identity'): Promise<Record<string, string>[] | null> {
    const r = await this.call(kind === 'card' ? 'akp-get-cards' : 'akp-get-identities', { keys: await keys() });
    return Array.isArray(r.items) ? r.items as Record<string, string>[] : null;
  }

  /** One full card or address; the app asks unless this browser may read everything. */
  async item(kind: 'card' | 'identity', uuid: string, url: string): Promise<Record<string, string> | null> {
    const r = await this.call(kind === 'card' ? 'akp-get-card' : 'akp-get-identity', { uuid, url, keys: await keys() });
    return r.success === 'true' ? r as Record<string, string> : null;
  }

  /** WebAuthn through the vault: the credential JSON, or an error code inside `response`. */
  async passkey(op: 'register' | 'get', publicKey: unknown, origin: string): Promise<Reply> {
    return this.call(`passkeys-${op}`, { publicKey, origin, keys: await keys() });
  }

  /** Copies through the app: kept out of the Windows clipboard history, secrets cleared after the app's timeout. */
  async copy(text: string, secret: boolean): Promise<boolean> {
    const r = await this.call('akp-copy', { text, secret, keys: await keys() });
    return r.success === 'true';
  }

  /** Opens the app's quick search; false if the app is too old for that. */
  async search(): Promise<boolean> {
    const r = await this.call('akp-search');
    return r.success === 'true';
  }

  /** Locks the vaults in the app. */
  async lock(): Promise<boolean> {
    const r = await this.call('lock-database');
    return r.success === 'true';
  }
}

async function keys() {
  return Object.values(await pairings()).map(p => ({ id: p.id, key: p.idKey }));
}

/** This browser's key, made once. An older version had one per vault: keep using the first. */
async function ownKey(): Promise<string> {
  const s = await chrome.storage.local.get('idKey');
  if (typeof s.idKey === 'string') return s.idKey;
  const key = Object.values(await pairings())[0]?.idKey ?? b64(nacl.box.keyPair().publicKey);
  await chrome.storage.local.set({ idKey: key });
  return key;
}

async function pairings(): Promise<Record<string, Pairing>> {
  const s = await chrome.storage.local.get('pairings');
  return (s.pairings as Record<string, Pairing> | undefined) ?? {};
}

function tryPort(port: number): Promise<WebSocket | null> {
  return new Promise(resolve => {
    let ws: WebSocket;
    try { ws = new WebSocket(`ws://127.0.0.1:${port}`); } catch { resolve(null); return; }
    const t = setTimeout(() => { ws.close(); resolve(null); }, 1500);
    ws.onopen = () => { clearTimeout(t); resolve(ws); };
    ws.onerror = () => { clearTimeout(t); resolve(null); };
  });
}
