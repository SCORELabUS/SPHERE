import {
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  CloudUpload,
  FileCode2,
  GitBranch,
  Layers,
  LoaderCircle,
  Rocket,
} from 'lucide-react';
import { AbsoluteFill } from 'remotion';
import { Brand, center, ease, F, mono, Pointer, pos, pulse, ramp, row, Tomato, type } from '../src/motion';
import pricing from '../src/pricing.json';
import { Camera, fill, flame, ivory, Reflections } from './Photography';

function Workspace({ t }: { t: number }) {
  const message = ease(t, 18.86, 19.4) * (1 - ease(t, 21.63, 22.03));
  const select = F(22.5);
  const replace = F(22.93);
  const deploy = F(24.03);
  const frame = F(t);
  const selected = frame >= select && frame < replace;
  const changed = frame >= replace;
  const checking = changed && frame < replace + 17;
  const building = frame >= deploy + 3;
  const hover = frame >= deploy - 8 && !building;
  const editGlow = ease(t, 22.06, 22.48) - ease(t, 23.44, 23.97);
  const press = pulse(frame, deploy, 2.6);
  const preview = frame >= replace + 7;
  const yellow = '#f9ba75';
  const teal = '#93d1c3';
  const dim = '#a3b1af';
  const code = [
    <>
      <b>const</b> dailyLimit = {'{'}
    </>,
    ...pricing.plans.map((plan, index) => (
      <span key={plan.name}>
        {'  '}{plan.name}:{' '}
        {index === 0 ? (
          <em
            style={{
              position: 'relative',
              display: 'inline-block',
              color: selected ? '#142732' : changed ? '#9cf1ce' : '#ffd38d',
              fontWeight: 650,
              background: selected ? '#a7dfff' : undefined,
              boxShadow: selected ? '0 0 0 3px #a7dfff' : undefined,
              transform: 'scale(' + (1 + 0.26 * pulse(frame, replace + 3, 3.1)) + ')',
            }}
          >
            {changed ? pricing.updatedBasic.limit : plan.limit}
            {changed && frame < replace + 16 && (
              <span style={{ ...pos(16, -1, 2, 30), background: ivory }} />
            )}
          </em>
        ) : (
          <em>{plan.limit}</em>
        )}
        ,
      </span>
    )),
    '}',
    <>
      <b>if</b> (used &lt; dailyLimit[plan]) {'{'}
    </>,
    <>{'  '}<i>startTimer</i>()</>,
    '}',
  ];
  return (
    <div style={{ ...fill, background: '#131e23', color: ivory, overflow: 'hidden' }}>
      <div style={{ ...fill, filter: message > 0.01 ? 'blur(' + message * 4 + 'px)' : undefined }}>
        <div
          style={{
            ...row,
            ...pos(0, 0, 1076, 84),
            padding: '0 33px',
            gap: 13,
            background: '#202e33',
            borderBottom: '1px solid #3d4b4c',
          }}
        >
          <Tomato size={33} />
          <span style={type(28, 590, -0.04)}>TomatoMeter</span>
          <div style={{ ...row, marginLeft: 22, gap: 6, fontFamily: mono, color: dim, fontSize: 19 }}>
            <GitBranch size={20} />
            main
          </div>
          <div
            style={{
              ...row,
              ...center,
              position: 'relative',
              overflow: 'hidden',
              width: 216,
              height: 52,
              gap: 11,
              marginLeft: 'auto',
              ...type(21, 565, -0.017),
              color: building || hover ? '#122a28' : ivory,
              borderRadius: 9,
              border: '1px solid #98b5ac62',
              background: building ? '#b0ddcd' : hover ? '#a3eed0' : '#293b40',
              boxShadow: hover ? '0 0 24px #84e5c945' : undefined,
              transform: 'scale(' + (1 - 0.065 * press) + ')',
            }}
          >
            {building ? (
              <>
                <LoaderCircle size={22} style={{ transform: 'rotate(' + (frame - deploy) * 14 + 'deg)' }} />
                Building…
                <div style={{ ...pos(0, 46, ramp(frame, deploy + 3, deploy + 53, 0, 216), 5), background: '#288a70' }} />
              </>
            ) : (
              <><Rocket size={21} /> Build &amp; deploy</>
            )}
          </div>
        </div>
        <div style={{ ...pos(0, 84, 632, 463), borderRight: '1px solid #4d5656', fontFamily: mono }}>
          <div style={{ ...row, height: 60, gap: 12, fontSize: 20, paddingLeft: 34, color: dim }}>
            <FileCode2 size={22} color={teal} /> timer.ts
          </div>
          <style>
            {
              '.dev b {color: #ffa585;font-weight: 500} .dev em {color:#ffd38d;font-style:normal} .dev i {color:#98dbcf;font-style:normal}'
            }
          </style>
          {code.map((line, i) => (
            <div
              key={i}
              className="dev"
              style={{
                ...row,
                height: 44,
                whiteSpace: 'pre',
                fontSize: 24,
                background: i === 1 ? (changed ? '#2656478a' : '#39434098') : undefined,
                boxShadow: i === 1 ? 'inset 4px 0 rgba(255,187,116,' + editGlow + ')' : undefined,
              }}
            >
              <span style={{ width: 75, textAlign: 'center', fontSize: 19, color: '#809297' }}>{i + 8}</span>
              <span>{line}</span>
            </div>
          ))}
        </div>
        <div style={{ ...pos(632, 84, 444, 466), ...center, flexDirection: 'column', gap: 29 }}>
          <div style={{ ...type(19, 560, 0.08), color: dim }}>BASIC · PREVIEW</div>
          <div
            style={{
              ...center,
              width: 236,
              height: 236,
              borderRadius: 150,
              border: '5px solid ' + (preview ? '#91e3bd' : yellow),
              boxShadow: 'inset 0 0 0 8px #273236',
              ...type(58, 500, -0.056),
            }}
          >
            25:00
          </div>
          <div style={{ ...type(25, 520, -0.025), color: preview ? '#a4edce' : ivory }}>
            3 of {preview ? pricing.updatedBasic.limit : pricing.plans[0].limit} used
          </div>
        </div>
        <div style={{ ...pos(0, 506, 631, 44), ...row, gap: 10, color: teal, fontSize: 17, paddingLeft: 35 }}>
          {checking ? (
            <><LoaderCircle size={18} style={{ transform: 'rotate(' + frame * 14 + 'deg)' }} /> Checking…</>
          ) : (
            <><CheckCircle2 size={18} /> All checks passed</>
          )}
        </div>
      </div>
      <div
        style={{
          ...pos(186, 165, 708, 205),
          padding: '30px 36px',
          borderRadius: 24,
          background: '#233339',
          border: '1px solid #99b9ae82',
          boxShadow: '0 20px 65px #0009',
          opacity: message,
          transform: 'translateY(' + (1 - message) * -55 + 'px) scale(' + (0.93 + 0.07 * message) + ')',
        }}
      >
        <div style={{ ...row, gap: 13, color: '#b4c8c6', ...type(22, 520, -0.015) }}>
          <span
            style={{
              ...center,
              width: 38,
              height: 38,
              background: '#f8b772',
              color: '#152125',
              borderRadius: 38,
              fontWeight: 650,
            }}
          >
            M
          </span>
          <strong style={{ color: ivory }}>Maya</strong> · Product
        </div>
        <div style={{ fontSize: 34, lineHeight: 1.22, letterSpacing: -0.9, marginTop: 17, fontWeight: 470 }}>
          Can we give everyone on Basic <span style={{ color: '#ffbf82' }}>five sessions a day?</span>
        </div>
      </div>
      <Pointer f={frame} light points={[[select, 216, 220], [deploy, 986, 54]]} initial={[529, 353]} linger={16} />
    </div>
  );
}

