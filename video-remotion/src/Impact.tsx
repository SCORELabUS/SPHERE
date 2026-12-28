import { AbsoluteFill, Img, staticFile, useCurrentFrame } from 'remotion';
import { ArrowUpRight } from 'lucide-react';
import {
  Brands,
  cream,
  ease,
  fade,
  Glass,
  highlight,
  Lift,
  Phrase,
  pop,
  pos,
  ramp,
  row,
  type,
} from './motion';

const messages = [
  ['Less technical', 'debt.', 'Zero redeploys for this change.'],
  ['Instant', 'access.', 'Permissions follow the plan.'],
  ['One click', 'to upgrade.', 'Less friction at the point of conversion.'],
];
export function Impact() {
  const f = useCurrentFrame();
  const index = Math.floor(f / 90),
    t = f % 90;
  const [headline, emphasis, support] = messages[index];
  const scale = [2160, 1870, 1250][index] - 140 * ramp(t, 0, 93) - 150 * pop(t, 0, 30);
  const x = [1640, 1530, 1415][index],
    y = [900, 380, 478][index];
  return (
    <AbsoluteFill style={{ background: '#0e0d0e', overflow: 'hidden' }}>
      <AbsoluteFill
        style={{ background: 'radial-gradient(ellipse at 77% 55%,#693519, #291710 32%, transparent 67%)' }}
      />
      <Glass frame={f + 150} x={x + 90 * ease(t, 0, 90, 1, 0)} y={y + 95 * ramp(t, 0, 90)} size={scale} />
      <AbsoluteFill
        style={{ background: 'linear-gradient(90deg,#0e0d0e 4%,#0e0d0eef 23%,#0e0d0ebd 42%,#0e0d0e00 67%)' }}
      />
      <div style={{ ...pos(132, 312), opacity: 1 - fade(t, 81, 9) }}>
        <Phrase f={t} label={headline} size={index === 0 ? 121 : 133} />
        <Lift f={t} at={7} style={{ ...type(144, 555, -0.071), ...highlight, paddingBottom: 24 }}>
          {emphasis}
        </Lift>
        <Lift f={t} at={17} dy={23} style={{ ...type(41, 445, -0.034), color: '#e6dfda', marginTop: 33 }}>
          {support}
        </Lift>
      </div>
    </AbsoluteFill>
  );
}

export function Close() {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: '#100f0e', overflow: 'hidden' }}>
      <Img
        src={staticFile('horizon.webp')}
        style={{
          ...pos(0, 0, 1920, 1080),
          objectFit: 'cover',
          transform: `scale(${1.01 + 0.11 * (1 - f / 180)})`,
          transformOrigin: '72% 47%',
        }}
      />
      <AbsoluteFill
        style={{
          background:
            'linear-gradient(90deg,#080808ad 0%,#10101166 36%,transparent 69%),linear-gradient(0deg,#0807065a,transparent 50%)',
        }}
      />
      <div style={{ ...pos(129, 292), transform: `translateY(${(-12 * f) / 180}px)` }}>
        <Lift f={f} at={2}>
          <Brands size={37} light />
        </Lift>
        <Phrase f={f} at={10} label="Try SPHERE." size={117} style={{ marginTop: 66 }} />
        <Lift
          f={f}
          at={29}
          style={{
            ...row,
            width: 'fit-content',
            gap: 33,
            borderRadius: 80,
            background: cream,
            padding: '26px 40px',
            color: '#1d1916',
            marginTop: 40,
          }}
        >
          <span style={type(43, 580, -0.042)}>sphere.score.us.es</span>
          <ArrowUpRight
            color="#da470e"
            size={49}
            strokeWidth={2.2}
            style={{ transform: `translate(${5 * ease(f, 54, 86)}px,${-5 * ease(f, 54, 86)}px)` }}
          />
        </Lift>
      </div>
      <AbsoluteFill style={{ background: '#080807', opacity: ease(f, 164, 180) }} />
    </AbsoluteFill>
  );
}
