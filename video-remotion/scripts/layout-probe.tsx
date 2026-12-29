import { useEffect, useRef, useState } from 'react';
const audit = { frames: 0, labels: 0, alerts: {} as Record<string, [number, number, number]> };
const metrics = document.createElement('canvas').getContext('2d')!;
function scan(root: HTMLElement, i: number) {
  const area = root.getBoundingClientRect();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const boxes: { t: string; x: number; y: number; r: number; b: number }[] = [];
  function issue(key: string) {
    const a = audit.alerts[key] ?? [i, i, 0];
    a[1] = i;
    a[2]++;
    audit.alerts[key] = a;
  }
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const text = node.textContent?.trim();
    const parent = node.parentElement;
    if (!text || !parent || parent.tagName === 'STYLE') continue;
    let alpha = 1;
    let box: HTMLElement | null = parent;
    while (box && box !== root) {
      alpha *= +getComputedStyle(box).opacity;
      box = box.parentElement;
    }
    if (alpha < 0.5) continue;
    const rect = document.createRange();
    rect.selectNodeContents(node);
    const b = rect.getBoundingClientRect();
    if (b.width < 1 || b.height < 1) continue;
    const scale = 1920 / area.width;
    // Range rectangles include space for accents and descenders. Estimate
    // visible ink from the loaded face and clip to masked counter tracks.
    const styles = getComputedStyle(parent);
    metrics.font = styles.fontWeight + ' ' + styles.fontSize + ' ' + styles.fontFamily;
    const m = metrics.measureText(text);
    const factor = b.height / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent);
    const top = b.top + factor * (m.fontBoundingBoxAscent - m.actualBoundingBoxAscent);
    const bottom = b.bottom - factor * (m.fontBoundingBoxDescent - m.actualBoundingBoxDescent);
    let [x, y, r, bot] = [
      (b.left - area.left) * scale,
      (top - area.top) * scale,
      (b.right - area.left) * scale,
      (bottom - area.top) * scale,
    ];
    for (let el = parent as HTMLElement | null; el && el !== root; el = el.parentElement) {
      if (getComputedStyle(el).overflow !== 'hidden') continue;
      const clip = el.getBoundingClientRect();
      x = Math.max(x, (clip.left - area.left) * scale);
      y = Math.max(y, (clip.top - area.top) * scale);
      r = Math.min(r, (clip.right - area.left) * scale);
      bot = Math.min(bot, (clip.bottom - area.top) * scale);
    }
    if (r <= x || bot <= y) continue;
    if (x < 32 || r > 1888 || y < 28 || bot > 1052) issue('Near edge: ' + text);
    for (const prior of boxes) {
      const dx = Math.min(prior.r, r) - Math.max(prior.x, x);
      const dy = Math.min(prior.b, bot) - Math.max(prior.y, y);
      if (
        dx > 8 &&
        dy > 8 &&
        dx * dy > Math.min((r - x) * (bot - y), (prior.r - prior.x) * (prior.b - prior.y)) * 0.15
      ) {
        issue('Intersect: ' + prior.t + ' / ' + text);
      }
    }
    boxes.push({ t: text, x, y, r, b: bot });
  }
  audit.frames++;
  audit.labels += boxes.length;
}
function Auditor() {
  const [frame, go] = useState(0);
  const [hold] = useState(() => delayRender('Full motion layout scan', { timeoutInMilliseconds: 220000 }));
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let current = true;
    const task = setTimeout(async () => {
      await document.fonts.ready;
      if (!current || !area.current) return;
      scan(area.current, frame);
      if (frame % 300 === 0) console.log('CHECK ' + frame);
      if (frame < 2699) go(frame + 1);
      else {
        console.log('LINT ' + JSON.stringify(audit));
        continueRender(hold);
      }
    }, 0);
    return () => {
      current = false;
      clearTimeout(task);
    };
  }, [frame]);
  return (
    <div style={{ width: 1920, height: 1080, position: 'absolute' }} ref={area}>
      <Sequence from={-frame} durationInFrames={2700}>
        <Film />
      </Sequence>
    </div>
  );
}
registerRoot(() => (
  <Composition
    id="LayoutCheck"
    component={Auditor}
    fps={30}
    width={1920}
    height={1080}
    durationInFrames={1}
  />
));
