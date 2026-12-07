// Builds the browser extension into extension/dist/chrome and extension/dist/firefox
// (load unpacked: chrome://extensions or about:debugging). One bundle per script, as classic
// scripts (IIFE): MV3 service workers and Firefox background scripts both accept that.
//   node scripts/build-extension.mjs
import { build } from 'vite';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../extension', import.meta.url));
const icons = fileURLToPath(new URL('../src-tauri/icons', import.meta.url));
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

for (const browser of ['chrome', 'firefox']) {
  const dir = join(out, browser);
  mkdirSync(join(dir, 'icons'), { recursive: true });
  cpSync(common, dir, { recursive: true });
  cpSync(join(root, `manifest.${browser}.json`), join(dir, 'manifest.json'));
  for (const f of ['popup.html', 'popup.css']) cpSync(join(root, f), join(dir, f));
  cpSync(join(root, '_locales'), join(dir, '_locales'), { recursive: true });
  for (const [size, file] of [[32, '32x32.png'], [64, '64x64.png'], [128, '128x128.png']]) {
    cpSync(join(icons, file), join(dir, 'icons', `${size}.png`));
  }
}
rmSync(common, { recursive: true, force: true });
console.log('extension:', join(out, 'chrome'), join(out, 'firefox'));
