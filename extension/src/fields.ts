// Which inputs of a page are what: login, new password, one-time code, card, address.
// Decided per form (or for all inputs outside forms together), because one field alone is
// ambiguous ("name", "code", "email"). The autocomplete attribute wins; names, ids,
// placeholders and labels in English, German, French and Spanish come next.

export type Group = 'login' | 'new' | 'otp' | 'card' | 'identity';
export type Hit = { group: Group; role: string };
export type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const TEXT = ['text', 'email', 'tel', 'number', 'search', ''];

const CARD_AC: Record<string, string> = {
  'cc-name': 'name', 'cc-given-name': 'given', 'cc-family-name': 'family', 'cc-number': 'number',
  'cc-exp': 'exp', 'cc-exp-month': 'expMonth', 'cc-exp-year': 'expYear', 'cc-csc': 'cvc',
};
const ID_AC: Record<string, string> = {
  'name': 'name', 'given-name': 'given', 'additional-name': 'middle', 'family-name': 'family', 'email': 'email',
  'tel': 'phone', 'tel-national': 'phone', 'organization': 'company', 'street-address': 'street', 'address-line1': 'street',
  'address-line2': 'line2', 'postal-code': 'postal', 'address-level2': 'city', 'address-level1': 'state',
  'country': 'country', 'country-name': 'country', 'bday': 'birthday', 'bday-day': 'bdayDay', 'bday-month': 'bdayMonth',
  'bday-year': 'bdayYear',
};
// order matters: the first match wins
const CARD_HINTS: [string, RegExp][] = [
  ['cvc', /cvc|cvv|csc|cvn|security.?code|pr(ü|ue)f(nummer|ziffer)|sicherheitscode|c(ó|o)digo.?de.?seguridad|cryptogramme/],
  ['exp', /\bmm\s*\/\s*(yy|jj|aa)/], // one field "MM/YY", before the month rule below sees "mm"
  ['expMonth', /(exp|ablauf|valid|venc|g(ü|ue)ltig).{0,12}(month|monat|mes|mois|\bmm\b)|cc.?month|card.?month/],
  ['expYear', /(exp|ablauf|valid|venc|g(ü|ue)ltig).{0,12}(year|jahr|a(ñ|n)o|ann(é|e)e|\byy|\bjj)|cc.?year|card.?year/],
  ['exp', /expir|exp.?date|ablauf|g(ü|ue)ltig|valid.?(thru|until)|vencimiento|mm.?\/.?(yy|jj|aa)|cc.?exp/],
  ['name', /(card|karten|cc).?(holder|inhaber|name|owner)|name.?on.?card|titular|titulaire|nom.?sur.?la.?carte/],
  ['number', /card.?(num|no\b)|cc.?num|kartennummer|cardnumber|ccnumber|n(ú|u)mero.?de.?tarjeta|num(é|e)ro.?de.?carte|credit.?card|kreditkarte/],
];
const ID_HINTS: [string, RegExp][] = [
  ['email', /e.?mail|courriel|correo/],
  ['birthday', /birth|geburt|naissance|nacimiento|\bdob\b|bday/],
  ['given', /first.?name|given.?name|\bfname|vorname|pr(é|e)nom|\bnombre\b(?!.{0,4}(de.?usuario|completo))/],
  ['family', /last.?name|family.?name|surname|\blname|nachname|familienname|apellido|nom.?de.?famille/],
  ['name', /full.?name|your.?name|vollst(ä|ae)ndiger.?name|nom.?complet|nombre.?completo/],
  ['company', /company|firma|organi[sz]ation|unternehmen|empresa|entreprise|soci(é|e)t(é|e)/],
  // "Straße und Hausnummer", "street and number": one field for both, not the house number alone
  ['street', /(stra(ß|ss)e|street|rue|calle).{0,8}(und|and|&|\+|\/|et|y).{0,6}(haus|house|nr|no|num|n(ú|u)mero)/],
  ['houseNo', /house.?(no|num)|hausn|haus.?nr|\bhnr\b|street.?number|n(ú|u)mero.?de.?casa/],
  ['line2', /address.?(line)?.?2|addr.?2|adresszusatz|zusatz|apartment|suite|\bapt\b|c\/o/],
  ['postal', /\bzip|postal|post.?code|\bplz\b|postleitzahl|c(ó|o)digo.?postal|code.?postal/],
  ['city', /city|town|\bort\b|stadt|wohnort|ville|ciudad|localit/],
  ['state', /\bstate\b|province|bundesland|provincia|county/],
  ['country', /country|\bland\b|pays|\bpa(í|i)s\b|nation/],
  ['street', /street|stra(ß|ss)e|address.?(line)?.?1|\baddr|adresse|anschrift|direcci(ó|o)n|\brue\b|\baddress\b/],
  ['phone', /phone|telefon|\btel\b|mobil|handy|t(é|e)l(é|e)phone|tel(é|e)fono|m(ó|o)vil/],
];
const USERNAME = /user|login|mail|account|ident|benutzer|anmeld|konto|utilisateur|usuario/;
const OTP = /otp|totp|2fa|mfa|one.?time|verification|verif|auth.?code|einmal|best(ä|ae)tigung|\bcode\b|\btoken\b|c(ó|o)digo|tan\b/;
// short "code" fields that are no one-time codes
const NOT_OTP = /zip|postal|post.?code|\bplz\b|promo|coupon|voucher|gutschein|rabatt|discount|gift|geschenk|captcha|cvc|cvv|csc|security.?code|sicherheitscode|country|area.?code|vorwahl|\bblz\b|iban|\bbic\b|swift|sort.?code/;
// the current password in a change-password form
const CURRENT = /\b(current|old|alt|altes|bisherige[sn]?|aktuelle[sn]?|actuel|ancien|actual|anterior)\b/;

