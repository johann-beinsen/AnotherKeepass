// Content script (isolated world, top frame, document start): carries WebAuthn requests from
// passkeys.ts (page world) to the background and the answers back. The page could post the
// same messages itself; that gives it nothing it could not get from navigator.credentials,
// because the background takes the origin from the browser and the app asks the user.
(() => {
  window.addEventListener('message', async e => {
    if (e.source !== window || e.origin !== location.origin) return;
    const d = e.data as { akp?: string; id?: string; op?: string; publicKey?: unknown } | null;
    if (d?.akp !== 'passkey-req' || typeof d.id !== 'string' || (d.op !== 'register' && d.op !== 'get')) return;
    const on = (await chrome.storage.local.get('passkeys')).passkeys !== false;
    let r: object = { fallback: true };
    if (on) {
      try { r = (await chrome.runtime.sendMessage({ type: 'passkey', op: d.op, publicKey: d.publicKey })) as object ?? r; } catch { /* fall back */ }
    }
    window.postMessage({ akp: 'passkey-res', id: d.id, ...r }, location.origin);
  });
})();
