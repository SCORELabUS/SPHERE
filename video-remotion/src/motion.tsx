import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill, Easing, Img, interpolate, spring, staticFile } from 'remotion';
import cue from './cues.json';

export const { fps, scene, edit, live } = cue;
export const F = (s: number) => Math.round(s * fps);
export const orange = '#fa520f',
  paper = '#f9f7f1',
  ink = '#161513',
  cream = '#fff9ef',
  mint = '#78ecd2';
export const mono = '"JetBrains", monospace';
export const center: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'center' };
export const row: CSSProperties = { display: 'flex', alignItems: 'center' };
export const col: CSSProperties = { display: 'flex', flexDirection: 'column' };
export const pos = (left: number, top: number, width?: number, height?: number): CSSProperties => ({
  position: 'absolute',
  left,
  top,
  width,
  height,
});
export const type = (fontSize: number, fontWeight = 560, letterSpacing = -0.057): CSSProperties => ({
  fontSize,
  fontWeight,
  letterSpacing: letterSpacing + 'em',
  lineHeight: 1.06,
  whiteSpace: 'nowrap',
});
export const tech = (size = 22): CSSProperties => ({
  ...type(size, 510, 0.05),
  fontFamily: mono,
  lineHeight: 1.25,
});
export const ramp = (f: number, a: number, b: number, from = 0, to = 1) =>
  interpolate(f, [a, b], [from, to], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
export const ease = (f: number, a: number, b: number, from = 0, to = 1) =>
  from + (to - from) * Easing.bezier(0.65, 0, 0.2, 1)(ramp(f, a, b));
export const pop = (f: number, delay = 0, duration = 25, bounce = 0) =>
  spring({
    frame: f - delay,
    fps,
    durationInFrames: duration,
    config: { stiffness: 150, damping: 24 - 8 * bounce, mass: 1 },
  });
export const fade = (f: number, at = 0, duration = 10) => ramp(f, at, at + duration);
export const range = (f: number, start: number, end: number, duration = 10) =>
  fade(f, start, duration) * (1 - fade(f, end - duration, duration));
export const pulse = (f: number, at: number, w = 12) => Math.exp(-(((f - at) / w) ** 2));
export const highlight: CSSProperties = {
  background: 'linear-gradient(110deg,#ffb273 2%,#ff763c 48%,#ff5418)',
  backgroundClip: 'text',
  color: 'transparent',
  paddingRight: 8,
};
export const softShadow = '0 42px 90px -24px #3b291e32, 0 12px 30px -10px #5d371817, 0 2px 4px #2918060c';
export function Lift({
  f,
  at = 0,
  duration = 26,
  dy = 36,
  children,
  style,
  bounce = 0,
}: {
  f: number;
  at?: number;
  duration?: number;
  dy?: number;
  children: ReactNode;
  style?: CSSProperties;
  bounce?: number;
}) {
  const p = pop(f, at, duration, bounce);
  return (
    <div
      style={{
        ...style,
        transform: `translateY(${(1 - p) * dy}px)`,
        opacity: fade(f, at, Math.min(10, duration * 0.44)),
      }}
    >
      {children}
    </div>
  );
}
export function Phrase({
  f,
  at = 0,
  label,
  size = 98,
  color = cream,
  accent,
  style,
}: {
  f: number;
  at?: number;
  label: string;
  size?: number;
  color?: string;
  accent?: string;
  style?: CSSProperties;
}) {
  const words = label.split(' ');
  return (
    <div style={{ ...type(size), color, ...style }}>
      {words.map((word, i) => {
        const local = f - at - i * 2,
          p = pop(local, 0, 27);
        return (
          <span
            key={i}
            style={{
              display: 'inline-block',
              paddingBottom: '.09em',
              color: accent && i === words.length - 1 ? accent : color,
              opacity: fade(local, 0, 8),
              transform: `translateY(${(1 - p) * 0.56}em)`,
              filter: local < 15 ? `blur(${(1 - fade(local, 0, 13)) * 10}px)` : undefined,
            }}
          >
            {word}
            {i < words.length - 1 ? '\u00a0' : ''}
          </span>
        );
      })}
    </div>
  );
}
export function Brand({
  size = 38,
  space = false,
  light = false,
}: {
  size?: number;
  space?: boolean;
  light?: boolean;
}) {
  return (
    <div style={{ ...row, gap: size * 0.34, ...type(size, 700, 0.054), color: light ? cream : ink }}>
      {space ? (
        <div
          style={{
            position: 'relative',
            width: size * 1.78,
            height: size,
            overflow: 'hidden',
            borderRadius: size * 0.5,
            background: light ? '#fff' : 'transparent',
          }}
        >
          <Img
            src={staticFile('space.png')}
            style={{ ...pos(-size * 0.41, -size * 0.8, size * 2.6), mixBlendMode: 'multiply' }}
          />
        </div>
      ) : (
        <div
          style={{
            width: size * 1.13,
            height: size * 1.13,
            borderRadius: '50%',
            background: `repeating-linear-gradient(to bottom,${orange} 0 11%,transparent 11% 15%)`,
          }}
        />
      )}
      {space ? 'SPACE' : 'SPHERE'}
    </div>
  );
}
export function Brands({ light = false, size = 32 }: { light?: boolean; size?: number }) {
  return (
    <div style={{ ...row, gap: size * 0.76 }}>
      <Brand size={size} light={light} />
      <div style={{ ...type(size * 1.03, 350), color: light ? '#ddd4cb' : '#8f847f' }}>×</div>
      <Brand space size={size} light={light} />
    </div>
  );
}
export function Tomato({ size = 40 }: { size?: number }) {
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        background: 'white',
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      <Img src={staticFile('tomato.png')} style={pos(-size * 0.485, -size * 0.29, 1.97 * size)} />
    </div>
  );
}
export function Back({ f, bright = false, cool = false }: { f: number; bright?: boolean; cool?: boolean }) {
  return (
    <AbsoluteFill style={{ overflow: 'hidden', background: bright ? paper : '#0d0d10' }}>
      <AbsoluteFill
        style={{
          background: bright
            ? `radial-gradient(ellipse at ${73 + 4 * Math.sin(f / 70)}% 72%,${cool ? '#d7d9fc' : '#ffcfaf'} 0%,transparent 55%), radial-gradient(ellipse at 10% 10%,#fff,transparent 70%)`
            : `radial-gradient(ellipse at ${71 + 7 * Math.sin(f / 93)}% 57%,${cool ? '#202137' : '#3d2017'} 0%,transparent 58%),radial-gradient(ellipse at 3% 8%,#1c1b20,transparent 67%)`,
        }}
      />
    </AbsoluteFill>
  );
}
export const dots = (light = false, spacing = 33): CSSProperties => ({
  backgroundImage: `radial-gradient(${light ? '#0003' : '#fff2'} 1.15px,transparent 1.45px)`,
  backgroundSize: `${spacing}px ${spacing}px`,
  maskImage: 'radial-gradient(ellipse,black 25%,transparent 77%)',
});

