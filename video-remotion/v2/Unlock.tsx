import { LockKeyhole, Pause, Play } from 'lucide-react';
import { interpolateColors } from 'remotion';
import { center, ease, pos, pulse, ramp, row, type } from '../src/motion';

const amber = '#ff8a52';
const mint = '#91e3bd';
const pale = '#f6e8d1';
const mix = (a: string, b: string, p: number) => interpolateColors(p, [0, 1], [a, b]);
const fade = (t: number, from: number, to: number) => (1 - Math.cos(Math.PI * ramp(t, from, to))) / 2;

export function FocusDial({ t, elapsed }: { t: number; elapsed: number }) {
  // Only elapsed time affects the length of the ring. The plan change is a light pass over it.
  const remaining = Math.max(0, 1 - elapsed / 1500);
  const progress = fade(t, 41.68, 43.36);
  const angle = 2 * Math.PI * progress;
  const x = 200 + 167 * Math.sin(angle);
  const y = 200 - 167 * Math.cos(angle);
  const shine = fade(t, 41.54, 41.98) * (1 - fade(t, 43.26, 43.96));
  const settle = pulse(t, 43.36, 0.24);
  const arc = { cx: 200, cy: 200, r: 167, fill: 'none', transform: 'rotate(-90 200 200)', pathLength: 1 };
  const duration = mix(amber, mint, fade(t, 42.03, 42.93));
  return (
    <div style={{ ...pos(43, 147, 393, 393), ...center }}>
      <svg
        viewBox="0 0 400 400"
        style={{ width: '100%', height: '100%', position: 'absolute', overflow: 'visible' }}
      >
        <defs>
          <radialGradient id="dial-halo">
            <stop stopColor="#f2fff5" stopOpacity="0.82" />
            <stop offset=".24" stopColor="#8dffce" stopOpacity=".36" />
            <stop offset=".61" stopColor="#71ffc5" stopOpacity=".09" />
            <stop offset="1" stopColor="#71ffc5" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="200" cy="200" r="167" stroke="#596563" strokeWidth="1.5" fill="none" />
        {Array.from({ length: 60 }, (_, i) => {
          const passing = shine * pulse(progress, i / 60, 0.063);
          return (
            <line
              key={i}
              x1={200}
              x2={200}
              y1={14 - 3 * passing}
              y2={i % 5 ? 20 : 28}
              stroke={mix(i % 5 ? '#778685' : pale, '#ddffed', passing)}
              strokeWidth={i % 5 ? 1.4 : 2.5}
              transform={`rotate(${i * 6},200,200)`}
            />
          );
        })}
        <circle
          {...arc}
          stroke={progress < 1 ? amber : mint}
          strokeWidth={6}
          opacity={progress < 1 ? 0.6 : 1}
          strokeDasharray={`${remaining * ease(t, 8.71, 9.75)} 1`}
        />
        {progress > 0 && progress < 1 && (
          <circle
            {...arc}
            stroke={mint}
            strokeWidth={6}
            strokeDasharray={`${progress} 1`}
            strokeLinecap="round"
          />
        )}
        {shine > 0 && (
          <g opacity={shine}>
            {[0.16, 0.1, 0.06, 0.025].map((length, i) => (
              <circle
                key={length}
                {...arc}
                stroke={i < 2 ? mint : '#f0fff9'}
                strokeWidth={[26, 13, 6, 4][i]}
                opacity={[0.06, 0.12, 0.42, 0.85][i]}
                strokeDasharray={`${Math.min(length, progress)} 2`}
                strokeLinecap="round"
                strokeDashoffset={Math.min(0, length - progress)}
              />
            ))}
            <circle cx={x} cy={y} r={88} fill="url(#dial-halo)" opacity=".46" />
            <circle cx={x} cy={y} r={31 + 16 * settle} fill="url(#dial-halo)" />
          </g>
        )}
        <circle r={7 + 2 * settle} fill={mix(amber, mint, fade(t, 41.55, 41.86))} cx="200" cy="33" />
        {shine > 0 && <circle cx={x} cy={y} r={6.5 + settle} fill="#f4fff5" opacity={shine} />}
      </svg>
      <div style={{ ...type(22, 450, 0.08), position: 'absolute', top: 114, color: '#b5c2be' }}>FOCUS</div>
      <div style={{ ...type(85, 500, -0.063), marginTop: 2 }}>
        {elapsed ? '24:' + (60 - elapsed) : '25:00'}
      </div>
      <div style={{ ...type(23, 460, -0.02), position: 'absolute', top: 258, color: duration }}>
        {t >= 46.53 ? 'In progress' : '25 minutes'}
      </div>
    </div>
  );
}

