// How the extension behaves on pages. The switches live in the app's settings (one place for
// all browsers); the background keeps the last answer in storage.local, so they also hold
// while the app is closed. Sites switched off in the popup are the extension's own.
export type Options = {
  /** button inside recognised fields */
  icon: boolean;
  /** the list opens when a field gets the focus (else only by button or shortcut) */
  autoList: boolean;
  offerSave: boolean;
  /** cards and addresses */
  cards: boolean;
  animations: boolean;
  /** after a login fill: its two-factor code goes to the clipboard */
  copyTotp: boolean;
  /** send the login form after filling it */
  submit: boolean;
};

export const DEFAULTS: Options = { icon: true, autoList: true, offerSave: true, cards: true, animations: true, copyTotp: false, submit: false };

export async function loadOptions(): Promise<Options> {
  const stored = (await chrome.storage.local.get('options')).options as Partial<Options> | undefined;
  return { ...DEFAULTS, ...stored };
}

/** Hosts where the user switched the extension off. */
export async function offSites(): Promise<string[]> {
  return ((await chrome.storage.local.get('offSites')).offSites as string[] | undefined) ?? [];
}
