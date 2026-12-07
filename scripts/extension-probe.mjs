// Manual check against a running app:  node scripts/extension-probe.mjs [port]
// Like the extension: open ws://127.0.0.1:<port> with an extension Origin, exchange keys,
// ask for the database hash. Also checks that a web origin is refused.
import nacl from 'tweetnacl';
const port = Number(process.argv[2] || 47811);
const b64 = u => Buffer.from(u).toString('base64');
const open = origin => new Promise(res => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { origin } });
  ws.onopen = () => res(ws); ws.onerror = () => res(null);
});
const web = await open('https://evil.example');
console.log('web origin:', web ? 'ACCEPTED (bad)' : 'refused');
const ws = await open('moz-extension://3f1c2b9e-1d2a-4c5b-9e8f-0a1b2c3d4e5f');
if (!ws) { console.log('extension origin: refused (bad)'); process.exit(1); }
const next = () => new Promise(r => { ws.onmessage = e => r(JSON.parse(e.data)); });
const kp = nacl.box.keyPair();
ws.send(JSON.stringify({ action: 'change-public-keys', publicKey: b64(kp.publicKey), nonce: b64(nacl.randomBytes(24)), clientID: 'probe' }));
const r = await next(); console.log('change-public-keys:', r.success);
const host = new Uint8Array(Buffer.from(r.publicKey, 'base64'));
const nonce = nacl.randomBytes(24);
ws.send(JSON.stringify({ action: 'get-databasehash', message: b64(nacl.box(Buffer.from(JSON.stringify({ action: 'get-databasehash' })), nonce, host, kp.secretKey)), nonce: b64(nonce), clientID: 'probe' }));
console.log('get-databasehash:', JSON.stringify(await next()));
ws.send(JSON.stringify({ action: 'ping' })); console.log('ping:', JSON.stringify(await next()));
process.exit(0);
