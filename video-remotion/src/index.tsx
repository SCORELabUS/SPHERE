import {
  AbsoluteFill,
  Audio,
  Composition,
  continueRender,
  delayRender,
  registerRoot,
  Sequence,
  staticFile,
  useCurrentFrame,
} from 'remotion';
import { Copies, Hook, Wall } from './Problem';
import { Editor, Flow, Reveal } from './Solution';
import { Demo } from './Demo';
import { Close, Impact } from './Impact';
import { F, fps, pulse, scene } from './motion';
import cue from './cues.json';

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

function Score() {
  return (
    <>
      <Audio src={staticFile('musica_fondo.wav')} volume={0.86} />
      {cue.clicks.map((time) => (
        <Sequence key={'click' + time} from={F(time)} durationInFrames={8}>
          <Audio src={staticFile('sfx_clic.wav')} volume={time === 16.5 ? 0.35 : 0.47} />
        </Sequence>
      ))}
      {cue.transitions.map((time) => (
        <Sequence key={'sw' + time} from={F(time - 0.5)} durationInFrames={33}>
          <Audio
            src={staticFile('sfx_transicion.wav')}
            volume={[20, 45, 75, 84].includes(time) ? 0.64 : 0.39}
          />
        </Sequence>
      ))}
    </>
  );
}
// Short bursts of reflected amber light bridge the biggest temperature changes.
function Flare() {
  const frame = useCurrentFrame();
  const at = [20, 32.5, 45, 75, 84].find((t) => Math.abs(frame - F(t)) < 13);
  if (!at) return null;
  const f = frame - F(at);
  const x = 54 + 5 * f;
  return (
    <AbsoluteFill
      style={{
        background: `radial-gradient(ellipse at ${x}% 60%,#ffe3b0,#ff670fc7 38%,#f1430000 77%)`,
        opacity: pulse(f, 0, 4) * (at === 20 ? 0.68 : 0.47),
        mixBlendMode: 'screen',
      }}
    />
  );
}
const cuts = [
  [scene.dial, Hook],
  [scene.copies, Copies],
  [scene.wall, Wall],
  [scene.glass, Reveal],
  [scene.editor, Editor],
  [scene.flow, Flow],
  [scene.demo, Demo],
  [scene.payoff, Impact],
  [scene.end, Close],
] as const;

function Film() {
  return (
    <AbsoluteFill
      style={{
        fontFamily: 'Inter, sans-serif',
        background: '#101010',
        color: '#191917',
        fontVariantNumeric: 'tabular-nums',
        WebkitFontSmoothing: 'antialiased',
      }}
    >
      <style>{'* {box-sizing:border-box;} svg {flex-shrink:0;}'}</style>
      {cuts.map(([from, Part], i) => (
        <Sequence
          name={Part.name}
          key={from}
          from={F(from)}
          durationInFrames={F((cuts[i + 1]?.[0] ?? cue.seconds) - from)}
        >
          <Part />
        </Sequence>
      ))}
      <Flare />
      <Score />
    </AbsoluteFill>
  );
}
const Root = () => (
  <Composition
    id="Comercial"
    width={1920}
    height={1080}
    fps={fps}
    durationInFrames={F(cue.seconds)}
    component={Film}
  />
);
registerRoot(Root);
