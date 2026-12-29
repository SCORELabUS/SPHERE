import { bundle } from '@remotion/bundler';
import { openBrowser, renderMedia, renderStill, selectComposition } from '@remotion/renderer';
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { availableParallelism } from 'node:os';

const proof = process.argv.includes('--proof');
const stage = 'tmp/review';
mkdirSync(stage, { recursive: true });
execFileSync(process.execPath, ['scripts/pricing.mjs']);
if (!existsSync('public/glass/419.png')) execFileSync('sh', ['scripts/glass.sh'], { stdio: 'inherit' });
if (!existsSync('public/musica_fondo.wav'))
  execFileSync('python3', ['scripts/sound.py'], { stdio: 'inherit' });
const systemChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browserExecutable = process.env.CHROME_PATH || (existsSync(systemChrome) ? systemChrome : null);
const serveUrl = await bundle({
  entryPoint: resolve('src/index.tsx'),
  outDir: resolve(proof ? 'tmp/proof-bundle' : 'tmp/bundle'),
  enableCaching: true,
});
console.log('Remotion bundle ready');
const browser = await openBrowser('chrome', { browserExecutable });
try {
  const common = { serveUrl, puppeteerInstance: browser, browserExecutable, timeoutInMilliseconds: 90000 };
  const composition = await selectComposition({ ...common, id: 'Comercial' });
  if (proof) {
    const frames = process.argv.slice(3).map(Number);
    const picks = frames.length
      ? frames
      : [
          34, 109, 234, 390, 507, 570, 685, 784, 892, 944, 1060, 1140, 1284, 1417, 1534, 1650, 1806, 1915,
          2054, 2200, 2313, 2401, 2490, 2625,
        ];
    for (let i = 0; i < picks.length; i += 4)
      await Promise.all(
        picks.slice(i, i + 4).map(async (frame) => {
          await renderStill({
            ...common,
            composition,
            frame,
            imageFormat: 'png',
            output: resolve(stage, 'f' + frame + '.png'),
            scale: 1,
            overwrite: true,
          });
          console.log('Proof', frame);
        }),
      );
  } else {
    let last = -1;
    await renderMedia({
      ...common,
      composition,
      codec: 'h264',
      audioCodec: 'pcm-16',
      sampleRate: 48000,
      separateAudioTo: resolve('tmp/mix.wav'),
      outputLocation: resolve('tmp/picture.mp4'),
      colorSpace: 'bt709',
      imageFormat: 'png',
      pixelFormat: 'yuv420p',
      crf: 15,
      x264Preset: 'fast',
      concurrency: Math.max(2, Math.min(9, availableParallelism() - 2)),
      overwrite: true,
      onProgress: ({ renderedFrames: r, encodedFrames: e, progress }) => {
        if (Math.floor(progress * 50) > last) {
          last = Math.floor(progress * 50);
          console.log(Math.floor(progress * 100) + '%', r, e);
        }
      },
    });
    // The AAC encoder can pad the container by 5 ms. Keep the uncompressed
    // Remotion mix through the last mux, with a sample-exact edit length.
    const seconds = composition.durationInFrames / composition.fps;
    // A picture-only intermediate can have millisecond timing. Preserve every
    // encoded frame and align its presentation time to an exact 30 fps grid.
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-v',
        'error',
        '-i',
        'tmp/picture.mp4',
        '-map',
        '0:v',
        '-c:v',
        'copy',
        '-video_track_timescale',
        '90000',
        'tmp/track.mp4',
      ],
      { stdio: 'inherit' },
    );
    const step = 90000 / composition.fps;
    const timestamps = `setts=pts=round(PTS/${step})*${step}:dts=round(DTS/${step})*${step}:duration=${step}`;
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'error',
        '-i',
        'tmp/track.mp4',
        '-i',
        'tmp/mix.wav',
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-c:v',
        'copy',
        '-bsf:v',
        timestamps,
        '-video_track_timescale',
        '90000',
        '-c:a',
        'aac',
        '-b:a',
        '320k',
        '-ar',
        '48000',
        '-af',
        'apad,atrim=end_sample=' + Math.round(seconds * 48000),
        '-t',
        String(seconds),
        '-metadata:s:a:0',
        'language=eng',
        '-metadata:s:v:0',
        'language=eng',
        '-metadata',
        'title=SPHERE × SPACE | Pricing-driven self-adaptation',
        '-movflags',
        '+faststart',
        'tmp/delivery.mp4',
      ],
      { stdio: 'inherit' },
    );
    renameSync('tmp/delivery.mp4', 'comercial_final.mp4');
  }
} finally {
  await browser.close({ silent: true });
}