function SessionSlot({ index, t }: { index: number; t: number }) {
  const used = index < 3;
  const start = used ? 42.02 + index * 0.145 : 42.69 + (index - 3) * 0.245;
  const color = used ? mix(amber, mint, fade(t, start, start + 0.6)) : mint;
  const reveal = used ? 1 : ease(t, start, start + 0.61);
  const light = pulse(t, start + 0.35, 0.215);
  return (
    <div
      style={{
        width: 56,
        height: 12,
        borderRadius: 8,
        position: 'relative',
        background: used ? color : 'transparent',
        opacity: used ? 1 : fade(t, start, start + 0.28),
        border: used ? 'none' : '2px solid ' + mint,
        boxShadow: `0 0 ${12 + light * 9}px rgba(127,255,194,${light * 0.42})`,
        transformOrigin: used ? 'center' : 'left center',
        transform: `scale(${reveal * (1 + (used ? 0.02 : 0.065) * light)}, ${1 + 0.23 * light})`,
      }}
    >
      {used && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: 8,
            color,
            boxShadow: '0 0 12px currentColor',
            opacity: 0.21,
          }}
        />
      )}
    </div>
  );
}

export function DailyAllowance({ t, rejecting }: { t: number; rejecting: number }) {
  const roll = fade(t, 42.34, 42.99);
  const highlight = fade(t, 42.44, 42.9) * (1 - fade(t, 43.49, 44.19));
  const button = fade(t, 42.93, 43.71);
  const leave = fade(t, 42.92, 43.33);
  const arrive = fade(t, 43.22, 43.71);
  const running = t >= 46.53;
  const lift = pulse(t, 43.62, 0.25);
  return (
    <div style={pos(479, 201, 322)}>
      <div style={{ ...type(26, 500, -0.022), color: '#b8c8c6' }}>Daily sessions</div>
      <div style={{ ...row, marginTop: 14, ...type(37, 560, -0.036), whiteSpace: 'pre' }}>
        {'3 of '}
        <span
          style={{
            position: 'relative',
            display: 'inline-block',
            overflow: 'hidden',
            color: mix(pale, mint, highlight),
          }}
        >
          <span style={{ display: 'block', transform: `translateY(${-100 * roll}%)` }}>3</span>
          <span
            style={{ position: 'absolute', left: 0, top: 0, transform: `translateY(${100 * (1 - roll)}%)` }}
          >
            5
          </span>
        </span>
        {' used'}
      </div>
      <div style={{ ...row, gap: 10, marginTop: 29 }}>
        {[0, 1, 2, 3, 4].map((i) => (
          <SessionSlot key={i} index={i} t={t} />
        ))}
      </div>
      <div
        style={{
          ...center,
          width: 320,
          marginTop: 51,
          height: 72,
          borderRadius: 36,
          position: 'relative',
          overflow: 'hidden',
          background: mix('#354043', mint, button),
          border: '1.5px solid ' + (rejecting > 0.18 ? amber : '#b7c3ba38'),
          boxShadow: `0 0 34px rgba(118,255,187,${0.26 * lift})`,
          ...type(24, 590, -0.025),
          transform: `scale(${1 + 0.018 * lift - 0.045 * pulse(t, 46.53, 0.11)})`,
        }}
      >
        {leave < 1 && (
          <div
            style={{
              ...center,
              gap: 12,
              color: pale,
              position: 'absolute',
              transform: `translateY(${-26 * leave}px)`,
              opacity: 1 - leave,
            }}
          >
            <LockKeyhole size={23} /> Daily limit reached
          </div>
        )}
        {arrive > 0 && (
          <div
            style={{
              ...center,
              gap: 12,
              color: '#102924',
              position: 'absolute',
              transform: `translateY(${24 * (1 - arrive)}px)`,
              opacity: arrive,
            }}
          >
            {running ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
            {running ? 'Pause' : 'Start session'}
          </div>
        )}
      </div>
    </div>
  );
}
