// node scripts/extension-locales.check.mjs
// The extension's four languages have the same keys and no empty texts; every key the code asks
// for with t('…') exists, and every key is used somewhere (code or manifest).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../extension', import.meta.url));
const read = f => readFileSync(join(root, f), 'utf8');
const errors = [];
const langs = readdirSync(join(root, '_locales'));
const msgs = Object.fromEntries(langs.map(l => [l, JSON.parse(read(`_locales/${l}/messages.json`))]));
const en = msgs.en;

for (const l of langs) {
  for (const k of Object.keys(en)) if (!msgs[l][k]) errors.push(`${l}: missing ${k}`);
  for (const [k, v] of Object.entries(msgs[l])) {
    if (!en[k]) errors.push(`${l}: extra key ${k}`);
    if (!v?.message?.trim()) errors.push(`${l}: empty ${k}`);
  }
}

const code = readdirSync(join(root, 'src')).map(f => read(`src/${f}`)).join('\n')
  + read('manifest.chrome.json') + read('manifest.firefox.json');
// t('key'), also t(cond ? 'a' : 'b')
for (const m of code.matchAll(/\bt\(([^()]*)\)/g)) {
  for (const [, k] of m[1].matchAll(/'(\w+)'/g)) if (!en[k]) errors.push(`code asks for unknown key ${k}`);
}
for (const k of Object.keys(en)) {
  if (!code.includes(`'${k}'`) && !code.includes(`__MSG_${k}__`)) errors.push(`unused key ${k}`);
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`extension locales ok (${langs.length} languages, ${Object.keys(en).length} keys)`);
