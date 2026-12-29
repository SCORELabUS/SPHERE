import { ArrowUpRight, Check, ChevronLeft, Minus, MoreHorizontal } from 'lucide-react';
import { AbsoluteFill } from 'remotion';
import { Brands, ease, F, mono, Pointer, pos, pulse, ramp, row, Tomato, type } from '../src/motion';
import { FocusDial, DailyAllowance } from './Unlock';
import { Camera, fill, flame, ivory, Reflections } from './Photography';

function Draft({ t }: { t: number }) {
  const line = 'Across the street, another heart appeared.';
  const typed = [
    47.79, 47.9, 47.98, 48.08, 48.13, 48.17, 48.25, 48.3, 48.36, 48.41, 48.48, 48.56, 48.63, 48.68, 48.73,
    48.77, 48.84, 48.87, 48.98, 49.15, 49.23, 49.31, 49.42, 49.5, 49.55, 49.6, 49.64, 49.74, 49.83, 49.95,
    50.06, 50.12, 50.18, 50.32, 50.45, 50.52, 50.63, 50.76, 50.88, 51.01, 51.09, 51.32,
  ];
  const count = typed.filter((x) => t >= x).length;
  const cursor = t > 51.4 || count === 0 ? Math.cos(t * 6.6) > -0.24 : true;
  return (
    <div style={{ ...fill, background: '#202422', color: '#f6e6cb' }}>
      <div
        style={{
          ...pos(0, 0, 1147, 73),
          ...row,
          padding: '0 38px',
          borderBottom: '1px solid #eee2ca25',
          justifyContent: 'space-between',
          color: '#ddd4c4',
        }}
      >
        <div style={{ ...row, gap: 14, ...type(20, 500, -0.02) }}>
          <ChevronLeft size={20} /> Manuscripts
        </div>
        <div style={{ ...row, gap: 10, fontSize: 17 }}>
          <Check size={17} /> Saved <MoreHorizontal style={{ marginLeft: 24 }} />
        </div>
      </div>
      <div style={{ ...pos(132, 128, 909), fontFamily: 'Baskerville,Georgia,serif' }}>
        <div style={{ fontSize: 63, letterSpacing: -1.8, fontStyle: 'italic' }}>Across the Street</div>
        <div style={{ height: 1, width: 72, background: '#f7b57c8c', margin: '31px 0 43px' }} />
        <div style={{ fontSize: 40, lineHeight: 1.47, letterSpacing: -0.52 }}>
          She drew a heart on the misted glass.
          <br />
          Then she waited.
          <div style={{ marginTop: 25, whiteSpace: 'nowrap', color: '#fff2d8' }}>
            {line.slice(0, count)}
            <span
              style={{
                display: 'inline-block',
                height: 43,
                verticalAlign: 'middle',
                width: 2,
                opacity: cursor ? 1 : 0,
                background: '#ffaf68',
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function TomatoTimer({ t }: { t: number }) {
  const enter = ease(t, 8.49, 8.98);
  const out = ease(t, 47.86, 48.22);
  const rejecting = pulse(t, 10.93, 0.17);
  const p = enter * (1 - out);
  return (
    <>
      <div style={{ ...fill, opacity: p, background: '#0f161ade' }} />
      <div
        style={{
          ...pos(152, 51, 844, 600),
          background: 'radial-gradient(ellipse at 8% 118%,#293738,#1b2529 66%,#212b2d)',
          borderRadius: 28,
          boxShadow: '0 40px 60px #0006,inset 0 0 0 1.3px #b0d3cf40',
          color: '#f6e8d1',
          opacity: p,
          transform: `translate(${rejecting * 3.5 * Math.sin(38 * (t - 10.88))}px,${(1 - p) * 58}px) scale(${0.905 + 0.095 * p})`,
        }}
      >
        <div
          style={{
            ...pos(0, 0, 844, 99),
            ...row,
            padding: '0 37px',
            gap: 12,
            borderBottom: '1px solid #ceded526',
          }}
        >
          <Tomato size={35} />
          <span style={type(31, 625, -0.044)}>TomatoMeter</span>
          <span style={{ ...type(22, 490, -0.015), marginLeft: 'auto', color: '#d0d8ce' }}>Ana</span>
          <span style={{ height: 5, width: 5, borderRadius: 5, background: '#849499' }} />
          <span style={{ ...type(22, 590, -0.02) }}>Basic</span>
          <Minus size={23} style={{ marginLeft: 26 }} />
        </div>
        <FocusDial t={t} elapsed={Math.max(0, Math.floor(t - 46.53))} />
        <DailyAllowance t={t} rejecting={rejecting} />
        <Pointer
          light
          f={F(t)}
          initial={[750, 516]}
          points={[[F(t < 40 ? 10.88 : 46.53), 642, 402]]}
          linger={16}
        />
      </div>
    </>
  );
}

export function Laptop({ t }: { t: number }) {
  const initial = t < 8.3;
  const back = t >= 40;
  const lens = initial
    ? 1.15 + 0.059 * (t - 5.3)
    : back
      ? 1.47 - 0.21 * ease(t, 43.2, 46.6) + 0.31 * ease(t, 47, 48.44)
      : 1.09 + 0.155 * ease(t, 8.49, 10.94) + 0.172 * ease(t, 11.96, 13.78);
  const pan = back
    ? 82 * (1 - ease(t, 43, 46.6)) - 26 * ease(t, 47.2, 48.5)
    : initial
      ? -41
      : 70 * ease(t, 11.91, 13.79);
  const tilt = t > 47 ? ease(t, 47.48, 48.6) : 0;
  return (
    <Camera shot="screen" t={t} zoom={lens} x={836 + pan} y={467 + tilt * 58}>
      <div
        style={{ ...pos(263, 110, 1147, 703), background: '#1e2525', borderRadius: 7, overflow: 'hidden' }}
      >
        <Draft t={t} />
        {t >= 8.45 && t < 48.23 ? <TomatoTimer t={t} /> : null}
        <Reflections t={t} />
      </div>
    </Camera>
  );
}

export function Resolution({ t }: { t: number }) {
  const logo = ease(t, 54.58, 55.45);
  const first = ease(t, 54.99, 55.9);
  const last = ease(t, 55.29, 56.25);
  const address = ramp(t, 56.25, 56.94);
  return (
    <AbsoluteFill>
      <Camera
        shot="ending"
        t={t}
        zoom={1.142 - 0.016 * (t - 53.28)}
        x={900 - 9 * (t - 53.28)}
        y={456}
        blur={2 * (1 - ease(t, 53.1, 53.77))}
      />
      <div
        style={{
          ...fill,
          background: 'linear-gradient(90deg,#061317de 0%,#07141693 39%,transparent 67%)',
          opacity: logo,
        }}
      />
      <div style={{ ...pos(131, 268), opacity: logo, transform: 'translateY(' + (1 - logo) * 24 + 'px)' }}>
        <Brands light size={36} />
      </div>
      <div
        style={{
          ...pos(124, 395),
          ...type(100, 530, -0.063),
          color: ivory,
          opacity: first,
          transform: 'translateY(' + (1 - first) * 26 + 'px)',
        }}
      >
        Update the pricing.
      </div>
      <div
        style={{
          ...pos(124, 495),
          fontFamily: 'Baskerville,Georgia,serif',
          fontSize: 116,
          fontStyle: 'italic',
          letterSpacing: -4.8,
          color: '#ffaf73',
          opacity: last,
          transform: 'translateY(' + (1 - last) * 22 + 'px)',
        }}
      >
        Not the code.
      </div>
      <div
        style={{
          ...pos(133, 713),
          ...row,
          gap: 21,
          color: ivory,
          fontFamily: mono,
          letterSpacing: -1,
          fontSize: 36,
          opacity: address,
        }}
      >
        sphere.score.us.es <ArrowUpRight size={40} color={flame} />
      </div>
    </AbsoluteFill>
  );
}
