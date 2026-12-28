import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { Braces, CodeXml, LockKeyhole, Monitor, RefreshCw, Server, TriangleAlert } from 'lucide-react';
import {
  Back,
  center,
  cream,
  dots,
  ease,
  fade,
  highlight,
  ink,
  Lift,
  mint,
  mono,
  orange,
  Phrase,
  Pointer,
  pop,
  pos,
  pulse,
  ramp,
  range,
  row,
  tech,
  type,
} from './motion';

function Dial({ f }: { f: number }) {
  const p = pop(f, -5, 42),
    update = pop(f, 75, 32, 0.28);
  const fraction = 0.6 * ease(f, -14, 33) + 0.399 * update;
  const radius = 342,
    angle = (-0.5 + fraction * 2) * Math.PI;
  const x = 400 + radius * Math.cos(angle),
    y = 400 + radius * Math.sin(angle);
  return (
    <div
      style={{
        ...pos(965, 140, 800, 800),
        transform: `perspective(2000px) rotateY(${(p - 1) * 38 - 3}deg) rotateZ(${(1 - p) * -36}deg) scale(${1 + (1 - p) * 0.57 + (0.028 * f) / 150 + 0.32 * ease(f, 136, 157)})`,
      }}
    >
      <div
        style={{
          ...pos(8, 8, 784, 784),
          borderRadius: '50%',
          background:
            'linear-gradient(132deg,#8b8583,#353130 17%,#150f0e 40%,#804427 62%,#ffa15c 79%,#1d1511 90%)',
          padding: 3,
          boxShadow: '0 60px 100px #0009, 0 0 120px #ff560f33',
        }}
      >
        <div
          style={{
            width: '100%',
            height: '100%',
            borderRadius: '100%',
            background: 'radial-gradient(ellipse at 38% 30%, #282729, #100f10 66%, #261a13 97%)',
            boxShadow: 'inset 0 0 22px #000, inset 0 0 0 9px #ffffff05',
          }}
        />
      </div>
      <svg style={pos(-100, -100, 1000, 1000)} viewBox="-100 -100 1000 1000">
        <defs>
          <linearGradient id="arc" x1="15%" y1="8%" x2="80%" y2="100%">
            <stop stopColor="#ffca91" />
            <stop offset=".44" stopColor="#ff5713" />
            <stop offset="1" stopColor="#fd3710" />
          </linearGradient>
          <radialGradient id="tip">
            <stop stopColor="#ffe4ac" />
            <stop offset=".12" stopColor="#ff7624" stopOpacity=".84" />
            <stop offset="1" stopColor="#ff4707" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="400" cy="400" r="365" stroke="#ffffff1b" fill="none" />
        <circle cx="400" cy="400" r="266" stroke="#ffffff0f" fill="none" />
        <circle cx="400" cy="400" r={radius} stroke="#ffffff16" strokeWidth="10" fill="none" />
        {[0, 1].map((i) => (
          <circle
            key={i}
            cx="400"
            cy="400"
            r={radius}
            pathLength={1}
            transform="rotate(-90 400 400)"
            strokeDasharray={fraction + ' 1'}
            strokeLinecap="round"
            stroke="url(#arc)"
            fill="none"
            strokeWidth={i ? 10 : 23}
            style={i ? {} : { filter: 'blur(22px)', opacity: 0.75 }}
          />
        ))}
        {Array.from({ length: 120 }, (_, i) => (
          <line
            key={i}
            x1="400"
            x2="400"
            y1="87"
            y2={i % 12 === 0 ? 116 : 100}
            transform={`rotate(${i * 3} 400 400)`}
            stroke={fraction > i / 120 ? (i % 12 ? '#f37c43' : '#ffcd92') : '#4c4745'}
            strokeWidth={i % 12 ? 2 : 4}
          />
        ))}
        <circle cx={x} cy={y} r="73" fill="url(#tip)" />
        <circle cx={x} cy={y} r="9" fill="#fff9db" />
      </svg>
      <div
        style={{
          ...pos(0, 188, 800),
          textAlign: 'center',
          ...tech(28),
          letterSpacing: '.2em',
          color: '#ffb67b',
        }}
      >
        BASIC
      </div>
      <div style={{ ...pos(0, 237, 800, 289), overflow: 'hidden' }}>
        {[3, 5].map((v, i) => (
          <div
            key={v}
            style={{
              ...pos(0, 0, 800, 289),
              ...center,
              ...type(299, 510, -0.07),
              paddingRight: 16,
              color: cream,
              transform: `translateY(${(i - update) * 306}px)`,
              opacity: 1 - Math.abs(i - update) * 0.94,
            }}
          >
            {v}
          </div>
        ))}
      </div>
      <div style={{ ...pos(0, 550, 800), textAlign: 'center', ...type(37, 460, -0.035), color: '#dfd5d0' }}>
        sessions per day
      </div>
    </div>
  );
}

