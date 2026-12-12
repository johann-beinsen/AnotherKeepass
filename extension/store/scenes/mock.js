// Stand-in for the extension APIs, so the real inline.js and popup.js run on the scene pages
// (scripts/store-images.mjs). Messages come from the extension's own _locales; the background
// answers with made-up demo data.
(() => {
  const q = new URLSearchParams(location.search);
  const lang = q.get('lang') || 'en';
  const xhr = new XMLHttpRequest(); // synchronous on purpose: the scripts read messages at once
  xhr.open('GET', `/extension/_locales/${lang}/messages.json`, false);
  xhr.send();
  const messages = JSON.parse(xhr.responseText);
  const de = lang === 'de';
  const LISTS = {
    login: [
      { uuid: 'u1', title: 'Fernwood', sub: 'alex.morgan@example.org' },
      { uuid: 'u2', title: de ? 'Fernwood Arbeit' : 'Fernwood work', sub: 'a.morgan@work.example' },
    ],
    new: [{ uuid: 'generated', title: messages.useStrong.message, sub: 'tV7#qL2m!xR9pW4z' }],
    card: [
      { uuid: 'c1', title: 'Visa', sub: '•••• 4242 · 09/29' },
      { uuid: 'c2', title: 'Mastercard', sub: '•••• 5100 · 02/28' },
    ],
    identity: [{ uuid: 'i1', title: de ? 'Zuhause' : 'Home', sub: de ? 'Alex Morgan · Musterstadt' : 'Alex Morgan · Springfield' }],
    otp: [{ uuid: 'u1', title: 'Fernwood', sub: 'alex.morgan@example.org' }],
  };
  window.chrome = {
    i18n: { getMessage: k => messages[k]?.message ?? '', getUILanguage: () => lang },
    runtime: {
      getURL: p => '/' + p,
      sendMessage: async msg => {
        switch (msg.type) {
          case 'list': return { state: 'ready', items: LISTS[msg.kind] ?? [] };
          case 'pending': return q.get('save') ? { host: 'fernwood.example', username: 'alex.morgan@example.org', update: false } : null;
          case 'state': return 'ready';
          case 'logins': return [
            { name: 'Fernwood', login: 'alex.morgan@example.org', password: 'x', uuid: 'u1', totp: 'x' },
            { name: de ? 'Fernwood Arbeit' : 'Fernwood work', login: 'a.morgan@work.example', password: 'x', uuid: 'u2' },
          ];
          case 'pick': return msg.kind === 'card' ? { holder: 'Alex Morgan', number: '4242424242424242', month: '09', year: '2029', cvc: '123' }
            : msg.kind === 'login' ? { login: LISTS.login[0].sub, password: 'demo-password' } : null;
          case 'neverSave': return [];
          case 'offSites': return [];
          case 'site': return { off: q.has('off') };
          case 'capture': (window.captured ??= []).push(msg); return null;
          default: return null;
        }
      },
      onMessage: { addListener() {} },
    },
    tabs: { query: async () => [{ id: 1, url: 'https://fernwood.example/login' }] },
    permissions: { contains: async () => true, request: async () => true },
    // ?opt={"icon":false} overrides the app's switches
    storage: {
      local: { get: async () => ({ options: JSON.parse(q.get('opt') || '{}') }), set: async () => {} },
      onChanged: { addListener() {} },
    },
  };
})();