export function visible(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  if (r.width < 8 || r.height < 8) return false;
  // also hidden by an ancestor: opacity 0, visibility hidden, content-visibility
  if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true })) return false;
  const s = getComputedStyle(el);
  return s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
}
export const usable = (el: Control) => !el.disabled && !(el as HTMLInputElement).readOnly && visible(el);

/** The opacity a person sees: the element's own times all of its ancestors' (across shadow roots). */
export function opacity(el: Element): number {
  let o = 1;
  for (let e: Element | null = el; e && o > 0; e = e.parentElement ?? ((e.getRootNode() as ShadowRoot).host ?? null)) {
    o *= parseFloat(getComputedStyle(e).opacity) || 0;
  }
  return o;
}

/** Something else lies on top of the field where it is on screen (`own`: our own button layer). */
export function covered(el: Element, own?: Element): boolean {
  const r = el.getBoundingClientRect();
  const y = r.top + r.height / 2;
  const inset = Math.min(8, r.width / 4);
  const xs = [r.left + r.width / 2, r.left + inset, r.right - inset].filter(x => x >= 0 && x < innerWidth && y >= 0 && y < innerHeight);
  if (!xs.length) return false; // scrolled away: nothing to tell
  const labels = Array.from((el as HTMLInputElement).labels ?? []);
  return !xs.some(x => {
    // the topmost element there, looking through our own layer (its button sits inside the field)
    const h = document.elementsFromPoint(x, y).find(e => e !== own);
    return !h || h === el || el.contains(h) || h.contains(el) || labels.some(l => l.contains(h));
  });
}

/** May a secret go into this field? Usable, clearly visible and not hidden under something else.
 *  Pages that hide a form and trick a click into the list (clickjacking) fail here. */
export const exposed = (el: Control, own?: Element) => usable(el) && opacity(el) >= 0.5 && !covered(el, own);

/** Everything a person would read as the field's name, lower case. */
function hint(el: Control): string {
  const label = el.labels?.[0]?.textContent ?? '';
  const by = el.getAttribute('aria-labelledby')?.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? '').join(' ') ?? '';
  return [el.name, el.id, el.getAttribute('placeholder'), el.getAttribute('aria-label'), label, by, el.getAttribute('data-testid')]
    .filter(Boolean).join(' ').toLowerCase().replace(/[_-]/g, ' ');
}
const acTokens = (el: Control) => (el.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
const acFrom = (el: Control, table: Record<string, string>) => acTokens(el).map(t => table[t]).find(Boolean);
const match = (h: string, table: [string, RegExp][]) => table.find(([, re]) => re.test(h))?.[0];
const isText = (el: Control) => el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && TEXT.includes(el.type));

/** All usable controls, grouped by form (inputs outside any form share one group). */
function scopes(root: Document): Control[][] {
  const all = Array.from(root.querySelectorAll<Control>('input, select, textarea')).filter(el =>
    !(el instanceof HTMLInputElement && ['hidden', 'submit', 'button', 'checkbox', 'radio', 'file', 'image', 'reset', 'range', 'color'].includes(el.type))
    && usable(el));
  const by = new Map<HTMLFormElement | null, Control[]>();
  for (const el of all) {
    const f = el.form;
    by.set(f, [...(by.get(f) ?? []), el]);
  }
  return [...by.values()];
}