export function Hook() {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill style={{ overflow: 'hidden' }}>
      <Back f={f} />
      <div style={{ ...pos(500, -120, 1650, 1390), ...dots(false, 27), transform: `rotate(${f / 30}deg)` }} />
      <div
        style={{
          ...pos(400, 0, 1800, 1000),
          background: 'radial-gradient(ellipse,#ff650b20,transparent 66%)',
        }}
      />
      <Dial f={f} />
      <div
        style={{
          ...pos(131, 372),
          transform: `translateX(${ramp(f, 0, 145, -20, 15) - 110 * ease(f, 135, 150)}px)`,
          opacity: 1 - fade(f, 138, 13),
        }}
      >
        <Phrase f={f} at={-16} label="Two more" size={146} />
        <Lift
          f={f}
          at={12}
          dy={55}
          style={{ ...type(115, 550, -0.071), ...highlight, marginTop: -9, paddingBottom: 22 }}
        >
          sessions a day?
        </Lift>
      </div>
      <div
        style={{
          ...pos(0, 0, 1920, 1080),
          background: 'radial-gradient(ellipse at 70% 40%,#ff931c39,transparent 48%)',
          opacity: pulse(f, 78, 10),
        }}
      />
    </AbsoluteFill>
  );
}

const tokens = /("[^"]+"|\b(?:const|if|return|else)\b|\b\d+\b|[(){}]|&&|===|>=|==)/g;
function Syntax({ line }: { line: string }) {
  return (
    <>
      {line.split(tokens).map((s, i) => {
        const color = /^"/.test(s)
          ? '#ffcc91'
          : /^\d/.test(s)
            ? '#ff9a57'
            : /^(const|if|else|return)$/.test(s)
              ? '#b6abff'
              : /[(){}]/.test(s)
                ? '#bdb7b6'
                : /^(&&|===|>=|==)/.test(s)
                  ? '#99e2d8'
                  : cream;
        return (
          <span key={i} style={{ color }}>
            {s}
          </span>
        );
      })}
    </>
  );
}

