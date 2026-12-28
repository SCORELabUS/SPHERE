import { AbsoluteFill, interpolateColors, useCurrentFrame } from 'remotion';
import {
  BarChart3,
  ChartNoAxesCombined,
  Check,
  ChevronRight,
  CircleCheck,
  Clock3,
  ListChecks,
  LockKeyhole,
  Moon,
  Pause,
  Play,
  RefreshCw,
  Timer,
} from 'lucide-react';
import {
  Brand,
  center,
  col,
  cream,
  dots,
  ease,
  F,
  fade,
  ink,
  Lift,
  live,
  mint,
  Phrase,
  Pointer,
  pop,
  pos,
  pulse,
  row,
  scene,
  softShadow,
  tech,
  Tomato,
  type,
} from './motion';
import retail from './pricing.json';

const local = (time: number) => F(time - scene.demo);
const sync = local(live.sync),
  daily = local(live.daily),
  advanced = local(live.advanced),
  dark = local(live.dark),
  premium = local(live.premium),
  duration = local(live.duration),
  play = local(live.play);
const used = 3;
const accent = '#5645e5',
  muted = '#686981',
  line = '#e7e6ef';
const { version, nextVersion, plans, updatedBasic } = retail;
function state(f: number) {
  const updated = f >= sync,
    index = f >= premium ? 2 : f >= advanced ? 1 : 0;
  const plan = updated && index === 0 ? updatedBasic : plans[index];
  const night = plan.darkMode && f >= dark;
  const minutes = plan.customPomodoroDuration && f >= duration ? 40 : 25;
  const running = f >= play && used < plan.limit;
  return {
    plan,
    index,
    updated,
    night,
    minutes,
    running,
    canPlay: used < plan.limit,
    summary: plan.dailySummary && f >= daily && f < advanced,
  };
}

