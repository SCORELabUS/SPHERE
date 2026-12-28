import { useLayoutEffect } from 'react';
import {
  AbsoluteFill,
  Composition,
  continueRender,
  delayRender,
  registerRoot,
  staticFile,
  useCurrentFrame,
} from 'remotion';
import { ease, fps, pulse } from '../src/motion';
import { Hand, Idea, Study } from './Photography';
import { Laptop, Resolution } from './Writer';
import { Developer, Editor } from './Developer';
import { Flow } from './Flow';

for (const [family, file] of [
  ['Inter', 'inter'],
  ['JetBrains', 'mono'],
]) {
  const handle = delayRender('Loading ' + family);
  const face = new FontFace(family, 'url(' + staticFile(file + '.woff2') + ') format("woff2")', {
    weight: '100 900',
  });
  document.fonts.add(face);
  face.load().then(() => continueRender(handle));
}

function Film({ settle = 155 }: { settle?: number }) {
  const t = useCurrentFrame() / fps;
  // Let Chrome finish painting the large transformed layers before capture.
  useLayoutEffect(() => {
    const handle = delayRender('Composite camera layers');
    let pending = true;
    const finish = () => {
      if (pending) continueRender(handle);
      pending = false;
    };
    const timeout = window.setTimeout(finish, settle);
    return () => {
      window.clearTimeout(timeout);
      finish();
    };
  }, [t, settle]);
  const change = ease(t, 25, 25.46);
  const exchange = ease(t, 30.17, 30.51);
  const back = ease(t, 40.34, 40.68);
  return (
    <AbsoluteFill
      style={{
        background: '#081214',
        overflow: 'hidden',
        fontFamily: 'Inter,sans-serif',
        color: '#181d1e',
        fontVariantNumeric: 'tabular-nums',
        WebkitFontSmoothing: 'antialiased',
      }}
    >
      <style>{'*{box-sizing:border-box} svg{flex-shrink:0}'}</style>
      {t < 3.1 && <Study t={t} />}
      {t >= 3.1 && t < 5.37 && <Idea t={t - 3.1} />}
      {t >= 5.37 && t < 7.33 && <Laptop t={t} />}
      {t >= 7.33 && t < 8.5 && <Hand t={t - 7.33} />}
      {t >= 8.5 && t < 15.97 && <Laptop t={t} />}
      {t >= 15.97 && change < 1 && <Developer t={t} />}
      {change > 0 && exchange < 1 && (
        <AbsoluteFill style={{ opacity: change }}>
          <Editor t={t} />
        </AbsoluteFill>
      )}
      {exchange > 0 && back < 1 && (
        <AbsoluteFill style={{ opacity: exchange }}>
          <Flow t={Math.max(0, t - 30.3)} />
        </AbsoluteFill>
      )}
      {back > 0 && t < 53.23 && (
        <AbsoluteFill style={{ opacity: back }}>
          <Laptop t={t} />
        </AbsoluteFill>
      )}
      {t >= 53.23 && <Resolution t={t} />}
      {[15.97, 25.14, 30.35, 40.52].map(
        (time) =>
          Math.abs(t - time) < 0.56 && (
            <AbsoluteFill
              key={time}
              style={{
                background: 'radial-gradient(ellipse at 73% 45%, #ffc2949e, #ff73224a 43%, transparent 76%)',
                opacity: 0.58 * pulse(t, time, 0.175),
                mixBlendMode: 'screen',
              }}
            />
          ),
      )}
      <AbsoluteFill style={{ background: '#080f12', opacity: 1 - ease(t, -0.12, 0.54) + ease(t, 59.36, 60) }} />
    </AbsoluteFill>
  );
}

const Root = () => (
  <Composition
    id="LastParagraph"
    width={1920}
    height={1080}
    fps={fps}
    durationInFrames={60 * fps}
    component={Film}
  />
);
registerRoot(Root);