/** Every recognised field of the page. */
export function classify(root: Document = document): Map<Control, Hit> {
  const out = new Map<Control, Hit>();
  for (const list of scopes(root)) classifyScope(list, out);
  return out;
}

function classifyScope(list: Control[], out: Map<Control, Hit>) {
  const inputs = list.filter((el): el is HTMLInputElement => el instanceof HTMLInputElement);
  const hints = new Map(list.map(el => [el, hint(el)]));

  // cards: autocomplete always; names only when the form also has a card number
  const card = new Map<Control, string>();
  for (const el of list) {
    const role = acFrom(el, CARD_AC) ?? (isText(el) || el instanceof HTMLInputElement ? match(hints.get(el)!, CARD_HINTS) : undefined);
    // a password-type field is a card field only as the CVC (often masked)
    if (el instanceof HTMLInputElement && el.type === 'password' && role !== 'cvc') continue;
    if (role) card.set(el, role);
  }
  const hasNumber = [...card.values()].includes('number');
  for (const [el, role] of card) {
    if (hasNumber || acFrom(el, CARD_AC)) out.set(el, { group: 'card', role });
  }

  // passwords: login (also the current one when changing it) or new (sign-up, change)
  const passwords = inputs.filter(i => i.type === 'password' && !out.has(i) && card.get(i) !== 'cvc');
  const groupOf = (i: HTMLInputElement, n: number): Group => {
    const ac = acTokens(i);
    if (ac.includes('new-password')) return 'new';
    if (ac.includes('current-password') || passwords.length < 2 || CURRENT.test(hints.get(i)!)) return 'login';
    return passwords.length === 3 && n === 0 ? 'login' : 'new'; // current, new, repeat
  };
  if (passwords.length) {
    const groups = passwords.map(groupOf);
    passwords.forEach((p, n) => out.set(p, { group: groups[n], role: 'password' }));
    const first = passwords[0];
    const user = list.slice(0, list.indexOf(first)).filter(el => el instanceof HTMLInputElement && ['text', 'email', 'tel', ''].includes(el.type) && !out.has(el)).pop();
    // sign-up forms: the user name is only read when saving, no list there
    if (user) out.set(user, { group: groups[0], role: 'username' });
    return; // a login or sign-up form has no address fields worth filling
  }

  // one-time codes: one field, or a row of one-digit fields
  const digits = inputs.filter(i => i.maxLength === 1 && TEXT.includes(i.type) && !out.has(i));
  if (digits.length >= 4 && digits.length <= 8) {
    for (const d of digits) out.set(d, { group: 'otp', role: 'digit' });
    return;
  }
  for (const i of inputs) {
    if (out.has(i) || !TEXT.includes(i.type)) continue;
    const ac = acTokens(i);
    const short = (i.maxLength >= 4 && i.maxLength <= 10) || /numeric|tel/.test(i.inputMode) || i.type === 'tel' || i.type === 'number';
    const h = hints.get(i)!;
    if (ac.includes('one-time-code') || (OTP.test(h) && short && !USERNAME.test(h) && !NOT_OTP.test(h) && !/postal-code|cc-/.test(ac.join(' ')))) {
      out.set(i, { group: 'otp', role: 'code' });
      return;
    }
  }

  // addresses: at least three recognised fields, or two by autocomplete
  const id = new Map<Control, string>();
  let byAc = 0;
  for (const el of list) {
    if (out.has(el)) continue;
    const ac = acFrom(el, ID_AC);
    let role = ac;
    if (!role && el instanceof HTMLInputElement && el.type === 'email') role = 'email';
    if (!role && el instanceof HTMLInputElement && el.type === 'tel') role = 'phone';
    if (!role && el instanceof HTMLInputElement && el.type === 'date' && /birth|geburt|naissance|nacimiento|bday/.test(hints.get(el)!)) role = 'birthday';
    if (!role && isText(el)) role = match(hints.get(el)!, ID_HINTS);
    if (!role && el.getAttribute('name') === 'name') role = 'name';
    if (role) { id.set(el, role); if (ac) byAc++; }
  }
  const strong = [...id.values()].filter(r => r !== 'email' && r !== 'phone').length;
  if (strong >= 3 || (byAc >= 2 && strong >= 1)) {
    for (const [el, role] of id) out.set(el, { group: 'identity', role });
    return;
  }

  // first step of a two-step login: only a user name field
  for (const i of inputs) {
    if (out.has(i) || !['text', 'email', 'tel', ''].includes(i.type)) continue;
    const ac = acTokens(i).join(' ');
    const h = hints.get(i)!;
    if (/username|email|webauthn/.test(ac) || (!/off|one-time-code|search/.test(ac) && i.type !== 'tel' && USERNAME.test(h) && !/search|suche|query/.test(h))) {
      out.set(i, { group: 'login', role: 'username' });
    }
  }
}

