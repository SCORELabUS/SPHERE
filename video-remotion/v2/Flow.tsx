import type { ReactNode } from 'react';
import { AbsoluteFill, interpolateColors } from 'remotion';
import { Check, Monitor, Server } from 'lucide-react';
import { Brand, Glass, center, cream, orange, pos, pulse, ramp, row, tech, type } from '../src/motion';

const mint = '#a4f5d8';
const bevel =
  'linear-gradient(128deg,#f7d6ae 0%,#7d7767 10%,#2e4144 24%,#131c20 48%,#516769 79%,#b2c2b9 89%,#253133 100%)';
const brushed = 'repeating-linear-gradient(0deg,#e4ffff06 0 1px,#0002 1px 3px,transparent 3px 5px)';

function glide(t: number, start: number, end: number) {
  return (1 - Math.cos(Math.PI * ramp(t, start, end))) / 2;
}

// The tracks are recessed into a single plate. Each pulse leaves a thin illuminated trace.
function Trace({ path, progress }: { path: string; progress: number }) {
  const length = Math.min(progress, 0.23);
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={path} transform="translate(0 3)" stroke="#94b1ac55" strokeWidth={21} />
      <path d={path} stroke="#03090b" strokeWidth={21} />
      <path d={path} stroke="#614634" strokeWidth={6} />
      {progress > 0 && (
        <>
          <path d={path} pathLength={1} strokeDasharray={progress + ' 2'} stroke={orange} strokeWidth={6} />
          <path d={path} pathLength={1} strokeDasharray={progress + ' 2'} stroke="#ffc896" strokeWidth={2} />
          <g opacity={1 - glide(progress, 0.93, 1)}>
            {[86, 54, 28, 11, 5].map((width, i) => (
              <path
                key={width}
                d={path}
                pathLength={1}
                strokeDasharray={length + ' 2'}
                strokeDashoffset={length - progress}
                stroke={i < 3 ? '#ff5508' : i === 3 ? '#ffad5f' : '#fff8e8'}
                strokeOpacity={[0.045, 0.09, 0.22, 1, 1][i]}
                strokeWidth={width}
              />
            ))}
          </g>
        </>
      )}
    </g>
  );
}

function Board({ t }: { t: number }) {
  return (
    <svg width={4800} height={2000} style={pos(0, 0)}>
      <defs>
        <pattern id="v2-vents" width="23" height="23" patternUnits="userSpaceOnUse">
          <circle cx={7} cy={8} r={3.2} fill="#b2c7be" opacity={0.13} />
          <circle cx={7} cy={7} r={3.2} fill="#070b0c" opacity={0.86} />
        </pattern>
        <pattern id="v2-traces" width="970" height="600" patternUnits="userSpaceOnUse">
          <rect x={610} y={80} width={299} height={184} fill="url(#v2-vents)" />
          {Array.from({ length: 9 }, (_, i) => (
            <g key={i} transform={`translate(${i * 21} ${i * 21})`}>
              <path
                d="M0 572 H160 L231 501 V237 L318 150 H497"
                stroke="#708988"
                strokeWidth={3}
                fill="none"
              />
              <circle cx={497} cy={150} r="7" stroke="#98a49c" strokeWidth={3} fill="#0a1014" />
            </g>
          ))}
        </pattern>
      </defs>
      <g opacity=".28">
        <rect y={0} width={4800} height={810} fill="url(#v2-traces)" />
        <rect width={4800} height={810} transform="translate(0 2000) scale(1 -1)" fill="url(#v2-traces)" />
      </g>
      {[-1, 1].map((side) => (
        <g key={side} transform={`translate(0 1000) scale(1 ${side})`}>
          {[0, 1, 2, 3].map((i) => (
            <path
              key={i}
              fill="none"
              stroke="#9cacab"
              opacity=".18"
              strokeWidth="2.5"
              transform={`translate(0 ${36 + 14 * i})`}
              d="M0 0 H1020 L1088 68 H1330 L1398 0 H1998 L2070 72 H2266 L2338 0 H2760"
            />
          ))}
        </g>
      ))}
      <Trace path="M950 1000 H1510" progress={glide(t, 0.24, 1.65)} />
      <Trace path="M1920 1000 H2460" progress={glide(t, 3.16, 4.68)} />
      <Trace
        path="M2990 1000 H3110 Q3170 1000 3170 940 V816 Q3170 756 3230 756 H3520"
        progress={glide(t, 5.97, 7.08)}
      />
      <Trace
        path="M2990 1000 H3110 Q3170 1000 3170 1060 V1184 Q3170 1244 3230 1244 H3520"
        progress={glide(t, 6.38, 7.83)}
      />
    </svg>
  );
}