export function Developer({ t }: { t: number }) {
  const track = ease(t, 16.8, 19.82);
  const closer = ease(t, 22.1, 23.78);
  const back = ease(t, 24.08, 25.7);
  return (
    <Camera
      shot="studio"
      t={t}
      x={867 + 42 * track + 15 * (closer - back)}
      y={456 - 55 * track - 15 * (closer - back)}
      zoom={1.063 + 0.303 * track + 0.119 * closer - 0.06 * back}
      blur={2.9 * (1 - ease(t, 15.84, 16.54))}
    >
      <div
        style={{
          ...pos(370, 121, 1075, 557),
          clipPath: 'polygon(0 1.6%,100% 0,99.9% 100%,0.23% 99.3%)',
          background: '#121b1b',
        }}
      >
        <Workspace t={t} />
        <Reflections t={t} />
      </div>
    </Camera>
  );
}

export function Editor({ t }: { t: number }) {
  const published = t >= 29.03;
  const changed = t >= 27.23;
  const focus = ease(t, 26.25, 26.93) - ease(t, 27.65, 28.26);
  const reveal = ease(t, 25.02, 25.78);
  const push = ease(t, 27.53, 28.96);
  const green = '#246c5e';
  const line = '1.5px solid #d6d3c9';
  const item = { ...row, gap: 18 };
  const roles = ['Basic', 'Advanced', 'Premium'];
  const zoom = 0.87 + 0.09 * reveal + 0.09 * focus + 0.075 * push;
  return (
    <AbsoluteFill style={{ background: 'radial-gradient(ellipse at 86% 33%,#224348,#0e1a1f 68%)' }}>
      <div
        style={{
          ...pos(0, 0, 1920, 1080),
          background: 'radial-gradient(ellipse at 15% 105%,#ca602740,transparent 55%)',
        }}
      />
      <div
        style={{
          ...pos(960, 540),
          transformOrigin: '0 0',
          transform: `perspective(3800px) translate(${-38 * push + 33 * focus}px,${130 * (1 - reveal) + 30 * push}px) rotateY(${-8 + 6 * reveal + 6 * push}deg) rotateX(${4 * (1 - reveal)}deg) scale(${zoom})`,
        }}
      >
        <div
          style={{
            ...pos(-826, -426, 1652, 852),
            color: '#192527',
            background: '#fbf8ef',
            boxShadow: '0 36px 105px #0009',
            borderRadius: 34,
            overflow: 'hidden',
            opacity: ramp(t, 25.03, 25.38),
          }}
        >
          <div
            style={{
              ...pos(0, 0, 1652, 128),
              ...item,
              padding: '0 61px',
              borderBottom: line,
              background: '#fcfaf4',
            }}
          >
            <Brand size={37} />
            <ChevronRight size={32} color="#8a918b" />
            <div style={{ ...type(38, 530, -0.045) }}>TomatoMeter</div>
            <span style={{ fontFamily: mono, fontSize: 27, marginLeft: 8, color: '#626965' }}>
              v{published ? pricing.nextVersion : pricing.version}
            </span>
            <div
              style={{
                ...item,
                ...type(33, 600, -0.025),
                marginLeft: 'auto',
                ...center,
                gap: 15,
                width: 286,
                height: 78,
                background: published ? green : '#dd480c',
                color: '#fffdf4',
                borderRadius: 44,
                transform: 'scale(' + (1 - 0.065 * pulse(t, 29.03, 0.1)) + ')',
              }}
            >
              {published ? <Check size={34} /> : <CloudUpload size={36} />}
              {published ? 'Published' : 'Publish'}
            </div>
          </div>
          <div style={{ ...item, ...pos(66, 173), ...type(29, 550, -0.025), color: '#546261' }}>
            <Layers size={32} />
            Pricing editor
          </div>
          <div
            style={{
              ...pos(62, 253, 1528, 514),
              borderRadius: 21,
              overflow: 'hidden',
              border: line,
              background: '#fffcf5',
            }}
          >
            <div style={{ ...pos(485, 0, 347, 514), background: '#fce6cc' }} />
            {roles.map((role, i) => (
              <div key={role} style={{ ...pos(485 + 347 * i, 0, 347, 514), borderLeft: line }}>
                <div
                  style={{
                    ...center,
                    ...pos(0, 0, 347, 137),
                    ...type(41, 610, -0.036),
                    color: i === 0 ? '#bb3e0d' : '#263434',
                  }}
                >
                  {role}
                </div>
              </div>
            ))}
            <div
              style={{ ...pos(0, 137, 1528, 161), borderTop: line, borderBottom: line, background: '#edc3911a' }}
            >
              <span style={{ ...pos(43, 60), ...type(39, 570, -0.027) }}>Daily sessions</span>
              {pricing.plans.map((p, i) => (
                <div
                  key={p.name}
                  style={{ ...pos(485 + 347 * i, 0, 347, 161), ...center, ...type(51, 550, -0.04) }}
                >
                  {i ? (
                    p.limit
                  ) : (
                    <div
                      style={{
                        ...row,
                        ...center,
                        gap: 29,
                        height: 91,
                        minWidth: 247,
                        borderRadius: 15,
                        border: '2.5px solid #f56528',
                        background: '#fffef9',
                        boxShadow: '0 0 0 ' + 8 * focus + 'px #f979332b',
                        fontWeight: 640,
                      }}
                    >
                      <span
                        style={{
                          ...center,
                          width: 52,
                          background: !changed && t > 26.97 ? '#fed2ab' : 'none',
                          color: changed ? '#c0410e' : 'inherit',
                          transform: 'scale(' + (1 + 0.17 * pulse(t, 27.36, 0.128)) + ')',
                        }}
                      >
                        {changed ? pricing.updatedBasic.limit : p.limit}
                      </span>
                    </div>
                  )}
                </div>
              ))}
            </div>
            {['Focus timer', 'Dark mode'].map((label, i) => (
              <div
                key={label}
                style={{ ...pos(0, 298 + 107 * i, 1528, 107), borderBottom: i ? undefined : line }}
              >
                <div style={{ ...pos(43, 35), ...type(33, 510, -0.022), color: '#51615f' }}>{label}</div>
                {roles.map((role, j) => (
                  <div key={role} style={{ ...center, ...pos(485 + 347 * j, 0, 347, 107), color: green }}>
                    {j || !i ? <CheckCircle2 size={37} /> : <Circle size={30} color="#a19b8f" />}
                  </div>
                ))}
              </div>
            ))}
          </div>
          <Pointer
            initial={[421, 586]}
            f={F(t)}
            points={[
              [F(27.23), 750, 481],
              [F(29.03), 1452, 78],
            ]}
            linger={12}
          />
        </div>
      </div>
      <div style={{ ...fill, background: 'radial-gradient(ellipse at 48% 51%,transparent 51%,#03151a44)' }} />
      <div
        style={{
          ...fill,
          background: 'radial-gradient(ellipse at 86% 20%,' + flame + '44,transparent 69%)',
          opacity: pulse(t, 29.99, 0.29),
        }}
      />
    </AbsoluteFill>
  );
}
