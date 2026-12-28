import { bundle } from '@remotion/bundler';
import { openBrowser, renderStill, selectComposition } from '@remotion/renderer';
import { copyFileSync, mkdirSync, lstatSync, readlinkSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = resolve(root, 'tmp/v3/titles');
const framePath = (frame) => resolve(out, String(frame).padStart(4, '0') + '.png');
mkdirSync(out, { recursive: true });
const assets = resolve(root, 'public');
const publicLink = resolve(out + '-bundle', 'public');
function detachAssets() {
  if (lstatSync(publicLink, { throwIfNoEntry: false })?.isSymbolicLink() && readlinkSync(publicLink) === assets) {
    unlinkSync(publicLink);
  }
}
detachAssets();
const browserExecutable = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const serveUrl = await bundle({
  entryPoint: resolve(root, 'v3/title.tsx'),
  outDir: out + '-bundle',
  publicDir: assets,
  symlinkPublicDir: true,
});
const browser = await openBrowser('chrome', {
  browserExecutable,
  chromiumOptions: { flags: { 'disable-gpu': true, 'disable-gpu-rasterization': true } },
});

try {
  const options = { serveUrl, puppeteerInstance: browser, browserExecutable, timeoutInMilliseconds: 90000 };
  const composition = await selectComposition({ ...options, id: 'ClosingTitles' });
  // The title animation runs from 54.58 to 56.94. The held ends are exact copies.
  const start = Math.floor(54.58 * composition.fps) - 1597;
  const end = Math.ceil(56.94 * composition.fps) - 1597;
  const selected = process.argv.slice(2).map(Number);
  if (selected.some((n) => !Number.isInteger(n) || n < start || n > end)) {
    throw new Error('Select animation frames ' + start + ' through ' + end);
  }
  // Rendering independent PNGs avoids stale tiles in Chrome's transparent layers.
  const frames = selected.length ? selected : Array.from({ length: end - start + 1 }, (_, i) => start + i);
  for (let i = 0; i < frames.length; i += 4) {
    await Promise.all(frames.slice(i, i + 4).map((frame) => renderStill({
      ...options, composition, frame, imageFormat: 'png', output: framePath(frame), overwrite: true,
    })));
  }
  if (frames.includes(start)) {
    for (let n = 0; n < start; n++) copyFileSync(framePath(start), framePath(n));
  }
  if (frames.includes(end)) {
    for (let n = end + 1; n < composition.durationInFrames; n++) copyFileSync(framePath(end), framePath(n));
  }
  console.log(selected.length || composition.durationInFrames, 'transparent PNGs in', out);
} finally {
  await browser.close({ silent: true });
  detachAssets();
}