/** The recognised fields that belong together with this one (same form, or all form-less ones). */
export function siblings(el: Control, hits: Map<Control, Hit>, group: Group): [Control, string][] {
  return [...hits].filter(([c, h]) => h.group === group && c.form === el.form).map(([c, h]) => [c, h.role]);
}

// ---------------------------------------------------------------- filling

/** Sets a value the way typing would: native setter, then input and change events. */
let onFilled: ((el: Control) => void) | undefined;
/** `cb` is told about each field that got a value (the content script lets it glow softly). */
export const watchFilled = (cb: (el: Control) => void) => { onFilled = cb; };

export function setValue(el: Control, value: string) {
  if (el instanceof HTMLSelectElement) {
    if (!value) return;
    el.focus();
    el.value = value;
  } else {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    el.focus();
    if (setter) setter.call(el, value); else el.value = value;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.blur?.();
  if (value) onFilled?.(el);
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');

/** The option of a select whose value or text fits one of these spellings; '' if none. */
export function option(sel: HTMLSelectElement, ...wanted: string[]): string {
  const w = wanted.filter(Boolean).map(norm);
  const opts = Array.from(sel.options).filter(o => !o.disabled);
  const hit = opts.find(o => w.includes(norm(o.value)) || w.includes(norm(o.text)))
    ?? opts.find(o => w.some(x => x.length >= 3 && norm(o.text).startsWith(x)));
  return hit?.value ?? '';
}

const LANGS = ['en', 'de', 'fr', 'es', document.documentElement.lang || navigator.language];
/** Month spellings: "3", "03", "March", "Mar", "März", "mars", "marzo". */
export function monthNames(m: number): string[] {
  const d = new Date(2000, m - 1, 1);
  const names = LANGS.flatMap(l => {
    try {
      return [new Intl.DateTimeFormat(l, { month: 'long' }).format(d), new Intl.DateTimeFormat(l, { month: 'short' }).format(d)];
    } catch { return []; }
  });
  return [String(m), String(m).padStart(2, '0'), ...names];
}

let regionNames: Intl.DisplayNames[] | undefined;
/** ISO code and names in several languages for a stored country ("Deutschland", "DE", "Germany"). */
export function countryNames(stored: string): string[] {
  const s = norm(stored);
  if (!s) return [];
  regionNames ??= LANGS.flatMap(l => { try { return [new Intl.DisplayNames([l], { type: 'region' })]; } catch { return []; } });
  const names = (code: string) => regionNames!.map(d => { try { return d.of(code) ?? ''; } catch { return ''; } });
  const A = 65;
  for (let i = 0; i < 26; i++) {
    for (let j = 0; j < 26; j++) {
      const code = String.fromCharCode(A + i, A + j);
      const n = names(code);
      if (n.every(x => !x || x === code)) continue;
      if (norm(code) === s || n.some(x => norm(x) === s)) return [code, code.toLowerCase(), ...n];
    }
  }
  return [stored];
}

/** Date in the format the field shows: ISO for type=date, else from the placeholder (TT.MM.JJJJ, MM/DD/YYYY…). */
export function formatDate(el: Control, iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const [, y, mo, d] = m;
  if (el instanceof HTMLInputElement && el.type === 'date') return `${y}-${mo}-${d}`;
  const ph = (el.getAttribute('placeholder') ?? '').toLowerCase();
  const sep = /[./-]/.exec(ph)?.[0] ?? (document.documentElement.lang.startsWith('en') ? '/' : '.');
  if (/^(mm)/.test(ph) || (!ph && /^en-us/i.test(document.documentElement.lang))) return [mo, d, y].join(sep);
  if (/^(yyyy|jjjj|aaaa)/.test(ph)) return [y, mo, d].join(sep);
  return [d, mo, y].join(sep);
}

/** "Lindenweg 4a" → ["Lindenweg", "4a"]; for forms with a separate house number field. */
export function splitStreet(street: string): [string, string] {
  const m = /^(.*?)[\s,]+(\d+\s*[a-zA-Z]?(?:\s*[-/]\s*\d+\s*[a-zA-Z]?)?)$/.exec(street.trim());
  if (m) return [m[1], m[2]];
  const front = /^(\d+\s*[a-zA-Z]?)[\s,]+(.*)$/.exec(street.trim()); // "4 Main Street"
  return front ? [front[2], front[1]] : [street, ''];
}
