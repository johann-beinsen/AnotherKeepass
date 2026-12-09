// Builds the browser extension into extension/dist/chrome and extension/dist/firefox
// (load unpacked: chrome://extensions or about:debugging), plus one zip per browser for the
// stores (extension/dist/anotherkeepass-<browser>-<version>.zip). One bundle per script, as
// classic scripts (IIFE): MV3 service workers and Firefox background scripts both accept that.
// The version comes from package.json, so app and extension never drift apart.
//   node scripts/build-extension.mjs
import { build } from 'vite';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const root = fileURLToPath(new URL('../extension', import.meta.url));
const icons = fileURLToPath(new URL('../src-tauri/icons', import.meta.url));
const { version } = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'));
const out = join(root, 'dist');
rmSync(out, { recursive: true, force: true });
const common = join(out, 'common');

for (const name of ['background', 'popup', 'inline', 'bridge', 'passkeys']) {
  await build({
    configFile: false,
    logLevel: 'warn',
    build: {
      outDir: common,
      emptyOutDir: false,
      minify: false, // reviewers of the extension stores read this code
      lib: { entry: join(root, 'src', `${name}.ts`), formats: ['iife'], name: name, fileName: () => `${name}.js` },
    },
  });
}

const zips = [];
for (const browser of ['chrome', 'firefox']) {
  const dir = join(out, browser);
  mkdirSync(join(dir, 'icons'), { recursive: true });
  cpSync(common, dir, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(root, `manifest.${browser}.json`), 'utf8'));
  manifest.version = version;
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  for (const f of ['popup.html', 'popup.css']) cpSync(join(root, f), join(dir, f));
  cpSync(join(root, '_locales'), join(dir, '_locales'), { recursive: true });
  for (const [size, file] of [[32, '32x32.png'], [64, '64x64.png'], [128, '128x128.png']]) {
    cpSync(join(icons, file), join(dir, 'icons', `${size}.png`));
  }
  const zip = join(out, `anotherkeepass-${browser}-${version}.zip`);
  writeFileSync(zip, zipDir(dir));
  zips.push(zip);
}
rmSync(common, { recursive: true, force: true });
console.log(`extension ${version}:`, join(out, 'chrome'), join(out, 'firefox'));
for (const z of zips) console.log('store package:', z);

/** All files below `dir`, paths with forward slashes, sorted (the same input gives the same zip). */
function files(dir) {
  const walk = d => readdirSync(d).flatMap(n => statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]);
  return walk(dir).map(f => relative(dir, f).split('\\').join('/')).sort();
}

/** A plain zip (deflate, no extras, fixed date): enough for the Chrome Web Store and addons.mozilla.org. */
function zipDir(dir) {
  const parts = [];
  const central = [];
  let offset = 0;
  const DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01, so builds are reproducible
  for (const name of files(dir)) {
    const data = readFileSync(join(dir, name));
    const packed = deflateRawSync(data, { level: 9 });
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4); // version needed
    head.writeUInt16LE(0x0800, 6); // names in UTF-8
    head.writeUInt16LE(8, 8); // deflate
    head.writeUInt16LE(0, 10);
    head.writeUInt16LE(DATE, 12);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(nameBuf.length, 26);
    head.writeUInt16LE(0, 28);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4); // made by
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt16LE(0, 12);
    entry.writeUInt16LE(DATE, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBuf.length, 28);
    entry.writeUInt32LE(offset, 42); // the rest (extra, comment, disk, attributes) stays 0
    parts.push(head, nameBuf, packed);
    central.push(entry, nameBuf);
    offset += head.length + nameBuf.length + packed.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}
