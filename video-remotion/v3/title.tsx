import { AbsoluteFill, Composition, continueRender, delayRender, registerRoot, staticFile, useCurrentFrame } from 'remotion';
import { fps } from '../src/motion';
import { Resolution } from '../v2/Writer';

for (const [family, file] of [['Inter', 'inter'], ['JetBrains', 'mono']]) {
  const handle = delayRender('Loading ' + family);
  const face = new FontFace(family, 'url(' + staticFile(file + '.woff2') + ') format("woff2")', {
    weight: '100 900',
  });
  document.fonts.add(face);
  face.load().then(() => continueRender(handle));
}

function ClosingTitles() {
  const t = (1597 + useCurrentFrame()) / fps;
  return (
    <AbsoluteFill
      className="closing-titles"
      style={{
        overflow: 'hidden',
        fontFamily: 'Inter,sans-serif',
        color: '#181d1e',
        fontVariantNumeric: 'tabular-nums',
        WebkitFontSmoothing: 'antialiased',
      }}
    >
      <Resolution t={t} />
      {/* The first layer in Resolution is the V2 Camera. Keep the original
          gradient, logos, type and timing intact over a transparent base. */}
      <style>{`
        * { box-sizing: border-box; }
        svg { flex-shrink: 0; }
        .closing-titles > div:first-child > div:first-child { display: none !important; }
        .closing-titles img { mix-blend-mode: normal !important; }
      `}</style>
    </AbsoluteFill>
  );
}

const Root = () => (
  <Composition id="ClosingTitles" width={1920} height={1080} fps={fps} durationInFrames={203} component={ClosingTitles} />
);
registerRoot(Root);
