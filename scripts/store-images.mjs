// Makes the store images of the browser extension (extension/store/images): screenshots in
// 1280×800 and the 440×280 promo tile, in English and German. The real inline.js and popup.js
// run on a made-up website with demo data (extension/store/scenes). Needs a Chromium browser
// (Edge, Chrome, Helium or EDGE=…) and the built extension:
//   npm run extension && node scripts/store-images.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(repo, 'extension', 'store', 'images');
if (!existsSync(join(repo, 'extension', 'dist', 'chrome', 'inline.js'))) throw new Error('build the extension first: npm run extension');
const local = process.env.LOCALAPPDATA ?? '';
const EDGE = process.env.EDGE ?? [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  `${local}/Google/Chrome/Application/chrome.exe`,
  `${local}/imput/Helium/Application/chrome.exe`,
  '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(existsSync);
if (!EDGE) throw new Error('no Chromium browser found; set EDGE=path/to/browser');

// files of this repository on http://127.0.0.1:<port>/ (the scenes load the built extension)
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
  const path = normalize(join(repo, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!path.startsWith(repo) || !existsSync(path)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(readFileSync(path));
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/extension/store/scenes`;

const port = 9334;
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'akp-store-'))}`, '--hide-scrollbars', 'about:blank']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let targets = [];
for (let i = 0; i < 50 && !targets.some(t => t.type === 'page'); i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); } catch { await sleep(200); }
}
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', e => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); pending.delete(m.id); });
const cdp = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, m => m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result)); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async expr => (await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;

const size = (width, height) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
const open = async url => { await cdp('Page.navigate', { url }); await sleep(900); await js('document.fonts.ready.then(() => true)'); };
const png = async clip => 'data:image/png;base64,' + (await cdp('Page.captureScreenshot', { format: 'png', ...(clip && { clip: { ...clip, scale: 1 } }) })).data;
const save = (name, dataUrl) => { writeFileSync(join(OUT, name), Buffer.from(dataUrl.split(',')[1], 'base64')); console.log('saved', name); };

await cdp('Page.enable');
await cdp('Emulation.setFocusEmulationEnabled', { enabled: true }); // focus events as in a visible window
await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });

// scene → field to focus, so the list opens as it does for a user
const SCENES = [['login', '#user'], ['signup', '#new'], ['save', null], ['card', '#cc'], ['popup', null]];
for (const lang of ['en', 'de']) {
  mkdirSync(join(OUT, lang), { recursive: true });
  for (const [i, [scene, focus]] of SCENES.entries()) {
    await size(1120, 594);
    await open(`${base}/page.html?scene=${scene === 'popup' ? 'login' : scene}&lang=${lang}${scene === 'save' ? '&save=1' : ''}`);
    if (focus) { await js(`document.querySelector('${focus}').focus()`); await sleep(900); }
    const shots = { page: await png() };
    if (scene === 'popup') {
      await size(320, 600);
      await open(`${base}/popup.html?lang=${lang}`);
      const height = await js('document.body.scrollHeight');
      shots.popup = await png({ x: 0, y: 0, width: 320, height });
    }
    await size(1280, 800);
    await open(`${base}/frame.html?scene=${scene}&lang=${lang}`);
    await js(`setShots(${JSON.stringify(shots)})`);
    await sleep(200);
    save(join(lang, `${i + 1}-${scene}.png`), await png());
  }
  await size(440, 280);
  await open(`${base}/frame.html?scene=tile&lang=${lang}`);
  save(join(lang, 'promo-440x280.png'), await png());
}

ws.close(); edge.kill(); server.close();
