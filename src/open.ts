import { invoke } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';

// Desktop: hand URLs to the system browser. Browser preview: new tab.
const inTauri = '__TAURI_INTERNALS__' in window;
/** Our browser extension: Chrome Web Store (Chrome, Edge and other Chromium browsers) and Firefox Add-ons. */
export const EXTENSION_STORE = 'https://chromewebstore.google.com/detail/anotherkeepass/ipnohcajjdlbmlobomlpokjhdefhjahd';
export const EXTENSION_FIREFOX = 'https://addons.mozilla.org/firefox/addon/anotherkeepass-browser/';
// set from the settings ("minimize window when opening a URL")
export const openOptions = { minimize: false };
export const openExternal = async (url: string) => {
  if (!inTauri) { window.open(url, '_blank', 'noopener'); return; }
  await openUrl(url);
  if (openOptions.minimize) await invoke('window_minimize');
};
