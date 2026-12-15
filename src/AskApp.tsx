// The question window (?ask=1): what the browser extension needs confirmed (new connection, access
// to logins, passkeys, cards) in a small window on the screen the mouse is on, so the main window
// need not come to the front. Esc says no; the window closes when nothing is waiting.
import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { applyLook } from './schemes';
import { backend, type BrowserAsk } from './backend';
import { BrowserAskDialog } from './Dialogs';
import { strings, type Lang } from './i18n';

const SETTINGS_KEY = 'anotherkeepass.settings';
const readSettings = () => {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}'); } catch { return {}; }
};

export default function AskApp() {
  const [asks, setAsks] = useState<BrowserAsk[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const t = strings[(readSettings().lang ?? 'en') as Lang];
  const ask = asks[0] ?? null;
  const fitted = useRef(0);

  useEffect(() => {
    applyLook(readSettings());
    document.documentElement.classList.add('ask-mode');
    backend.vaultsListing().then(v => setNames(Object.fromEntries(v.map(x => [x.id, x.name])))).catch(() => {});
    const add = (a: BrowserAsk) => setAsks(q => (q.some(x => x.id === a.id) ? q : [...q, a]));
    // what came in before the window had loaded; nothing = already answered, nothing to show
    invoke<BrowserAsk[]>('browser_asks_pending').then(list => {
      if (list.length) list.forEach(add); else invoke('ask_close');
    }).catch(() => {});
    const offNew = backend.on<BrowserAsk>('akp-ask-new', add);
    // nobody answered within two minutes: Rust gave up, so the question goes too
    const offGone = backend.on<number>('akp-browser-ask-gone', id => setAsks(q => q.filter(a => a.id !== id)));
    return () => { offNew(); offGone(); };
  }, []);

  // the window is as high as the question
  useEffect(() => {
    if (!ask) return;
    const dialog = document.querySelector<HTMLElement>('.browser-ask');
    if (!dialog) return;
    const fit = () => {
      const h = Math.ceil(dialog.getBoundingClientRect().height) + 32;
      if (Math.abs(h - fitted.current) > 2) { fitted.current = h; invoke('ask_fit', { height: h }).catch(() => {}); }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(dialog);
    return () => ro.disconnect();
  }, [ask?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ask) return null;
  return (
    <BrowserAskDialog key={ask.id} t={t} ask={ask} vaultName={id => names[id] ?? id}
      onAnswer={answer => {
        backend.browserAnswer(ask.id, answer).catch(() => {});
        setAsks(q => q.filter(a => a.id !== ask.id));
      }} />
  );
}
