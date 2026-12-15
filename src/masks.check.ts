// node src/masks.check.ts — input masks of card, expiry, CVC, IBAN
import { maskFor } from './masks.ts';
const assert = { equal: (a: unknown, b: unknown) => { if (a !== b) throw new Error(`${JSON.stringify(a)} !== ${JSON.stringify(b)}`); } };
const f = (key: string, value = '', label?: string) => ({ key, value, label }) as never;
const run = (field: never, fields: never[], typed: string[]) => {
  let v = (field as { value: string }).value;
  const m = maskFor(field, fields)!;
  for (const t of typed) v = m.apply(t === 'DEL' ? v.slice(0, -1) : v + t, v);
  return v;
};
const num = f('number'), exp = f('expires'), cvc = f('cvc');
assert.equal(run(num, [], [...'4111111111111111']), '4111 1111 1111 1111');
assert.equal(run(num, [], [...'378282246310005']), '3782 822463 10005');
assert.equal(run(exp, [], [...'0326']), '03/26');
assert.equal(run(exp, [], [...'3']), '03/');
assert.equal(run(exp, [], [...'13']), '1');
assert.equal(run(exp, [], [...'03267']), '03/26');
assert.equal(run(exp, [], [...'032', 'DEL']), '03');
assert.equal(run(cvc, [num], [...'12345']), '123');
assert.equal(run(cvc, [f('number', '3782 822463 10005')], [...'12345']), '1234');
assert.equal(maskFor(f('cvc'), [])!.apply('12a', ''), '12');
assert.equal(maskFor({ value: '', label: 'IBAN' } as never, [])?.apply('de89370400440532013000', ''), 'DE89 3704 0044 0532 0130 00');
console.log('masks ok');