function Contract({ f }: { f: number }) {
  const { plan, updated, canPlay } = state(f);
  const syncing = f > 62 && !updated;
  const perm = [
    [Timer, 'Start timer', canPlay, sync],
    [ListChecks, 'Daily summary', plan.dailySummary, sync],
    [Moon, 'Dark mode', plan.darkMode, advanced],
    [Clock3, 'Custom duration', plan.customPomodoroDuration, premium],
    [BarChart3, 'Advanced analytics', plan.advancedAnalytics, premium],
  ] as const;
  const a = pop(f, 0, 28);
  const aside =
    ease(f, daily - 6, daily + 10) - ease(f, advanced - 39, advanced - 17) + ease(f, play - 1, play + 15);
  const quota = 1 - 0.4 * pop(f, sync, 28) - 0.3 * pop(f, advanced, 29) - 0.1 * pop(f, premium, 29);
  const popAt = f >= premium ? premium : f >= advanced ? advanced : sync;
  const activeColor = canPlay ? accent : '#d45026';
  return (
    <div
      style={{
        ...pos(97, 237, 639, 746),
        border: '1px solid #21214e15',
        borderRadius: 37,
        background: 'white',
        boxShadow: softShadow,
        transform: `perspective(2200px) translateY(${80 * (1 - a)}px) rotateY(${20 * (1 - a)}deg) scale(${1 - aside * 0.12})`,
        opacity: fade(f, 0, 12) * (1 - aside),
        filter: aside > 0 ? `blur(${aside * 10}px)` : undefined,
        overflow: 'hidden',
      }}
    >
      <div style={{ ...row, padding: '0 38px', height: 98, borderBottom: '1px solid ' + line }}>
        <Brand space size={32} />
        <div
          style={{
            ...row,
            gap: 9,
            marginLeft: 'auto',
            color: syncing ? '#4930cb' : updated ? '#00765e' : muted,
            background: syncing ? '#edeaff' : updated ? '#e5f9f1' : '#f2f2f7',
            borderRadius: 40,
            padding: '9px 16px',
            ...tech(20),
            letterSpacing: 0,
          }}
        >
          {syncing ? (
            <RefreshCw size={21} style={{ transform: `rotate(${f * 8}deg)` }} />
          ) : updated ? (
            <CircleCheck size={22} />
          ) : null}
          {syncing ? 'Syncing' : 'v' + (updated ? nextVersion : version)}
        </div>
      </div>
      <div style={{ padding: '32px 42px' }}>
        <div style={{ ...row, justifyContent: 'space-between', color: muted, ...type(25, 480, -0.022) }}>
          Ana’s subscription
          <span
            style={{
              ...type(27, 630, -0.032),
              color: accent,
              transform: `scale(${1 + 0.12 * pulse(f, popAt, 8)})`,
            }}
          >
            {plan.name}
          </span>
        </div>
        <div style={{ ...row, gap: 15, marginTop: 26, alignItems: 'baseline' }}>
          <div style={{ ...type(62, 590, -0.067), color: '#1f213a' }}>
            3 <span style={{ color: activeColor }}>of {plan.limit}</span>
          </div>
          <div style={{ ...type(25, 480, -0.01), color: muted }}>sessions today</div>
        </div>
        <div
          style={{ height: 15, marginTop: 19, borderRadius: 20, background: '#ebeaf5', overflow: 'hidden' }}
        >
          <div
            style={{
              height: '100%',
              background: activeColor,
              width: 100 * quota * pop(f, 7, 22) + '%',
              borderRadius: 20,
            }}
          />
        </div>
        <div
          style={{ borderTop: '1px solid ' + line, marginTop: 35, paddingTop: 29, color: muted, ...tech(18) }}
        >
          PERMISSIONS
        </div>
        <div style={{ marginTop: 11 }}>
          {perm.map(([Icon, name, yes, at], i) => (
            <div
              key={name}
              style={{
                ...row,
                gap: 17,
                height: 66,
                borderBottom: i < 4 ? '1px solid #eeedf2' : undefined,
                color: yes ? '#22213a' : '#656879',
                ...type(26, yes ? 530 : 435, -0.022),
                position: 'relative',
              }}
            >
              <div
                style={{
                  ...pos(-19, 2, 595, 62),
                  borderRadius: 17,
                  opacity: pulse(f, at + 10, 11) * 0.92,
                  background: '#e1faf3',
                }}
              />
              <Icon size={27} color={yes ? accent : '#888b99'} style={{ position: 'relative' }} />
              <span style={{ position: 'relative' }}>{name}</span>
              <div
                style={{
                  ...center,
                  marginLeft: 'auto',
                  background: yes ? '#daF8ef' : '#f0f1f7',
                  color: yes ? '#007c5f' : '#777b8d',
                  width: 39,
                  height: 39,
                  borderRadius: 28,
                  transform: `scale(${1 + 0.24 * pulse(f, at + 4 + i, 8)})`,
                }}
              >
                {yes ? <Check size={25} strokeWidth={3} /> : <LockKeyhole size={20} />}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Summary({ f }: { f: number }) {
  return (
    <div
      style={{
        ...pos(0, 112, 1040, 633),
        background: 'linear-gradient(135deg,#efebff,#dfecff)',
        opacity: fade(f, daily + 5, 5),
      }}
    >
      <div style={{ ...pos(59, 57, 924), ...row, justifyContent: 'space-between', color: '#5328bb' }}>
        <div style={type(49, 610, -0.049)}>Daily summary</div>
        <div style={{ ...row, gap: 12, ...type(27, 510, -0.025) }}>
          <ListChecks size={31} />
          Today
        </div>
      </div>
      <div
        style={{
          ...pos(59, 157, 922, 404),
          borderRadius: 29,
          background: 'white',
          boxShadow: '0 12px 28px #553ba116',
          padding: 40,
        }}
      >
        <div style={{ ...row, justifyContent: 'space-between', color: '#212239', ...type(31, 560, -0.03) }}>
          3 sessions <span style={{ color: '#6b48cb' }}>75 minutes</span>
        </div>
        <div style={{ ...row, gap: 17, marginTop: 34 }}>
          {['09:00', '09:35', '10:15'].map((hour, i) => (
            <Lift
              f={f}
              key={hour}
              at={daily + 5 + i * 4}
              bounce={0.22}
              style={{
                width: 269,
                height: 231,
                background: ['#2464c7', '#da5719', '#078659'][i],
                borderRadius: 23,
                padding: 27,
                color: 'white',
              }}
            >
              <div style={{ ...tech(22), opacity: 0.9 }}>{hour}</div>
              <div style={{ ...type(47, 615, -0.052), marginTop: 25 }}>25 min</div>
              <div style={{ ...type(23, 480, -0.025), marginTop: 27 }}>{['High', 'Low', 'Very high'][i]}</div>
            </Lift>
          ))}
        </div>
      </div>
    </div>
  );
}

function Watch({ f }: { f: number }) {
  const { minutes, running, canPlay } = state(f);
  const nightMix = ease(f, dark, dark + 23);
  const value = minutes * 60 - (running ? Math.floor((f - play) / 30) : 0);
  const display = [Math.floor(value / 60), value % 60].map((n) => String(n).padStart(2, '0')).join(':');
  const color = interpolateColors(nightMix, [0, 1], ['#6933d8', '#ffce5d']);
  const numColor = interpolateColors(nightMix, [0, 1], ['#281759', '#fff1bf']);
  const p = pop(f, sync, 35),
    playPulse = pulse(f, play, 7);
  return (
    <div style={{ ...pos(33, 151, 471, 536), textAlign: 'center' }}>
      <svg viewBox="0 0 394 394" style={pos(38, 0, 394, 394)}>
        <circle
          cx="197"
          cy="197"
          r="179"
          fill={interpolateColors(nightMix, [0, 1], ['#ffffffc0', '#27304f'])}
          stroke={interpolateColors(nightMix, [0, 1], ['#d7d2f0', '#ffffff26'])}
          strokeWidth="11"
        />
        <circle
          cx="197"
          cy="197"
          r="179"
          fill="none"
          stroke={color}
          strokeWidth="11"
          pathLength="1"
          transform="rotate(-90 197 197)"
          strokeDasharray={p * 0.999 + ' 1'}
          strokeLinecap="round"
        />
        {Array.from({ length: 60 }, (_, i) => (
          <path
            key={i}
            d={i % 5 ? 'M197 39 v6' : 'M197 39 v14'}
            transform={`rotate(${i * 6} 197 197)`}
            stroke={numColor}
            opacity={i % 5 ? 0.19 : 0.45}
            strokeWidth={i % 5 ? 1.6 : 2.5}
          />
        ))}
      </svg>
      <div style={{ ...pos(0, 107, 471), ...tech(19), color: numColor, opacity: 0.79 }}>
        {running ? 'IN PROGRESS' : 'SESSION 04'}
      </div>
      <div
        style={{
          ...pos(0, 155, 471),
          ...type(84, 525, -0.075),
          color: numColor,
          transform: `scale(${1 + 0.065 * pulse(f, duration + 2, 7)})`,
        }}
      >
        {display}
      </div>
      <div
        style={{
          ...pos(0, 265, 471),
          ...center,
          color: canPlay ? color : '#b24b2d',
          gap: 9,
          ...type(23, 530, -0.02),
        }}
      >
        {canPlay ? (
          running ? (
            <>
              <span
                style={{
                  opacity: 0.58 + 0.38 * Math.cos(f / 4),
                  width: 12,
                  height: 12,
                  borderRadius: '50%',
                  background: color,
                }}
              />
              Focus
            </>
          ) : (
            <>Ready</>
          )
        ) : (
          <>
            <LockKeyhole size={21} />
            Daily limit
          </>
        )}
      </div>
      <div
        style={{
          ...pos(63, 433, 344, 85),
          ...center,
          gap: 13,
          ...type(29, 610, -0.028),
          borderRadius: 25,
          background: canPlay ? color : '#d6d5e6',
          color: !canPlay ? '#626072' : nightMix > 0.5 ? '#312412' : 'white',
          boxShadow: canPlay ? '0 12px 23px #562db220' : undefined,
          transform: `scale(${1 + 0.075 * pulse(f, sync + 8, 12) - 0.095 * playPulse})`,
        }}
      >
        {running ? (
          <Pause size={27} fill="currentColor" />
        ) : canPlay ? (
          <Play size={25} fill="currentColor" />
        ) : (
          <LockKeyhole size={25} />
        )}
        {running ? 'Pause' : canPlay ? 'Start' : 'Locked'}
      </div>
    </div>
  );
}

function Settings({ f }: { f: number }) {
  const { plan, minutes } = state(f);
  const nightMix = ease(f, dark, dark + 21);
  const accentColor = interpolateColors(nightMix, [0, 1], ['#683bca', '#ffda74']);
  const text = interpolateColors(nightMix, [0, 1], ['#32254d', '#faf9fc']);
  const body = interpolateColors(nightMix, [0, 1], ['#ffffffd9', '#283148']);
  const off = interpolateColors(nightMix, [0, 1], ['#717186', '#bfc5d3']);
  const panel = {
    background: body,
    borderRadius: 23,
    boxShadow: '0 6px 21px #3720520b',
    padding: '0 25px',
    ...row,
    gap: 15,
    ...type(25, 530, -0.025),
    color: text,
  };
  return (
    <div style={pos(532, 166, 456, 526)}>
      <div
        style={{
          ...pos(0, 0, 456, 87),
          ...panel,
          transform: `scale(${1 + 0.035 * pulse(f, sync + 7, 10) - 0.06 * pulse(f, daily, 4)})`,
        }}
      >
        <ListChecks size={28} color={accentColor} />
        Daily summary
        <div style={{ ...center, marginLeft: 'auto', color: plan.dailySummary ? accentColor : off }}>
          {plan.dailySummary ? <ChevronRight size={29} /> : <LockKeyhole size={23} />}
        </div>
      </div>
      <div style={{ ...pos(0, 104, 456, 87), ...panel }}>
        <Moon size={27} color={accentColor} />
        Dark mode
        <div style={{ ...center, marginLeft: 'auto', color: off }}>
          {plan.darkMode ? (
            <div
              style={{
                width: 75,
                height: 42,
                borderRadius: 23,
                background: nightMix > 0.5 ? accentColor : '#c4bed6',
                position: 'relative',
              }}
            >
              <div
                style={{
                  ...pos(5 + 33 * pop(f, dark, 22), 5, 32, 32),
                  borderRadius: '50%',
                  background: nightMix > 0.5 ? '#20283c' : '#fff',
                  boxShadow: '0 2px 6px #1f1e3430',
                }}
              />
            </div>
          ) : (
            <LockKeyhole size={23} />
          )}
        </div>
      </div>
      <div style={{ ...pos(0, 208, 456, 126), ...panel, display: 'block', paddingTop: 19 }}>
        <div style={{ ...row, gap: 15 }}>
          <Clock3 size={27} color={accentColor} />
          Duration
          {!plan.customPomodoroDuration && (
            <LockKeyhole style={{ marginLeft: 'auto' }} size={23} color={off} />
          )}
        </div>
        <div style={{ ...row, gap: 10, marginTop: 15 }}>
          {[25, 40].map((m) => (
            <div
              key={m}
              style={{
                ...center,
                ...type(23, 555, -0.02),
                width: 196,
                height: 46,
                borderRadius: 14,
                background: minutes === m ? accentColor : nightMix > 0.5 ? '#404962' : '#eeeaf8',
                color: minutes === m ? (nightMix > 0.5 ? ink : 'white') : off,
                opacity: m === 40 && !plan.customPomodoroDuration ? 0.58 : 1,
              }}
            >
              {m} min
            </div>
          ))}
        </div>
      </div>
      <div style={{ ...pos(0, 351, 456, 155), ...panel, display: 'block', paddingTop: 20 }}>
        <div style={{ ...row, gap: 15 }}>
          <ChartNoAxesCombined size={27} color={accentColor} />
          Advanced analytics
          {!plan.advancedAnalytics && <LockKeyhole style={{ marginLeft: 'auto' }} size={23} color={off} />}
        </div>
        {plan.advancedAnalytics ? (
          <div style={{ ...row, marginTop: 11, justifyContent: 'space-between' }}>
            <div style={{ ...col, gap: 6, ...type(20, 470, -0.021), color: off }}>
              <div style={{ ...type(33, 610, -0.04), color: mint }}>5 days</div>in a row
            </div>
            <div style={{ ...row, alignItems: 'end', height: 76, gap: 9 }}>
              {[38, 55, 31, 56, 49, 68, 73].map((h, i) => (
                <div
                  key={i}
                  style={{
                    width: 23,
                    borderRadius: 6,
                    background: i === 6 ? accentColor : '#88e0d2',
                    height: h * pop(f, premium + 3 + i * 2, 21),
                  }}
                />
              ))}
            </div>
          </div>
        ) : (
          <div style={{ ...type(22, 450, -0.014), marginTop: 24, color: off }}>Available on Premium</div>
        )}
      </div>
    </div>
  );
}

function TomatoApp({ f }: { f: number }) {
  const { index, summary } = state(f);
  const m = ease(f, dark, dark + 25),
    a = pop(f, 3, 29);
  const travel = pop(f, advanced, 25, 0.1) + pop(f, premium, 25, 0.1);
  // Reframe the session history, then restore both views before the next click.
  const focus = ease(f, daily + 6, daily + 34) - ease(f, advanced - 65, advanced - 36);
  const last = ease(f, play + 2, play + 29);
  return (
    <div
      style={{
        ...pos(788, 237, 1038, 746),
        borderRadius: 37,
        overflow: 'hidden',
        boxShadow: softShadow,
        opacity: fade(f, 3, 14),
        background: 'linear-gradient(132deg,#f1eaff,#d9e7ff)',
        transform: `perspective(2300px) translate(${-347 * focus - 9 * last}px, ${75 * (1 - a) + 6 * focus - 68 * last}px) rotateY(${-17 * (1 - a)}deg) scale(${1 + focus * 0.063 + last * 0.053})`,
      }}
    >
      <AbsoluteFill style={{ background: 'linear-gradient(133deg,#101525,#1c243b)', opacity: m }} />
      <div
        style={{
          ...pos(0, 0, 1038, 112),
          ...row,
          padding: '0 35px',
          gap: 16,
          background: '#151b2a',
          color: cream,
        }}
      >
        <Tomato size={53} />
        <div style={type(37, 610, -0.045)}>TomatoMeter</div>
        <div
          style={{ ...pos(406, 21, 604, 70), ...row, borderRadius: 21, background: '#ffffff15', padding: 5 }}
        >
          <div
            style={{
              ...pos(5 + 198 * travel, 5, 198, 60),
              background: index === 2 ? '#ffd36e' : '#fff',
              boxShadow: '0 2px 14px #0003',
              borderRadius: 17,
            }}
          />
          {plans.map(({ name }, i) => (
            <div
              key={name}
              style={{
                ...center,
                width: 198,
                height: 60,
                position: 'relative',
                ...type(25, 575, -0.027),
                color: Math.abs(i - travel) < 0.5 ? '#1d2132' : '#d4d5e2',
              }}
            >
              {name}
            </div>
          ))}
        </div>
      </div>
      <div style={{ opacity: summary ? 1 - fade(f, daily, 5) : 1 }}>
        <Watch f={f} />
        <Settings f={f} />
      </div>
      {summary && <Summary f={f} />}
      <Pointer f={f} initial={[730, 560]} points={[[daily, 936, 210]]} linger={6} />
      <Pointer
        f={f}
        initial={[567, 325]}
        points={[
          [advanced, 723, 59],
          [dark, 923, 313],
          [premium, 925, 59],
          [duration, 838, 457],
          [play, 314, 626],
        ]}
        light
        linger={27}
      />
    </div>
  );
}

const titles = [
  [0, 'Ana hits her daily limit.'],
  [sync, 'Same plan. Two more sessions.'],
  [daily, 'Daily Summary is now unlocked.'],
  [advanced, 'Advanced raises the limit to ten.'],
  [dark, 'Dark mode, one click away.'],
  [premium, 'Premium unlocks advanced analytics.'],
  [duration, 'Set a custom timer.'],
  [play, 'Session four is underway.'],
] as const;

export function Demo() {
  const f = useCurrentFrame();
  const m = ease(f, dark, dark + 25);
  const i = titles.findLastIndex(([at]) => f >= at);
  const [start, label] = titles[i];
  const end = titles[i + 1]?.[0] ?? 900;
  const zoom =
    ease(f, 70, 130) -
    ease(f, 162, 212) +
    ease(f, 269, 343) -
    ease(f, 346, 387) +
    ease(f, 490, 534) -
    ease(f, 577, 622);
  return (
    <AbsoluteFill
      style={{ overflow: 'hidden', background: 'linear-gradient(120deg,#fcfbf7 8%,#f5f3fb 50%,#dfdef8)' }}
    >
      <AbsoluteFill
        style={{ background: 'radial-gradient(ellipse at 75% 61%,#36304f,#11131c 74%)', opacity: m }}
      />
      <div style={{ ...pos(-50, -215, 2370, 1602), ...dots(true, 26), opacity: 0.28 }} />
      {f < play ? (
        <div style={{ ...pos(0, 80, 1920), textAlign: 'center', opacity: 1 - fade(f, end - 9, 9) }}>
          <Phrase
            f={f - start}
            at={i === 4 ? 12 : 0}
            label={label}
            size={i === 5 ? 78 : 84}
            color={interpolateColors(m, [0, 1], [ink, cream])}
            accent={interpolateColors(m, [0, 1], ['#db4509', '#ffbb71'])}
          />
        </div>
      ) : (
        <div style={{ ...pos(107, 413, 640) }}>
          <Phrase f={f - play} at={13} label="Session four" size={94} />
          <Phrase f={f - play} at={20} label="is underway." size={103} color="#ffbc6b" />
        </div>
      )}
      <div
        style={{
          ...pos(0, 0, 1920, 1080),
          transform: `scale(${1 + 0.033 * zoom}) translateY(${5 * zoom}px)`,
          transformOrigin: '50% 62%',
        }}
      >
        <Contract f={f} />
        <TomatoApp f={f} />
      </div>
    </AbsoluteFill>
  );
}