// The polished lip, deep sidewall and inset lens share the same key light.
function Module({
  x,
  y,
  w,
  h,
  children,
  glow,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  children: ReactNode;
  glow: number;
}) {
  return (
    <div
      style={{
        ...pos(x - w / 2, y - h / 2, w, h),
        borderRadius: 42,
        background: bevel,
        boxShadow:
          '0 3px 1px #425155,0 16px 0 #121b1e,0 19px 0 #283337,0 22px 0 #070e10,0 35px 36px #000b,0 55px 110px #0007',
      }}
    >
      <div
        style={{
          ...pos(-130, -130, w + 260, h + 260),
          background: 'radial-gradient(ellipse,#fa520f88,transparent 70%)',
          opacity: glow,
        }}
      />
      <div
        style={{
          ...pos(4, 4, w - 8, h - 8),
          borderRadius: 38,
          background: brushed + ',linear-gradient(135deg,#38474a,#182428 60%,#1a292e)',
          boxShadow: 'inset 0 2px 1px #fff2,inset 0 -2px 1px #000a',
        }}
      />
      <div
        style={{
          ...pos(17, 17, w - 34, h - 34),
          borderRadius: 28,
          background: 'linear-gradient(126deg,#202f33,#0b161a 48%,#0f2024 95%)',
          boxShadow: '0 2px 2px #9ba7a780,inset 0 0 0 2px #020709,inset 0 6px 19px #0009',
        }}
      />
      {children}
      <div
        style={{
          ...pos(15, 15, w - 30, h - 30),
          borderRadius: 30,
          background: 'linear-gradient(116deg,#fff4cf10 2%,transparent 28%,#d0fbff08 50%,transparent 51%)',
        }}
      />
    </div>
  );
}

function Source({ t }: { t: number }) {
  return (
    <div style={pos(520, 760, 480, 480)}>
      <div
        style={{
          ...pos(0, 0, 480, 480),
          borderRadius: '50%',
          background: bevel,
          boxShadow: '0 16px 0 #0b0e0f,0 18px 0 #424848,0 38px 65px #000c',
        }}
      />
      <div
        style={{
          ...pos(5, 5, 470, 470),
          borderRadius: '50%',
          background: 'repeating-conic-gradient(#ecb37d99 0 .35deg,transparent .35deg 5deg),#1a2020',
          boxShadow: 'inset 0 0 0 6px #1d2526',
        }}
      />
      <div
        style={{
          ...pos(26, 26, 428, 428),
          borderRadius: '50%',
          background: 'radial-gradient(#ca3a10,#3d1a0e 54%,#130f0c 68%)',
          border: '3px solid #d76628',
          boxShadow: '0 0 43px #ff551472,inset 0 0 56px #ff601333',
        }}
      />
      <Glass frame={Math.min(247, 150 + Math.round(t * 30))} x={240} y={238} size={494} />
      <div style={{ ...pos(0, 536, 480, 64), ...center }}>
        <Brand size={55} light />
      </div>
    </div>
  );
}