function Source({ f, server }: { f: number; server: boolean }) {
  const start = server ? 53 : 2;
  const p = pop(f, start, 34, 0.14);
  const grow = pop(f, 145, 33),
    changed = f >= 180 && !server;
  const top = 352 + 42 * (1 - p) - 65 * grow;
  const left = server ? 995 : 107 + 444 * (1 - pop(f, 48, 35));
  const mark = changed ? mint : server && f >= 180 ? '#ff825d' : orange;
  const limit = changed ? 5 : 3;
  const icon = server ? <Server size={29} /> : <Monitor size={30} />;
  const name = server ? 'sessions.ts' : 'Timer.tsx';
  const role = server ? 'Backend' : 'Frontend';
  const extra = server ? 'return deny(403)' : 'return showLock()';
  const lines = [
    `if (plan === "basic") {`,
    `  limit = ${limit}`,
    `} else if (plan === "advanced") {`,
    '  limit = 10',
    '} else {',
    '  limit = 15',
    '}',
    `if (used >= limit) ${extra}`,
  ];
  const simple = [
    'if (plan === "basic") {',
    '  const limit = 3',
    '  if (used >= limit) {',
    '    ' + extra,
    '  }',
    '}',
  ];
  return (
    <div
      style={{
        ...pos(left, top, 818, 431 + 115 * grow),
        overflow: 'hidden',
        borderRadius: 30,
        background: 'linear-gradient(135deg,#252528,#141417 75%)',
        border: '2px solid #ffffff24',
        opacity: fade(f, start, 12),
        boxShadow: '0 32px 76px #0007, inset 0 1px #ffffff17',
        transform: `perspective(2600px) rotateY(${(server ? -1 : 1) * (1 - p) * 23}deg) scale(${0.86 + 0.14 * p})`,
      }}
    >
      <div
        style={{
          ...row,
          height: 88,
          gap: 17,
          padding: '0 37px',
          borderBottom: '1px solid #ffffff24',
          color: '#f4f0ed',
          ...type(29, 540, -0.03),
        }}
      >
        {icon}
        {role}
        <div style={{ ...tech(21), letterSpacing: 0, color: '#a6a1a1', marginLeft: 'auto' }}>{name}</div>
      </div>
      <div style={{ paddingTop: 24 }}>
        {(f < 148 ? simple : lines).map((line, i) => {
          const local = f < 148 ? f - start - i * 2 : f - 148 - Math.max(i - 1, 0) * 4;
          return (
            <div
              key={i}
              style={{
                ...row,
                ...type(29, 440, -0.035),
                fontFamily: mono,
                whiteSpace: 'pre',
                height: 48,
                opacity: fade(local, 0, 8),
                transform: `translateX(${24 * (1 - pop(local, 0, 15))}px)`,
                borderLeft: '4px solid ' + (i === 1 ? mark : 'transparent'),
                background: i === 1 ? mark + '1c' : 'transparent',
              }}
            >
              <span style={{ width: 72, textAlign: 'center', ...tech(21), color: '#a19b9c' }}>{i + 1}</span>
              <div>
                <Syntax line={line} />
              </div>
            </div>
          );
        })}
      </div>
      {f >= 180 && (
        <Lift
          f={f}
          at={180}
          style={{
            ...pos(464, 154, 310, 60),
            ...row,
            justifyContent: 'flex-end',
            color: mark,
            gap: 10,
            ...type(23, 600, -0.02),
          }}
        >
          {server ? <TriangleAlert size={24} /> : null}
          {server ? 'Out of date' : 'New limit'}
        </Lift>
      )}
    </div>
  );
}

export function Copies() {
  const f = useCurrentFrame();
  const second = f >= 147;
  const out = ease(f, 280, 307);
  return (
    <AbsoluteFill style={{ overflow: 'hidden' }}>
      <Back f={f} cool />
      <div style={{ ...pos(-240, 0, 2370, 1200), ...dots(), opacity: 0.78 }} />
      <div
        style={{
          ...pos(0, 0, 1920, 1080),
          transform: `scale(${0.975 + (0.048 * f) / 300 + 0.087 * out}) translateY(${-52 * out}px)`,
          opacity: 1 - ease(f, 280, 300),
        }}
      >
        <div
          style={{
            ...pos(0, second ? 117 : 156, 1920),
            textAlign: 'center',
            opacity: second ? 1 : 1 - fade(f, 132, 13),
          }}
        >
          <Phrase
            key={String(second)}
            f={second ? f - 147 : f}
            label={second ? 'More plans. More conditions.' : 'One rule. Two copies.'}
            size={second ? 91 : 106}
            accent="#ff8c54"
          />
        </div>
        <Source f={f} server />
        <Source f={f} server={false} />
        <Pointer f={f} initial={[694, 790]} points={[[180, 353, 477]]} light />
        <Lift
          f={f}
          at={212}
          style={{ ...pos(0, 883, 1920), ...center, ...type(43, 480, -0.04), gap: 21, color: '#ff9d79' }}
        >
          <Braces size={41} /> Frontend allows five. Backend stops at three.
        </Lift>
        <div
          style={{
            ...pos(0, 847, 1920),
            ...center,
            gap: 30,
            color: '#aeadb7',
            opacity: range(f, 65, 145, 15),
          }}
        >
          <CodeXml size={33} />
          <div style={{ ...type(33, 440, -0.024) }}>The same limit in two places</div>
        </div>
      </div>
    </AbsoluteFill>
  );
}

