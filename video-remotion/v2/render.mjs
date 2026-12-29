import { bundle } from '@remotion/bundler';
import { openBrowser, renderMedia, renderStill, selectComposition } from '@remotion/renderer';
import { resolve } from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { execFileSync } from 'node:child_process';

const shots = process.argv.slice(2).map(Number);
const temp = 'tmp/v2';
mkdirSync(temp, { recursive: true });
if (!shots.length) execFileSync('python3', ['v2/mix.py'], { stdio: 'inherit' });
if (!existsSync('public/glass/419.png')) execFileSync('sh', ['scripts/glass.sh'], { stdio: 'inherit' });
const browserExecutable =
  process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const serveUrl = await bundle({
  entryPoint: resolve('v2/index.tsx'),
  outDir: resolve(temp, shots.length ? 'frames-bundle' : 'bundle'),
});
// Software compositing keeps the photo and logo layers present on every frame.
const browser = await openBrowser('chrome', {
  browserExecutable,
  chromiumOptions: {
    flags: {
      'disable-gpu': true,
      'disable-gpu-rasterization': true,
      'run-all-compositor-stages-before-draw': true,
    },
  },
});
try {
  const options = { serveUrl, puppeteerInstance: browser, browserExecutable, timeoutInMilliseconds: 90000 };
  const composition = await selectComposition({ ...options, id: 'LastParagraph' });
  if (shots.length) {
    for (let i = 0; i < shots.length; i += 5) {
      await Promise.all(
        shots.slice(i, i + 5).map(async (frame) => {
          await renderStill({
            ...options,
            composition,
            frame,
            output: resolve(temp, 'shot' + frame + '.png'),
            imageFormat: 'png',
            overwrite: true,
          });
        }),
      );
      console.log('Frame', shots[i]);
    }
  } else {
    let last = -1;
    const video = resolve(temp, 'picture.mp4');
    await renderMedia({
      ...options,
      composition,
      codec: 'h264',
      muted: true,
      colorSpace: 'bt709',
      imageFormat: 'jpeg',
      jpegQuality: 98,
      pixelFormat: 'yuv420p',
      crf: 14,
      x264Preset: 'veryfast',
      concurrency: Math.min(5, Math.max(2, availableParallelism() - 2)),
      outputLocation: video,
      overwrite: true,
      onProgress: ({ progress }) => {
        const pct = Math.floor(progress * 20) * 5;
        if (pct > last) {
          last = pct;
          console.log(pct + '%');
        }
      },
    });
    execFileSync('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-i',
      video,
      '-map',
      '0:v:0',
      '-c:v',
      'copy',
      '-video_track_timescale',
      '90000',
      temp + '/clock.mp4',
    ]);
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-v',
        'error',
        '-i',
        temp + '/clock.mp4',
        '-i',
        temp + '/mix.wav',
        '-map',
        '0:v',
        '-map',
        '1:a',
        '-c:v',
        'copy',
        '-bsf:v',
        'setts=pts=round(PTS/3000)*3000:dts=round(DTS/3000)*3000:duration=3000',
        '-video_track_timescale',
        '90000',
        '-c:a',
        'aac',
        '-b:a',
        '320k',
        '-ar',
        '48000',
        '-metadata:s:a:0',
        'language=eng',
        '-metadata',
        'title=SPHERE × SPACE | The Last Paragraph',
        '-movflags',
        '+faststart',
        temp + '/film.mp4',
      ],
      { stdio: 'inherit' },
    );
  }
} finally {
  await browser.close({ silent: true });
}
