// Fills a recognised group of fields (fields.ts) with one picked item.
import { type Control, type Hit, countryNames, formatDate, monthNames, option, setValue, siblings, splitStreet } from './fields';

export type LoginData = { login: string; password: string };
export type CardData = Record<'holder' | 'number' | 'month' | 'year' | 'cvc', string>;
export type IdentityData = Record<'given' | 'middle' | 'family' | 'name' | 'email' | 'phone' | 'company' | 'street' | 'line2'
  | 'postal' | 'city' | 'state' | 'country' | 'birthday', string>;

/** User name and password around the field that was picked from. */
export function fillLogin(from: Control, hits: Map<Control, Hit>, l: LoginData) {
  const group = siblings(from, hits, 'login');
  const user = group.find(([, r]) => r === 'username')?.[0];
  const pass = group.find(([, r]) => r === 'password')?.[0];
  if (user && l.login) setValue(user, l.login);
  if (pass) setValue(pass, l.password);
  (pass ?? user ?? from).focus();
}

/** All new-password fields of the form (password and its repetition). */
export function fillNew(from: Control, hits: Map<Control, Hit>, password: string) {
  for (const [el, role] of siblings(from, hits, 'new')) if (role === 'password') setValue(el, password);
  from.focus();
}

export function fillOtp(from: Control, hits: Map<Control, Hit>, code: string) {
  const cells = siblings(from, hits, 'otp').filter(([, r]) => r === 'digit').map(([el]) => el);
  if (cells.length) cells.forEach((el, i) => setValue(el, code[i] ?? ''));
  else setValue(from, code);
  (cells[cells.length - 1] ?? from).focus();
}

export function fillCard(root: Control | null, hits: Map<Control, Hit>, c: CardData) {
  // within one frame: the picked field's form; other frames (split payment fields) get all their card fields
  const group = root ? siblings(root, hits, 'card') : [...hits].filter(([, h]) => h.group === 'card').map(([el, h]) => [el, h.role] as [Control, string]);
  const numbers = group.filter(([, r]) => r === 'number').map(([el]) => el);
  const [given, ...rest] = c.holder.split(' ');
  const yy = c.year.slice(2);
  for (const [el, role] of group) {
    if (role === 'number') {
      if (numbers.length > 1) {
        const size = Math.ceil(c.number.length / numbers.length);
        setValue(el, c.number.slice(numbers.indexOf(el) * size, (numbers.indexOf(el) + 1) * size));
      } else setValue(el, c.number);
    } else if (role === 'name') setValue(el, c.holder);
    else if (role === 'given') setValue(el, given);
    else if (role === 'family') setValue(el, rest.join(' '));
    else if (role === 'cvc') setValue(el, c.cvc);
    else if (role === 'expMonth' && c.month) {
      setValue(el, el instanceof HTMLSelectElement ? option(el, ...monthNames(Number(c.month))) : c.month);
    } else if (role === 'expYear' && c.year) {
      const short = el instanceof HTMLInputElement && (el.maxLength === 2 || /\byy\b|\bjj\b|\baa\b/i.test(el.placeholder));
      setValue(el, el instanceof HTMLSelectElement ? option(el, c.year, yy) : short ? yy : c.year);
    } else if (role === 'exp' && c.month) {
      const ph = el.getAttribute('placeholder') ?? '';
      const long = /yyyy|jjjj|aaaa/i.test(ph) || (el instanceof HTMLInputElement && el.maxLength >= 7 && el.maxLength < 10);
      const sep = / \/ /.test(ph) ? ' / ' : /-/.test(ph) ? '-' : '/';
      setValue(el, `${c.month}${sep}${long ? c.year : yy}`);
    }
  }
}

export function fillIdentity(from: Control, hits: Map<Control, Hit>, d: IdentityData) {
  const group = siblings(from, hits, 'identity');
  const hasHouseNo = group.some(([, r]) => r === 'houseNo');
  const [street, houseNo] = hasHouseNo ? splitStreet(d.street) : [d.street, ''];
  const [y, m, day] = /^(\d{4})-(\d{2})-(\d{2})/.exec(d.birthday)?.slice(1) ?? ['', '', ''];
  const values: Record<string, string> = {
    given: d.given, middle: d.middle, family: d.family, name: d.name || [d.given, d.family].filter(Boolean).join(' '),
    email: d.email, phone: d.phone, company: d.company, street, houseNo, line2: d.line2, postal: d.postal, city: d.city,
    state: d.state, bdayDay: day, bdayMonth: m, bdayYear: y,
  };
  for (const [el, role] of group) {
    if (role === 'street' && el instanceof HTMLTextAreaElement) setValue(el, [street, d.line2].filter(Boolean).join('\n'));
    else if (role === 'country' && d.country) {
      const names = countryNames(d.country);
      setValue(el, el instanceof HTMLSelectElement ? option(el, ...names) : d.country);
    } else if (role === 'birthday' && d.birthday) setValue(el, formatDate(el, d.birthday));
    else if (role === 'bdayMonth' && m && el instanceof HTMLSelectElement) setValue(el, option(el, ...monthNames(Number(m))));
    else if ((role === 'bdayDay' || role === 'bdayYear') && el instanceof HTMLSelectElement) setValue(el, option(el, values[role], String(Number(values[role]))));
    else if (el instanceof HTMLSelectElement) setValue(el, option(el, values[role] ?? ''));
    else if (values[role]) setValue(el, values[role]);
  }
  from.focus();
}