function Processor({ t }: { t: number }) {
  const scan = glide(t, 1.52, 3.02);
  const verified = glide(t, 2.91, 3.22);
  const tint = interpolateColors(verified, [0, 1], ['#ff9e57', mint]);
  return (
    <>
      {[0, 90, 180, 270].map((angle) => (
        <div
          key={angle}
          style={{
            ...pos(1494, 718, 432, 56),
            transformOrigin: '216px 282px',
            transform: `rotate(${angle}deg)`,
            background:
              'repeating-linear-gradient(90deg,#06090a 0 3px,#95826c 3px 6px,#d6cab0 6px 10px,#756350 10px 14px,#292e30 14px 17px,transparent 17px 24px)',
            boxShadow: 'inset 0 -30px 25px #000b',
          }}
        />
      ))}
      <Module x={1710} y={1000} w={490} h={490} glow={pulse(t, 1.53, 0.41)}>
        <div className="space-chip" style={{ ...pos(0, 121, 490, 98), ...center }}>
          <style>{'.space-chip img { mix-blend-mode: normal !important; }'}</style>
          <Brand size={59} space light />
        </div>
        <div
          style={{
            ...pos(72, 250, 346, 9),
            background: '#020709',
            borderRadius: 6,
            boxShadow: '0 2px 1px #fff2',
          }}
        >
          <div
            style={{
              ...pos(0, 0, 346 * scan, 9),
              borderRadius: 6,
              background: tint,
              boxShadow: scan ? `0 0 20px ${tint}` : undefined,
            }}
          />
        </div>
        <div
          style={{
            ...pos(0, 286, 490, 76),
            ...center,
            ...type(40, 490, -0.03),
            color: '#ecc39b',
            opacity: glide(t, 1.28, 1.68),
            overflow: 'hidden',
          }}
        >
          <div style={{ ...pos(0, -64 * verified, 490, 76), ...center, opacity: 1 - verified }}>
            Validating plan
          </div>
          <div
            style={{
              ...pos(0, 64 * (1 - verified), 490, 76),
              ...center,
              gap: 12,
              color: mint,
              opacity: verified,
            }}
          >
            <Check size={43} strokeWidth={2.3} /> Plan validated
          </div>
        </div>
      </Module>
    </>
  );
}

function Contract({ t }: { t: number }) {
  const update = glide(t, 4.4, 5.14);
  const carry = glide(t, 4.95, 5.5);
  return (
    <Module x={2720} y={1000} w={628} h={450} glow={pulse(t, 4.65, 0.44)}>
      <div style={{ ...pos(68, 70, 492, 60), ...row, justifyContent: 'space-between' }}>
        <span style={type(45, 540, -0.044)}>Ana’s contract</span>
        <span style={{ ...tech(30), color: '#ffd19e' }}>Basic</span>
      </div>
      <div style={{ ...pos(68, 154, 492, 137), ...row, alignItems: 'baseline', gap: 20, ...type(120, 560) }}>
        3<span style={{ ...type(47, 450), color: '#c0cecb' }}>of</span>
        <div
          style={{
            position: 'relative',
            width: 90,
            height: 126,
            overflow: 'hidden',
            alignSelf: 'center',
            color: interpolateColors(update, [0, 1], ['#ff9960', mint]),
          }}
        >
          <div style={{ transform: `translateY(${-126 * update}px)`, lineHeight: '126px' }}>
            3<br />5
          </div>
        </div>
        <span style={{ ...type(47, 450), color: '#c0cecb' }}>used</span>
      </div>
      <div style={{ ...pos(68, 309, 492, 26), ...row, gap: 12 }}>
        {[0, 1, 2, 3, 4].map((i) => (
          <div
            key={i}
            style={{
              height: 23,
              width: i < 3 ? 156 - 67.2 * update : 88.8 * update,
              marginLeft: i < 3 ? 0 : -12 * (1 - update),
              flexShrink: 0,
              borderRadius: 5,
              background: i < 3 ? 'linear-gradient(#ffc987,#fa650e)' : '#35494a',
              boxShadow: i < 3 ? '0 0 18px #ff6b174d' : 'inset 0 2px 4px #0007,0 1px 1px #fff3',
            }}
          />
        ))}
      </div>
      <div
        style={{
          ...pos(68, 355 + 12 * (1 - carry), 492, 43),
          ...row,
          ...type(33, 510, -0.025),
          gap: 12,
          opacity: carry,
          color: mint,
        }}
      >
        <Check size={34} strokeWidth={2.4} /> Usage carried over
      </div>
    </Module>
  );
}

