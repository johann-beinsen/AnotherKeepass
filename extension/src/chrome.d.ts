// The few extension APIs this extension uses (instead of the large @types/chrome package).
// Firefox offers the same `chrome.*` namespace with promises in Manifest V3.
declare namespace chrome {
  namespace runtime {
    function sendMessage(msg: unknown): Promise<unknown>;
    function getURL(path: string): string;
    const onMessage: {
      addListener(cb: (msg: never, sender: never, reply: (r: unknown) => void) => boolean | void): void;
    };
  }
  namespace tabs {
    type Tab = { id?: number; url?: string };
    function query(q: { active?: boolean; currentWindow?: boolean }): Promise<Tab[]>;
    function sendMessage(tabId: number, msg: unknown, options?: { frameId?: number }): Promise<unknown>;
    const onRemoved: { addListener(cb: (tabId: number) => void): void };
    function get(tabId: number): Promise<Tab>;
    const onActivated: { addListener(cb: (info: { tabId: number }) => void): void };
    const onUpdated: { addListener(cb: (tabId: number, info: { url?: string; status?: string }, tab: Tab) => void): void };
  }
  namespace scripting {
    function executeScript<A extends unknown[], R>(o: { target: { tabId: number }; func: (...args: A) => R; args: A }): Promise<{ result?: R }[]>;
  }
  namespace storage {
    const local: {
      get(key: string): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
    const onChanged: { addListener(cb: (changes: Record<string, unknown>, area: string) => void): void };
  }
  namespace permissions {
    function contains(p: { origins?: string[]; permissions?: string[] }): Promise<boolean>;
    function request(p: { origins?: string[]; permissions?: string[] }): Promise<boolean>;
  }
  /** optional permission "privacy": the browser's own password manager and autofill */
  namespace privacy {
    type Setting = {
      get(d: object): Promise<{ value: boolean; levelOfControl: string }>;
      set(d: { value: boolean }): Promise<void>;
      clear(d: object): Promise<void>;
    };
    const services: { passwordSavingEnabled?: Setting; autofillAddressEnabled?: Setting; autofillCreditCardEnabled?: Setting } | undefined;
  }
  namespace commands {
    const onCommand: { addListener(cb: (command: string) => void): void };
  }
  namespace action {
    function openPopup(): Promise<void>;
    function setBadgeText(d: { tabId?: number; text: string }): Promise<void>;
    function setBadgeBackgroundColor(d: { color: string }): Promise<void>;
    function setBadgeTextColor(d: { color: string }): Promise<void>;
  }
  namespace i18n {
    function getMessage(key: string): string;
    function getUILanguage(): string;
  }
}
