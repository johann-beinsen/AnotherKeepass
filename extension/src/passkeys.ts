// Runs in the page's own world (manifest "world": "MAIN") before the page's scripts: wraps
// navigator.credentials.create/get so passkeys can come from the vault. Talks to bridge.ts
// with window.postMessage. Anything the vault cannot answer (locked, no passkey, cancelled,
// conditional autofill UI) goes on to the browser's own WebAuthn, so security keys and phones
// keep working. This file has no access to extension APIs.
(() => {
  const creds = navigator.credentials;
  if (!creds || typeof PublicKeyCredential === 'undefined') return;
  const browserCreate = creds.create.bind(creds);
  const browserGet = creds.get.bind(creds);
  const E_EXCLUDED = 21;

  const b64u = (data: ArrayBuffer | ArrayBufferView) => {
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const unb64u = (s: string) => {
    const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
    return Uint8Array.from(b, c => c.charCodeAt(0)).buffer;
  };
  /** Options as JSON: buffers become base64url, like the WebAuthn JSON forms. */
  const plain = (v: unknown): unknown => {
    if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return b64u(v as ArrayBuffer);
    if (Array.isArray(v)) return v.map(plain);
    if (v && typeof v === 'object' && !(v instanceof AbortSignal)) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, plain(x)]));
    }
    return v;
  };

  let n = 0;
  type Answer = { response?: Record<string, unknown>; fallback?: boolean };
  /** Asks the vault through bridge.ts. Falls back when nobody answers (extension updated or
   *  turned off while the tab was open); rejects when the page aborts the request. */
  function ask(op: 'register' | 'get', publicKey: unknown, signal?: AbortSignal | null): Promise<Answer> {
    const id = `${Date.now()}-${++n}-${Math.random().toString(36).slice(2)}`;
    return new Promise((resolve, reject) => {
      const done = () => {
        removeEventListener('message', on);
        signal?.removeEventListener('abort', abort);
        clearTimeout(noBridge);
      };
      const on = (e: MessageEvent) => {
        if (e.source !== window || e.data?.id !== id) return;
        if (e.data.akp === 'passkey-ack') { clearTimeout(noBridge); return; }
        if (e.data.akp !== 'passkey-res') return;
        done();
        resolve(e.data);
      };
      const abort = () => { done(); reject(new DOMException('The operation was aborted.', 'AbortError')); };
      const noBridge = setTimeout(() => { done(); resolve({ fallback: true }); }, 1500);
      addEventListener('message', on);
      signal?.addEventListener('abort', abort);
      postMessage({ akp: 'passkey-req', id, op, publicKey }, location.origin);
    });
  }

  type Res = Record<string, string | number | undefined> & { clientExtensionResults?: object };
  function credential(c: Record<string, unknown>, kind: 'create' | 'get'): PublicKeyCredential {
    const id = c.id as string;
    const r = c.response as Res;
    const json = { ...r } as Record<string, unknown>;
    delete json.clientExtensionResults;
    const response = kind === 'create'
      ? {
        clientDataJSON: unb64u(r.clientDataJSON as string),
        attestationObject: unb64u(r.attestationObject as string),
        getAuthenticatorData: () => unb64u(r.authenticatorData as string),
        getPublicKey: () => (r.publicKey ? unb64u(r.publicKey as string) : null),
        getPublicKeyAlgorithm: () => r.publicKeyAlgorithm as number,
        getTransports: () => ['internal', 'hybrid'],
        toJSON: () => ({ ...json, transports: ['internal', 'hybrid'] }),
      }
      : {
        clientDataJSON: unb64u(r.clientDataJSON as string),
        authenticatorData: unb64u(r.authenticatorData as string),
        signature: unb64u(r.signature as string),
        userHandle: r.userHandle ? unb64u(r.userHandle as string) : null,
        toJSON: () => json,
      };
    Object.setPrototypeOf(response, (kind === 'create' ? AuthenticatorAttestationResponse : AuthenticatorAssertionResponse).prototype);
    const attachment = (c.authenticatorAttachment as string) ?? 'platform';
    const cred = {
      id, rawId: unb64u(id), type: 'public-key', authenticatorAttachment: attachment, response,
      getClientExtensionResults: () => ({}),
      toJSON: () => ({ id, rawId: id, type: 'public-key', authenticatorAttachment: attachment, response: response.toJSON(), clientExtensionResults: {} }),
    };
    Object.setPrototypeOf(cred, PublicKeyCredential.prototype);
    return cred as unknown as PublicKeyCredential;
  }

  const aborted = (o?: CredentialCreationOptions | CredentialRequestOptions) => {
    if (o?.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
  };

  creds.create = async function (options?: CredentialCreationOptions) {
    if (!options?.publicKey) return browserCreate(options);
    aborted(options);
    const r = await ask('register', plain(options.publicKey), options.signal);
    aborted(options);
    const res = r.response;
    if (res && typeof res.id === 'string') return credential(res, 'create');
    if (res && res.errorCode === E_EXCLUDED) throw new DOMException('A passkey for this account is already saved.', 'InvalidStateError');
    return browserCreate(options);
  };
  creds.get = async function (options?: CredentialRequestOptions) {
    // conditional mediation is the browser's autofill UI: leave it to the browser
    if (!options?.publicKey || options.mediation === 'conditional') return browserGet(options);
    aborted(options);
    const r = await ask('get', plain(options.publicKey), options.signal);
    aborted(options);
    const res = r.response;
    if (res && typeof res.id === 'string') return credential(res, 'get');
    return browserGet(options);
  };
})();