function Endpoint({ t, server }: { t: number; server: boolean }) {
  const when = server ? 7.74 : 6.99;
  const light = glide(t, when - 0.14, when + 0.33);
  const Icon = server ? Server : Monitor;
  return (
    <Module x={3730} y={server ? 1244 : 756} w={538} h={332} glow={pulse(t, when, 0.45)}>
      <div style={{ ...pos(64, 57, 412, 73), ...row, gap: 22, ...type(51, 540, -0.035), color: '#edf1ed' }}>
        <Icon size={60} strokeWidth={1.7} />
        {server ? 'Backend' : 'Frontend'}
        <div
          style={{
            width: 19,
            height: 19,
            marginLeft: 'auto',
            borderRadius: '50%',
            opacity: light,
            background: mint,
            boxShadow: '0 0 15px #a4f5d891,0 0 55px #7fffd4af',
          }}
        />
      </div>
      <div style={{ ...pos(64, 146, 430, 115), ...row, gap: 24, ...type(105, 570) }}>
        <span
          style={{
            display: 'inline-block',
            height: 112,
            overflow: 'hidden',
            alignSelf: 'center',
            color: interpolateColors(light, [0, 1], ['#819292', mint]),
          }}
        >
          <span style={{ display: 'block', lineHeight: '112px', transform: `translateY(${-112 * light}px)` }}>
            3<br />5
          </span>
        </span>
        <span style={{ ...type(44, 440, -0.039), marginTop: 37, color: '#d5ddda' }}>sessions/day</span>
      </div>
    </Module>
  );
}

export function Flow({ t }: { t: number }) {
  const scan = glide(t, 0.14, 2.49);
  const update = glide(t, 2.99, 5.34);
  const follow = glide(t, 5.55, 7.76);
  const cameraX = 1210 + 456 * scan + 977 * update + 450 * follow + 11 * t;
  const cameraY = 1026 - 36 * scan + 23 * update - 16 * follow;
  const zoom = 1.117 + 0.31 * scan - 0.075 * update - 0.274 * follow + 0.043 * glide(t, 7.7, 10.3);
  const incline = 22 - 10 * scan + 4 * update - 9 * follow;
  const roll = -4 + 3.6 * scan - 1.7 * update + 2.1 * follow;
  const yaw = -5 + 5 * scan - 2.2 * update + 3 * follow;
  return (
    <AbsoluteFill
      style={{ overflow: 'hidden', background: '#0b1113', color: cream, fontVariantNumeric: 'tabular-nums' }}
    >
      <div
        style={{
          ...pos(960 - cameraX, 540 - cameraY, 4800, 2000),
          transformOrigin: `${cameraX}px ${cameraY}px`,
          transform: `perspective(3150px) rotateX(${incline}deg) rotateY(${yaw}deg) rotateZ(${roll}deg) scale(${zoom})`,
          background: [
            'radial-gradient(ellipse at 13% 37%, #8e48233d, transparent 29%)',
            'radial-gradient(ellipse at 68% 62%, #1f4852ab, transparent 45%)',
            'linear-gradient(133deg,#1a2528,#10191d 60%,#182629)',
          ].join(','),
        }}
      >
        <Board t={t} />
        {t < 4.4 && <Source t={t} />}
        <Processor t={t} />
        <Contract t={t} />
        <Endpoint t={t} server={false} />
        <Endpoint t={t} server />
      </div>
      <AbsoluteFill
        style={{
          background: [
            `radial-gradient(ellipse at ${23 - t * 2}% -18%,#ffb46a42,transparent 51%)`,
            'radial-gradient(ellipse at 99% 100%,#2f798926,transparent 55%)',
            'radial-gradient(ellipse,#0000 42%,#0205074a 73%,#020507b0 108%)',
          ].join(','),
        }}
      />
    </AbsoluteFill>
  );
}