export function Wall() {
  const f = useCurrentFrame();
  const lock = pop(f, 45, 23, 0.47),
    last = f >= 90;
  const exit = ease(f, 77, 93);
  const shake = Math.sin(f * 1.1) * pulse(f, 48, 5) * 11;
  return (
    <AbsoluteFill style={{ overflow: 'hidden' }}>
      <Back f={f} />
      <div style={{ ...pos(119, 405, 900), opacity: 1 - exit, transform: `translateY(${-40 * exit}px)` }}>
        <Phrase f={f} label="New limit." size={103} />
        <Phrase f={f} at={23} size={98} color="#ff8554" label="Same paywall." />
      </div>
      <div
        style={{
          ...pos(1110, 201, 620, 678),
          borderRadius: 48,
          padding: 48,
          opacity: fade(f, 0, 12) * (1 - exit),
          background: 'linear-gradient(150deg,#362823,#171519 76%)',
          border: '2px solid #ffffff23',
          boxShadow: '0 40px 120px #09050177, inset 0 1px #fff3',
          textAlign: 'center',
          transform: `perspective(1800px) rotateY(${-6 + f / 16}deg) translateX(${shake}px) scale(${0.78 + 0.22 * pop(f, 0, 25) + 0.25 * exit})`,
        }}
      >
        <div style={{ ...row, justifyContent: 'space-between', ...tech(24), color: '#b6ada7' }}>
          BASIC <span style={{ color: '#ff9766' }}>3 / 3</span>
        </div>
        <div
          style={{
            ...pos(0, 40, 620, 380),
            background: 'radial-gradient(ellipse at center,#ff460532,transparent 60%)',
          }}
        />
        <div style={{ ...pos(0, 119, 620, 204), ...center }}>
          <div
            style={{
              ...center,
              width: 188,
              height: 188,
              borderRadius: '50%',
              color: '#ffb48f',
              background: 'linear-gradient(150deg,#ff915135,#ff5c1206)',
              boxShadow: 'inset 0 0 0 2px #f8946244,0 0 65px #f9601f14',
              transform: `scale(${1 + 0.15 * pulse(f, 46, 6)})`,
            }}
          >
            <LockKeyhole size={94} strokeWidth={1.55} />
          </div>
        </div>
        <div style={{ ...pos(0, 365, 620), ...type(46, 580, -0.05), color: cream }}>Daily limit reached</div>
        <div style={{ ...pos(0, 441, 620), ...type(29, 440, -0.025), color: '#c1bab6' }}>
          Try again tomorrow or upgrade.
        </div>
        <div
          style={{
            ...pos(63, 532, 494, 83),
            ...center,
            borderRadius: 24,
            ...type(31, 600, -0.032),
            background: lock > 0.5 ? '#ff683b28' : '#ffffff17',
            color: lock > 0.5 ? '#ffac8c' : cream,
          }}
        >
          {lock > 0.5 ? '403 · Access denied' : 'Try again'}
          {lock < 0.5 && <RefreshCw style={{ marginLeft: 15 }} size={28} />}
        </div>
      </div>
      <Pointer f={f} initial={[1600, 917]} points={[[45, 1490, 780]]} light />
      {last && (
        <div
          style={{
            ...pos(0, 0, 1920, 1080),
            ...center,
            background: ink,
            transform: `scale(${1 + (0.04 * (f - 90)) / 60})`,
          }}
        >
          <Phrase f={f - 90} label="Another deployment?" size={147} />
        </div>
      )}
    </AbsoluteFill>
  );
}
