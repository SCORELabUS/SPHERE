// Mount the actual cut list in a single, one-frame Remotion test composition.
// Advancing the outer Sequence visits every frame without encoding a second movie.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { bundle } from '@remotion/bundler';
import { openBrowser, renderStill, selectComposition } from '@remotion/renderer';
mkdirSync('tmp/review', { recursive: true });
const source = readFileSync('src/index.tsx', 'utf8')
  .split('const Root =')[0]
  .replaceAll("from './", "from '../src/")
  .replace('<Score />', '')
  .replace('<Flare />', '');
const check = readFileSync('scripts/layout-probe.tsx', 'utf8');
writeFileSync('tmp/layout.tsx', source + '\n' + check);
const serveUrl = await bundle({
  entryPoint: resolve('tmp/layout.tsx'),
  outDir: resolve('tmp/layout-bundle'),
});
const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browserExecutable = process.env.CHROME_PATH || (existsSync(mac) ? mac : null);
const browser = await openBrowser('chrome', { browserExecutable });
let complete = false;
try {
  const config = { serveUrl, puppeteerInstance: browser, browserExecutable, timeoutInMilliseconds: 240000 };
  const composition = await selectComposition({ ...config, id: 'LayoutCheck' });
  await renderStill({
    ...config,
    composition,
    frame: 0,
    output: resolve('tmp/review/layout.png'),
    onBrowserLog: ({ text }) => {
      if (text.startsWith('CHECK ')) console.log(text);
      if (text.startsWith('LINT ')) {
        const report = JSON.parse(text.slice(5));
        writeFileSync('tmp/review/layout.json', JSON.stringify(report, null, 2));
        console.log(
          report.frames +
            ' frames, ' +
            report.labels +
            ' text fragments, ' +
            Object.keys(report.alerts).length +
            ' candidate issues',
        );
        complete = report.frames === 2700;
      }
    },
  });
} finally {
  await browser.close({ silent: true });
}
if (!complete) throw new Error('Layout scan was interrupted');
