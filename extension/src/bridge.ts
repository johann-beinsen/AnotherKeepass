// Content script (isolated world, top frame, document start): carries WebAuthn requests from
// passkeys.ts (page world) to the background and the answers back. The page could post the
// same messages itself; that gives it nothing it could not get from navigator.credentials,
// because the background takes the origin from the browser and the app asks the user.
(() => {
  window.addEventListener('message', async e => {
    if (e.source !== window || e.origin !== location.origin) return;
    const d = e.data as { akp?: string; id?: string; op?: string; publicKey?: unknown } | null;
    if (d?.akp !== 'passkey-req' || typeof d.id !== 'string' || (d.op !== 'register' && d.op !== 'get')) return;
    // tells passkeys.ts that someone is listening (after an update of the extension the old
    // content script of an open tab is cut off, and the page must not wait for it forever)
    window.postMessage({ akp: 'passkey-ack', id: d.id }, location.origin);
    let r: object = { fallback: true };
    try {
      if ((await chrome.storage.local.get('passkeys')).passkeys !== false) {
        r = (await chrome.runtime.sendMessage({ type: 'passkey', op: d.op, publicKey: d.publicKey })) as object ?? r;
      }
    } catch { /* extension reloaded or app gone: the browser's own dialog takes over */ }
    window.postMessage({ akp: 'passkey-res', id: d.id, ...r }, location.origin);
  });
})();