export type CuePoint = [number, number, number]; // click frame and position
export function Pointer({
  f,
  points,
  initial,
  light = false,
  linger = 22,
}: {
  f: number;
  points: CuePoint[];
  initial: [number, number];
  light?: boolean;
  linger?: number;
}) {
  let [x, y] = initial,
    down = 0;
  const start = points[0][0],
    end = points[points.length - 1][0];
  if (f < start - 29 || f > end + linger) return null;
  points.forEach(([at, tx, ty], i) => {
    const p = ease(f, Math.max(at - 29, i ? points[i - 1][0] + 5 : -100), at - 3);
    x += (tx - x) * p;
    y += (ty - y) * p - 32 * Math.sin(p * Math.PI);
    down += pulse(f, at, 2.75);
  });
  return (
    <div style={{ ...pos(0, 0), opacity: range(f, start - 29, end + linger, 9), zIndex: 10 }}>
      {points.map(([at, tx, ty]) =>
        f >= at && f < at + 18 ? (
          <div
            key={at}
            style={{
              ...pos(tx - 49, ty - 49, 98, 98),
              borderRadius: '50%',
              opacity: 1 - fade(f, at, 17),
              transform: `scale(${pop(f, at, 22)})`,
              border: '4px solid ' + (light ? cream : orange),
              background: light ? '#fff3' : '#fc671b25',
            }}
          />
        ) : null,
      )}
      <svg
        width="56"
        height="64"
        viewBox="0 0 48 56"
        style={{
          ...pos(x - 6, y - 6),
          filter: 'drop-shadow(0 5px 7px #0005)',
          transformOrigin: '12% 12%',
          transform: `scale(${1 - 0.23 * down})`,
        }}
      >
        <path
          d="M5 5L41 30L24 32L15 47Z"
          fill={light ? cream : ink}
          stroke={light ? '#231a26' : 'white'}
          strokeWidth="3.2"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}
// Finite sequence of ray-traced frames. No interpolation of the 3D shape.
export function Glass({ frame, x, y, size }: { frame: number; x: number; y: number; size: number }) {
  return (
    <Img
      style={pos(x - size / 2, y - size / 2, size, size)}
      src={staticFile('glass/' + String(frame).padStart(3, '0') + '.png')}
    />
  );
}
