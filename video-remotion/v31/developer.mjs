// Only this cut changes. Keep all other live-action and motion shots in the V3 master.
import { bundle } from '@remotion/bundler';
import { openBrowser, renderFrames, renderStill, selectComposition } from '@remotion/renderer';
import { mkdirSync, lstatSync, readlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = resolve(root, 'tmp/v31/dev');
const assets = resolve(root, 'public');
const link = resolve(out + '-bundle/public');
const target = frame => resolve(out, frame + '.jpg');
const first = 480;
const last = 763;
const selected = process.argv.slice(2).map(Number);
if (selected.some(f => !Number.isInteger(f) || f < first || f > last)) throw Error('Frames 480–763 only');
mkdirSync(out, { recursive: true });
function detach() {
  if (lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() && readlinkSync(link) === assets) {
    unlinkSync(link);
  }
}
detach();
const browserExecutable = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const serveUrl = await bundle({
  entryPoint: resolve(root, 'v2/index.tsx'), outDir: out + '-bundle', publicDir: assets, symlinkPublicDir: true,
});
const browser = await openBrowser('chrome', { browserExecutable });
try {
  const common = { serveUrl, puppeteerInstance: browser, browserExecutable, timeoutInMilliseconds: 90000 };
  const composition = await selectComposition({ ...common, id: 'LastParagraph' });
  const options = { ...common, composition, imageFormat: 'jpeg', jpegQuality: 100 };
  if (selected.length) {
    for (let i = 0; i < selected.length; i += 4) {
      await Promise.all(selected.slice(i, i + 4).map(frame =>
        renderStill({ ...options, frame, output: target(frame), overwrite: true })));
    }
  } else {
    await renderFrames({
      ...options, frameRange: [first, last], outputDir: null, inputProps: {}, concurrency: 4,
      onFrameBuffer: (bytes, f) => writeFileSync(target(f), bytes),
      onStart: () => console.log('Rendering developer scene'),
      onFrameUpdate: n => { if (n % 30 === 0) console.log(n, 'frames'); },
    });
  }
} finally {
  await browser.close({ silent: true });
  detach();
}
