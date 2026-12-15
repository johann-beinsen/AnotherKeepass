// Input masks while editing: what can only have one shape is kept in it as you type. Card number
// in groups, expiry as MM/YY (the slash comes by itself), CVC and PIN only digits and as long as
// they can be, IBAN in groups of four, port a number. Only typing is shaped; a value that is
// already saved is left alone until it is edited.
import { type Field } from './model.ts';
import { type Strings, strings } from './i18n.ts';

export interface Mask {
  /** the text as it should stand after the user typed `next` over `prev` */
  apply: (next: string, prev: string) => string;
  inputMode: 'numeric' | 'text';
}

const digits = (s: string) => s.replace(/\D/g, '');
const isAmex = (number: string) => /^3[47]/.test(digits(number));

function cardNumber(): Mask {
  return {
    inputMode: 'numeric',
    apply: next => {
      const d = digits(next).slice(0, 19);
      // American Express: 4-6-5, everything else in fours
      const groups = isAmex(d) ? [4, 6, 5] : [4, 4, 4, 4, 3];
      const out: string[] = [];
      let i = 0;
      for (const g of groups) { if (i >= d.length) break; out.push(d.slice(i, i + g)); i += g; }
      return out.join(' ');
    },
  };
}

function expires(): Mask {
  return {
    inputMode: 'numeric',
    apply: (next, prev) => {
      // an expiry that came with four year digits (03/2030, from an import) stays that long
      const long = /^\d\d\/\d{4}$/.test(prev) || /^\d\d\/\d{4}$/.test(next);
      let d = digits(next).slice(0, long ? 6 : 4);
      if (d.length === 1 && d > '1') d = '0' + d; // 3 → 03
      if (d.length >= 2 && Number(d.slice(0, 2)) > 12) d = d.slice(0, 1); // no month 13
      if (d.length === 0) return '';
      const grew = next.length > prev.length;
      if (d.length < 2) return d;
      if (d.length === 2) return grew ? d + '/' : d;
      return d.slice(0, 2) + '/' + d.slice(2);
    },
  };
}

const onlyDigits = (max: number): Mask => ({ inputMode: 'numeric', apply: next => digits(next).slice(0, max) });

function iban(): Mask {
  return {
    inputMode: 'text',
    apply: next => (next.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 34).match(/.{1,4}/g) ?? []).join(' '),
  };
}

const labelIs = (label: string | undefined, key: 'fIban' | 'fPort') => {
  const l = (label ?? '').trim().toLowerCase();
  return !!l && Object.values(strings).some((s: Strings) => s[key].toLowerCase() === l);
};

/** The mask of a field, none for free text. `fields` are its siblings (the CVC length depends on the card number). */
export function maskFor(f: Field, fields: Field[]): Mask | undefined {
  switch (f.key) {
    case 'number': return cardNumber();
    case 'expires': return expires();
    case 'cvc': {
      const number = fields.find(x => x.key === 'number')?.value ?? '';
      return onlyDigits(isAmex(number) ? 4 : 3);
    }
    case 'pin': return onlyDigits(12);
    default:
  }
  if (!f.key && labelIs(f.label, 'fIban')) return iban();
  if (!f.key && labelIs(f.label, 'fPort')) return onlyDigits(5);
  return undefined;
}
