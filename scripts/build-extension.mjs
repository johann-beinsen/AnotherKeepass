// Builds the browser extension into extension/dist/chrome and extension/dist/firefox
// (load unpacked: chrome://extensions or about:debugging), plus one zip per browser for the
// stores (extension/dist/anotherkeepass-<browser>-<version>.zip) and the source package that
// addons.mozilla.org asks for with bundled code (anotherkeepass-source-<version>.zip: everything
// this build reads, with build steps in SOURCE.md). One bundle per script, as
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
  // browsers only take numbers, and every upload needs a higher one than the last: a 4th number,
  // the beta's own (0.7.0-beta.2 → 0.7.0.2) or 100 for the release itself, which tops its betas
  const [release, pre] = version.split('-');
  manifest.version = `${release}.${pre ? Number(pre.split('.').pop()) : 100}`;
  if (browser === 'chrome') manifest.version_name = version; // what Chrome shows; Firefox warns about it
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

// Source package for addons.mozilla.org: reviewers rebuild it and compare with the Firefox zip.
const repo = fileURLToPath(new URL('..', import.meta.url));
const src = join(out, 'source');
for (const f of readdirSync(root).filter(f => f !== 'dist')) cpSync(join(root, f), join(src, 'extension', f), { recursive: true });
for (const f of ['package.json', 'package-lock.json', 'scripts/build-extension.mjs']) cpSync(join(repo, f), join(src, f));
for (const f of ['32x32.png', '64x64.png', '128x128.png']) cpSync(join(icons, f), join(src, 'src-tauri', 'icons', f));
writeFileSync(join(src, 'SOURCE.md'), `# AnotherKeepass browser extension ${version}: source

Build (Node.js 24 or newer, npm; Windows, macOS or Linux):

    npm ci
    node scripts/build-extension.mjs

The Firefox package is then extension/dist/firefox (zipped as
extension/dist/anotherkeepass-firefox-${version}.zip), the Chrome package extension/dist/chrome.

- Vite bundles each script in extension/src into one classic script, not minified.
- The only library in the bundles is tweetnacl (npm, unmodified), for the encryption
  between the extension and the AnotherKeepass app on the same device.
- package.json and package-lock.json are those of the whole project (also the desktop app);
  the build only uses vite, typescript and tweetnacl from them.
- Full project: https://github.com/johann-beinsen/AnotherKeepass
`);
const source = join(out, `anotherkeepass-source-${version}.zip`);
writeFileSync(source, zipDir(src));
rmSync(src, { recursive: true, force: true });
zips.push(source);
console.log(`extension ${version}:`, join(out, 'chrome'), join(out, 'firefox'));
for (const z of zips) console.log('package:', z);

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
