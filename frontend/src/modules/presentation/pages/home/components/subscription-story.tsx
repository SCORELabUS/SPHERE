import { useEffect, useRef } from 'react';
import { useReducedMotion, useScroll } from 'framer-motion';

import { FaGithub } from 'react-icons/fa';
import { githubSource, history, total } from '../github-pricing';

const chapters = [
  {
    snapshot: history[0],
    title: (
      <>
        Four plans.
        <br />
        <em>11 options.</em>
      </>
    ),
    description:
      'In 2019, GitHub offered three add-ons. Pairing them with the right plans gave customers 11 ways to subscribe. Each dot represents one valid combination.',
  },
  {
    snapshot: history[2],
    title: (
      <>
        One fewer plan.
        <br />
        <em>216 options.</em>
      </>
    ),
    description:
      'By 2021, GitHub had reduced its plans to three. But with ten add-ons to mix and match, customers now had nearly twenty times as many choices.',
  },
  {
    snapshot: history[6],
    title: (
      <>
        Still three plans.
        <br />
        <em>1,896 options.</em>
      </>
    ),
    description:
      'In 2025, GitHub offered 15 add-ons and over 170 times as many combinations as in 2019. Which ones fit your team? SPHERE checks the rules, like Copilot Business requiring Team or Enterprise.',
  },
];

const goldenAngle = Math.PI * (3 - Math.sqrt(5));
// Visit different latitudes first, so even the first eleven points span the whole globe.
const points = Array.from({ length: total }, (_, i) => {
  const index = (i * 349) % total;
  const y = 1 - (2 * index + 1) / total;
  const radius = Math.sqrt(1 - y * y);
  return {
    x: radius * Math.cos(index * goldenAngle),
    y,
    z: radius * Math.sin(index * goldenAngle),
  };
});

function draw(canvas: HTMLCanvasElement, progress: number, count: number) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const size = Math.round(canvas.clientWidth * Math.min(2, window.devicePixelRatio));
  if (!size) return;
  if (size !== canvas.width) canvas.width = canvas.height = size;
  ctx.setTransform(size / 2, 0, 0, size / 2, size / 2, size / 2);
  ctx.clearRect(-1, -1, 2, 2);
  const angle = progress * Math.PI * 0.85;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  for (let i = 0; i < count; i++) {
    const { x, y, z } = points[i];
    const depth = z * cos - x * sin;
    const scale = 0.765 / (1 - depth * 0.28);
    const px = (x * cos + z * sin) * scale;
    const py = y * scale;
    ctx.fillStyle = depth < 0 ? '#ff5a14' : '#ffb36d';
    ctx.globalAlpha = i < 11 ? 1 : 0.6 + depth * 0.4;
    ctx.beginPath();
    ctx.arc(
      px,
      py,
      (0.011 + 0.003 * depth) * scale * (i < 11 ? 3 - 2 * progress : 1),
      0,
      2 * Math.PI
    );
    ctx.fill();
  }
}

export default function SubscriptionStory() {
  const story = useRef<HTMLElement>(null);
  const globe = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: story, offset: ['start center', 'end center'] });

  useEffect(() => {
    const canvas = globe.current;
    if (!canvas) return;
    // Hold both endpoints while their captions are centered in the viewport.
    const render = () => {
      const position = scrollYProgress.get() * chapters.length - 0.5;
      const segment = Math.min(1, Math.max(0, Math.floor(position)));
      const t = Math.max(0, Math.min(1, (position - segment - 0.24) / 0.52));
      const mix = reduced ? Number(t >= 0.5) : t * t * (3 - 2 * t);
      const from = chapters[segment].snapshot.count;
      const to = chapters[segment + 1].snapshot.count;
      draw(canvas, (segment + mix) / 2, Math.round(from + (to - from) * mix));
    };
    const observer = new ResizeObserver(render);
    observer.observe(canvas);
    const unsubscribe = scrollYProgress.on('change', render);
    render();
    return () => {
      observer.disconnect();
      unsubscribe();
    };
  }, [reduced, scrollYProgress]);

  return (
    <section
      className="sp-story"
      id="github-story"
      ref={story}
      aria-label="The evolution of GitHub pricing"
    >
      <div className="sp-wrap">
        <div className="sp-sticky" aria-hidden>
          <div className="sp-orbits">
            <canvas ref={globe} />
          </div>
        </div>
        <div className="sp-steps">
          {chapters.map(({ snapshot, title, description }) => (
            <div key={snapshot.year}>
              <p className="sp-story-brand">
                <FaGithub aria-hidden /> GitHub <span>{snapshot.year}</span>
              </p>
              <h2>{title}</h2>
              <p className="sp-description">{description}</p>
              {snapshot.year === 2025 && (
                <a className="sp-link" href={githubSource}>
                  View GitHub’s pricing history ↗
                </a>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
