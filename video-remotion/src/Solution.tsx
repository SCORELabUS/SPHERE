import { AbsoluteFill, useCurrentFrame } from 'remotion';
import {
  Check,
  CloudUpload,
  CodeXml,
  Fingerprint,
  FolderGit2,
  GripVertical,
  Monitor,
  Server,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  Back,
  Brands,
  Brand,
  center,
  cream,
  dots,
  ease,
  edit,
  F,
  fade,
  Glass,
  ink,
  Lift,
  mint,
  Phrase,
  Pointer,
  pop,
  pos,
  pulse,
  ramp,
  row,
  scene,
  softShadow,
  tech,
  type,
} from './motion';
import pricing from './pricing.json';

export function Reveal() {
  const f = useCurrentFrame();
  const a = pop(f, -1, 41);
  return (
    <AbsoluteFill style={{ overflow: 'hidden' }}>
      <Back f={f} bright />
      <div style={{ ...pos(720, -147, 1300, 1390), ...dots(true, 28), opacity: 0.64 }} />
      <div
        style={{
          ...pos(1042, 846, 730, 163),
          background: 'radial-gradient(ellipse, #ff75167d, #81371621 37%, transparent 67%)',
          opacity: ease(f, 0, 27, 0.05, 0.85),
        }}
      />
      <Glass
        frame={f}
        size={965 + (1 - a) * 690 + ease(f, 100, 149, 0, 83)}
        x={1398 + 33 * (1 - a)}
        y={506 + 13 * Math.cos(f / 32)}
      />
      <div style={{ ...pos(134, 299), transform: `translateX(${f * 0.12}px)` }}>
        <Lift f={f} at={4} dy={17}>
          <Brands size={33} />
        </Lift>
        <Phrase f={f} at={11} size={104} color={ink} label="Update the pricing." style={{ marginTop: 62 }} />
        <Phrase f={f} at={33} size={105} color="#df430a" label="Not the code." />
        <Lift f={f} at={57} dy={18} style={{ ...type(38, 460, -0.031), color: '#615650', marginTop: 29 }}>
          Pricing-driven self-adaptation
        </Lift>
      </div>
    </AbsoluteFill>
  );
}

