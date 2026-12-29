import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill, Img, staticFile, random } from 'remotion';
import { ease, pos, ramp } from '../src/motion';

export const width = 1672;
export const height = 941;
export const fill: CSSProperties = { position: 'absolute', inset: 0 };
export const ivory = '#fff6e5';
export const flame = '#ff7035';

type Shot = 'study' | 'idea' | 'screen' | 'hand' | 'studio' | 'ending';

// Stage coordinates are the pixels of the original plate, so the screen inserts
// and the moving reflections stay attached to the camera through an entire shot.
export function Camera({
  shot,
  t,
  zoom,
  x = 836,
  y = 470.5,
  blur = 0,
  children,
}: {
  shot: Shot;
  t: number;
  zoom: number;
  x?: number;
  y?: number;
  blur?: number;
  children?: ReactNode;
}) {
  const lens = (zoom * 1920) / width;
  const drift = 1.2 * Math.sin(t * 1.28) + 0.48 * Math.sin(t * 3.2);
  const windowAreas: Record<Shot, number[][]> = {
    study: [
      [625, 0, 668, 379],
      [722, 370, 360, 170],
      [975, 100, 172, 415],
    ],
    idea: [
      [223, 0, 606, 356],
      [410, 356, 389, 273],
    ],
    screen: [
      [225, 0, 1197, 90],
      [1425, 0, 247, 499],
    ],
    studio: [
      [327, 0, 1225, 113],
      [1450, 34, 110, 211],
    ],
    hand: [],
    ending: [
      [120, 0, 883, 637],
      [1490, 10, 182, 854],
    ],
  };
  const lamp = {
    study: [543, 515],
    idea: [166, 505],
    screen: [31, 301],
    hand: [448, 145],
    studio: [1539, 303],
    ending: [405, 786],
  }[shot];
  return (
    <AbsoluteFill style={{ overflow: 'hidden', background: '#091312' }}>
      <div
        style={{
          ...pos(960, 540, width, height),
          transformOrigin: '0 0',
          transform: `scale(${lens}) translate(${-x + drift}px, ${-y + 1.3 * Math.sin(t * 1.15)}px)`,
          filter: blur > 0.08 ? `blur(${blur}px)` : undefined,
        }}
      >
        <Img src={staticFile('v2/' + shot + '.png')} style={pos(0, 0, width, height)} />
        {windowAreas[shot].map(([left, top, w, h], i) => (
          <div key={i} style={{ ...pos(left, top, w, h), overflow: 'hidden' }}>
            <Rain t={t} seed={i * 120} w={w} h={h} near={shot === 'ending'} />
          </div>
        ))}
        {children}
        <div
          style={{
            ...pos(lamp[0] - 510, lamp[1] - 510, 1020, 1020),
            background: 'radial-gradient(closest-side,#ff914f 0%,#ee5b14aa 20%,#f6732922 58%,transparent 100%)',
            opacity: 0.15 + 0.019 * Math.sin(t * 3.21) + 0.012 * Math.sin(t * 1.2),
            mixBlendMode: 'screen',
          }}
        />
      </div>
      <div
        style={{
          ...fill,
          background: 'radial-gradient(ellipse at 52% 49%, transparent 46%, rgba(6,8,12,.31) 100%)',
        }}
      />
    </AbsoluteFill>
  );
}

function Rain({ t, w, h, seed, near }: { t: number; w: number; h: number; seed: number; near: boolean }) {
  return (
    <>
      {Array.from({ length: Math.ceil((w * h) / 8100) }, (_, i) => {
        const n = seed + i * 13;
        const period = 2.7 + random(n + 6) * 5;
        const life = (t / period + random(n + 4)) % 1;
        const speed = random(n + 5);
        const length = (near ? 20 : 8) + speed * 42;
        const size = (near ? 4 : 1.6) * (1 + speed);
        const y = life * (h + length * 2) - length + 7 * Math.sin(life * 15);
        return (
          <div
            key={i}
            style={{
              ...pos(w * random(n + 1) + 2.3 * Math.sin(life * 10 + n), y - length, size, length),
              opacity: (0.16 + speed * 0.35) * Math.sin(life * Math.PI),
              filter: near ? 'blur(2.5px)' : 'blur(.45px)',
              background:
                'linear-gradient(transparent,rgba(197,227,238,.34) 83%,rgba(8,22,25,.62) 95%,#fff6df 98%)',
              borderRadius: '80% 70% 42% 35%',
              transform: 'rotate(' + (0.2 + random(n + 7) * 1.6) + 'deg)',
            }}
          />
        );
      })}
    </>
  );
}

export function Study({ t }: { t: number }) {
  return (
    <AbsoluteFill>
      <Camera
        shot="study"
        t={t}
        zoom={1.035 + (0.088 * t) / 3}
        x={820 + 26 * t}
        y={470}
        blur={5.3 * (1 - ease(t, -0.2, 0.76))}
      />
      <div
        style={{
          ...pos(-460 - 96 * t, -240, 880, 1600),
          filter: 'blur(34px)',
          background: 'linear-gradient(90deg,#0b0e0f 50%,#191310f0 88%,transparent)',
        }}
      />
    </AbsoluteFill>
  );
}

export function Idea({ t }: { t: number }) {
  return <Camera shot="idea" t={t} zoom={1.093 + 0.041 * t} x={879 + 17 * t} y={457 - 8 * t} />;
}

export function Hand({ t }: { t: number }) {
  return <Camera t={t} shot="hand" x={795 + 48 * t} y={505} zoom={1.127} blur={2.8 * (1 - ease(t, 0, 0.43))} />;
}

export function Reflections({ t }: { t: number }) {
  const slide = ramp(t % 12, 0, 12, -180, 200);
  return (
    <div style={{ ...fill, pointerEvents: 'none', overflow: 'hidden', borderRadius: 8 }}>
      <div
        style={{
          ...fill,
          background:
            'linear-gradient(115deg,#ffc2930a 5%,transparent 32%,#8ab4c20c 57%,transparent 58%),radial-gradient(ellipse at 65% 20%,#fffdfb08,transparent 68%)',
        }}
      />
      <div
        style={{
          ...pos(slide - 150, -300, 520, 1400),
          transform: 'rotate(19deg)',
          background: 'linear-gradient(90deg,transparent,#ffdcb609,transparent)',
        }}
      />
      <div style={{ ...fill, boxShadow: 'inset 0 0 58px 8px #0b12152c' }} />
    </div>
  );
}