const palette = [
  ['#f95819', '#cc3a05'],
  ['#e28b08', '#b36b00'],
  ['#11a997', '#0f766e'],
];
const rows = ['Daily sessions', 'Daily summary', 'Dark mode', 'Advanced analytics', 'Custom duration'];
const { plans, updatedBasic } = pricing;
export function Editor() {
  const f = useCurrentFrame();
  const [limit, daily, pub] = [edit.limit, edit.daily, edit.publish].map((t) => F(t - scene.editor));
  const expand = ease(f, 27, 58) - ease(f, 132, 165);
  const push = ease(f, 206, 234);
  const versioned = f >= pub;
  const ok = pop(f, pub, 23);
  const title = versioned ? ['Version 1.1.0', 'published.'] : ['Define each', 'rule once.'];
  const selected = [f >= limit ? updatedBasic.limit : plans[0].limit, f >= daily, false, false, false];
  return (
    <AbsoluteFill style={{ overflow: 'hidden' }}>
      <Back f={f} bright />
      <div style={{ ...pos(445, -290, 1860, 1660), ...dots(true), opacity: 0.48 }} />
      <div
        style={{
          ...pos(111, 385),
          transform: `translateX(${-35 * expand}px) scale(${1 - 0.095 * expand})`,
          transformOrigin: 'left center',
        }}
      >
        <Lift f={f}>
          <Brand size={34} />
        </Lift>
        <div style={{ marginTop: 47, opacity: f < pub ? 1 - fade(f, pub - 9, 9) : 1 }}>
          <Phrase f={versioned ? f - pub : f} at={versioned ? 0 : 7} label={title[0]} size={83} color={ink} />
          <Phrase
            f={versioned ? f - pub : f}
            at={versioned ? 4 : 11}
            label={title[1]}
            size={83}
            color="#d6430d"
          />
        </div>
      </div>
      <div
        style={{
          ...pos(715, 184, 1100, 717),
          opacity: fade(f, 0, 10),
          transform: `perspective(3000px) translateX(${-44 * expand + 135 * (1 - pop(f, 0, 30))}px) rotateY(${-12 * (1 - pop(f, 0, 30))}deg) scale(${0.93 + 0.07 * pop(f, 0, 32) + 0.101 * expand + 0.065 * push})`,
        }}
      >
        <div
          style={{
            ...pos(0, 0, 1100, 717),
            background: '#fff',
            border: '1px solid #23212b16',
            borderRadius: 32,
            overflow: 'hidden',
            boxShadow: softShadow,
          }}
        >
          <div
            style={{ ...row, height: 93, padding: '0 28px', background: '#1e1e20', color: cream, gap: 16 }}
          >
            <FolderGit2 size={29} color="#fd773f" />
            <div style={type(30, 570, -0.03)}>TomatoMeter</div>
            <div style={{ ...tech(19), color: '#d9d7d5' }}>
              v{versioned ? pricing.nextVersion : pricing.version}
            </div>
            <div
              style={{
                ...row,
                marginLeft: 'auto',
                padding: 5,
                background: '#323234',
                borderRadius: 13,
                color: '#bdbdc0',
                gap: 7,
              }}
            >
              <div style={{ ...center, width: 59 }}>
                <CodeXml size={26} />
              </div>
              <div
                style={{
                  ...center,
                  ...type(22, 530, -0.025),
                  background: '#555459',
                  color: '#fff',
                  height: 43,
                  width: 119,
                  gap: 10,
                  borderRadius: 10,
                }}
              >
                <SlidersHorizontal size={22} />
                Visual
              </div>
            </div>
            <div
              style={{
                ...center,
                ...type(23, 560, -0.02),
                width: 194,
                height: 56,
                borderRadius: 13,
                gap: 10,
                color: 'white',
                background: versioned ? '#087b68' : '#e7470b',
                transform: `scale(${1 - 0.08 * pulse(f, pub, 3)})`,
              }}
            >
              {versioned ? <Check size={25} /> : <CloudUpload size={26} />}
              {versioned ? 'Published' : 'Publish'}
            </div>
          </div>
          <div style={pos(29, 128, 1042, 552)}>
            <div style={{ ...row, alignItems: 'flex-end', height: 128 }}>
              <div style={{ width: 350, ...tech(19), color: '#6c6e74', padding: '0 0 21px 21px' }}>
                PLANS · USD / MONTH
              </div>
              {plans.map(({ name, price }, i) => (
                <div
                  key={name}
                  style={{
                    width: 230,
                    height: 125,
                    position: 'relative',
                    textAlign: 'center',
                    color: 'white',
                    paddingTop: 22,
                    marginRight: 1,
                    background: `linear-gradient(130deg,${palette[i][0]},${palette[i][1]})`,
                    borderRadius: '16px 16px 0 0',
                  }}
                >
                  <GripVertical size={22} style={{ ...pos(7, 13), opacity: 0.5 }} />
                  <div style={type(25, 600, -0.028)}>{name}</div>
                  <div style={{ ...type(36, 660, -0.045), marginTop: 10 }}>${price}</div>
                </div>
              ))}
            </div>
            {rows.map((title, index) => (
              <div
                key={title}
                style={{
                  ...row,
                  height: 83,
                  borderBottom: '1px solid #dddfe4',
                  background: index % 2 ? '#f8f9fa' : '#fff',
                }}
              >
                <div style={{ width: 350, ...type(25, 520, -0.024), paddingLeft: 21 }}>{title}</div>
                {plans.map((p, i) => {
                  const values =
                    i === 0
                      ? selected
                      : [p.limit, p.dailySummary, p.darkMode, p.advancedAnalytics, p.customPomodoroDuration];
                  const enabled = values[index],
                    switched = i === 0 && index <= 1,
                    t = index === 0 ? limit : daily;
                  const glow = switched ? pulse(f, t + 4, 15) : 0;
                  return (
                    <div
                      key={i}
                      style={{
                        ...center,
                        width: 231,
                        height: 83,
                        borderLeft: '1px solid #e7e7e7',
                        background: i === 0 ? `rgba(255,102,31,${0.04 + 0.13 * glow})` : undefined,
                      }}
                    >
                      <div
                        style={{
                          ...center,
                          transform: `scale(${1 + 0.26 * glow})`,
                          background: index === 0 ? '#fff0e7' : enabled ? '#f05516' : '#e2e5ec',
                          color: index === 0 ? '#bb3700' : enabled ? 'white' : '#717886',
                          width: index === 0 ? 84 : 35,
                          height: index === 0 ? 51 : 35,
                          borderRadius: 40,
                          ...type(30, 650, -0.03),
                        }}
                      >
                        {index === 0 ? (
                          enabled
                        ) : enabled ? (
                          <Check strokeWidth={3} size={24} />
                        ) : (
                          <X size={22} strokeWidth={2.5} />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <div
            style={{
              ...pos(0, 90, 1100, 4),
              background: '#56dfaf',
              transformOrigin: 'left',
              transform: `scaleX(${ok})`,
            }}
          />
        </div>
        <Pointer
          f={f}
          initial={[807, 522]}
          points={[
            [limit, 503, 306],
            [daily, 501, 385],
            [pub, 986, 49],
          ]}
        />
      </div>
    </AbsoluteFill>
  );
}

// One connected diagram. Moving wavefronts show the hand-off between
// the pricing repository, the runtime and the two enforcement points.
const traces = [
  { d: 'M361 534 H738', at: 33, c: '#ff803c' },
  { d: 'M1162 535 H1270 Q1310 535 1310 495 V401 Q1310 361 1350 361 H1432', at: 214, c: mint },
  { d: 'M1162 535 H1270 Q1310 535 1310 575 V689 Q1310 729 1350 729 H1432', at: 226, c: mint },
];
function Buses({ f }: { f: number }) {
  return (
    <svg style={pos(0, 0, 1920, 1080)} viewBox="0 0 1920 1080">
      {traces.map(({ d, at, c }, i) => {
        const reach = fade(f, at, 30),
          offset = 1 - (Math.max(0, f - at) % 60) / 42;
        return (
          <g key={i} fill="none" strokeLinecap="round" strokeLinejoin="round">
            {[-15, 0, 15].map((shift, j) => (
              <g key={j} transform={`translate(0,${shift})`}>
                <path d={d} stroke="#ffffff21" strokeWidth={2.5} />
                <path
                  d={d}
                  pathLength="1"
                  strokeDasharray={reach + ' 1'}
                  stroke={c}
                  opacity={j === 1 ? 0.66 : 0.29}
                  strokeWidth={2.7}
                />
                {f > at && (
                  <path
                    d={d}
                    pathLength="1"
                    strokeDasharray=".18 1.6"
                    strokeDashoffset={offset - 0.96 + 0.06 * j}
                    stroke={c}
                    strokeWidth={j === 1 ? 6 : 3}
                    opacity={0.87}
                    style={{ filter: `drop-shadow(0 0 10px ${c})` }}
                  />
                )}
              </g>
            ))}
          </g>
        );
      })}
    </svg>
  );
}
function Chip({ f }: { f: number }) {
  const p = pop(f, 42, 37, 0.15);
  return (
    <div
      style={{
        ...pos(737, 386, 426, 303),
        opacity: fade(f, 39, 16),
        transform: `perspective(2400px) rotateX(${21 - 10 * p}deg) scale(${0.86 + 0.14 * p + 0.022 * pulse(f, 161, 16)})`,
      }}
    >
      {[2, 1, 0].map((i) => (
        <div
          key={i}
          style={{
            ...pos(0, i * (16 + 8 * Math.sin(f / 32)), 426, 296),
            borderRadius: 51,
            background: i
              ? 'linear-gradient(100deg,#242836,#1d2f32 20%,#717176 66%,#18252a)'
              : 'linear-gradient(145deg,#383d4a,#202125 50%,#252627)',
            border: '2px solid ' + (i ? '#65dacc80' : '#ffffff4a'),
            boxShadow: i
              ? '0 5px 15px #0006, 0 6px 23px #17cdbc26'
              : '0 9px 7px #0007,inset 0 0 0 10px #131820, inset 0 0 0 12px #ffffff22',
          }}
        />
      ))}
      <div style={{ ...pos(0, 0, 426, 281), ...center, flexDirection: 'column', gap: 18 }}>
        <div
          style={{ color: mint, background: '#5fffd911', borderRadius: 23, ...center, width: 95, height: 89 }}
        >
          <Fingerprint size={65} strokeWidth={1.3} />
        </div>
        <div style={{ ...type(49, 650, 0.06), color: cream }}>SPACE</div>
        <div style={{ ...tech(18), letterSpacing: '.075em', color: mint }}>
          {f < 116 ? 'VALIDATION' : f < 218 ? 'CONTRACTS' : 'PERMISSIONS'}
        </div>
      </div>
    </div>
  );
}

export function Flow() {
  const f = useCurrentFrame();
  const section = f < 120 ? 0 : f < 225 ? 1 : 2;
  const age = f - [0, 120, 225][section];
  const phrases = [
    'SPACE detects a new pricing version.',
    'Contracts update. Usage carries over.',
    'One rule for frontend and backend.',
  ];
  return (
    <AbsoluteFill style={{ background: '#101116', overflow: 'hidden' }}>
      <Back f={f} cool />
      <div style={{ ...pos(-212, -60, 2400, 1400), ...dots(), opacity: 0.8 }} />
      <div
        style={{
          ...pos(0, 0, 1920, 1040),
          background:
            'radial-gradient(ellipse at 16% 50%,#fc642023,transparent 28%),radial-gradient(ellipse at 62% 52%,#32dac112,transparent 36%)',
        }}
      />
      <div
        style={{
          ...pos(0, 100, 1920),
          textAlign: 'center',
          opacity: section === 2 ? 1 : 1 - fade(age, section === 0 ? 109 : 94, 11),
        }}
      >
        <Phrase f={age} label={phrases[section]} size={83} accent={section === 0 ? '#ff9063' : mint} />
      </div>
      <div
        style={{
          ...pos(0, 0, 1920, 1080),
          transform: `scale(${0.955 + 0.07 * ease(f, 0, 106) + 0.04 * ease(f, 343, 390)}) translateX(${ramp(f, 0, 360, 16, -20)}px)`,
        }}
      >
        <Buses f={f} />
        <div
          style={{
            ...pos(175, 375, 322, 322),
            ...center,
            flexDirection: 'column',
            gap: 30,
            opacity: fade(f, 3, 16),
            transform: `scale(${pop(f, 0, 34)})`,
            background: 'linear-gradient(145deg,#42291e,#221e21 78%)',
            borderRadius: 64,
            border: '2px solid #ff94604f',
            boxShadow: '0 18px 45px #0008, inset 0 0 0 10px #0002, 0 0 60px #fa520f17',
          }}
        >
          <div
            style={{
              width: 128,
              height: 128,
              borderRadius: '50%',
              background: 'repeating-linear-gradient(to bottom,#ff6724 0 10%,transparent 10% 15%)',
              boxShadow: '0 0 59px #fa520f2b',
            }}
          />
          <div style={{ ...type(41, 620, 0.055), color: cream }}>SPHERE</div>
        </div>
        <Lift f={f} at={30} style={{ ...pos(134, 747, 400), ...center, ...tech(27), color: '#ffa679' }}>
          v1.1.0
        </Lift>
        <Chip f={f} />
        {[0, 1].map((i) => {
          const t = 238 + i * 12;
          const active = f >= t;
          return (
            <div
              key={i}
              style={{
                ...pos(1431, 274 + i * 368, 344, 175),
                ...row,
                gap: 19,
                padding: '0 31px',
                color: active ? mint : '#c0c1cf',
                opacity: 0.58 + 0.42 * fade(f, t - 8, 14),
                background: active ? 'linear-gradient(145deg,#1e3c3d,#192628)' : '#262632',
                border: '2px solid ' + (active ? '#6bdfc8a8' : '#ffffff4d'),
                borderRadius: 35,
                boxShadow: active ? '0 12px 50px #25cbaf20' : '',
                transform: `scale(${1 + 0.042 * pulse(f, t, 7)})`,
              }}
            >
              {i ? <Server size={53} strokeWidth={1.6} /> : <Monitor size={54} strokeWidth={1.6} />}
              <div>
                <div style={{ ...type(36, 540, -0.04), color: cream }}>{i ? 'Backend' : 'Frontend'}</div>
                <div style={{ ...type(24, 500, -0.015), marginTop: 13 }}>
                  {active ? (i ? 'Access granted' : 'Start enabled') : i ? 'Access denied' : 'Start disabled'}
                </div>
              </div>
            </div>
          );
        })}
        {section === 0 ? (
          <Lift
            f={age}
            at={65}
            style={{
              ...pos(636, 774, 628),
              ...center,
              gap: 10,
              color: mint,
              ...type(32, 460, -0.025),
              opacity: 1,
            }}
          >
            <Check size={33} />
            Version verified
          </Lift>
        ) : (
          <Lift f={f} at={121} style={{ ...pos(694, 770, 512, 149), color: cream }}>
            <div style={{ ...row, justifyContent: 'space-between', ...type(30, 510, -0.03) }}>
              Basic <span style={{ color: mint }}>{f < 156 ? '3 of 3' : '3 of 5'} sessions</span>
            </div>
            <div style={{ ...row, gap: 10, marginTop: 21 }}>
              {Array.from({ length: 5 }, (_, i) => (
                <div
                  key={i}
                  style={{
                    height: 12,
                    background: i < 3 ? mint : '#ffffff38',
                    borderRadius: 10,
                    width: i < 3 ? 162 - 66 * pop(f, 155, 24) : 94 * pop(f, 155, 24),
                  }}
                />
              ))}
            </div>
          </Lift>
        )}
      </div>
      <div
        style={{
          ...pos(0, 962, 1920),
          ...center,
          color: '#b5b5bd',
          ...tech(21),
          opacity: fade(f, 24) * (1 - fade(f, 108)),
        }}
      >
        PERIODIC VERSION CHECK
      </div>
    </AbsoluteFill>
  );
}
