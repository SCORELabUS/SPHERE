import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  LuArrowUpRight,
  LuChartNoAxesCombined,
  LuGitBranch,
  LuMaximize2,
  LuPanelsTopLeft,
  LuX,
} from 'react-icons/lu';

const views = [
  {
    label: 'Configurations',
    heading: 'Compare',
    emphasis: 'configurations.',
    Icon: LuPanelsTopLeft,
    image: 'pricing',
    alt: 'Slack plans compared side by side in the SPHERE pricing overview',
    text: 'Compare features, usage limits and add-on costs across configurations.',
    to: '/editor',
    action: 'Try the editor',
  },
  {
    label: 'Versions',
    heading: 'Trace every',
    emphasis: 'change.',
    Icon: LuGitBranch,
    image: 'versions',
    alt: 'Version history of a Slack pricing in SPHERE',
    text: 'Pick two versions on the timeline to see which prices, features and limits changed between releases.',
    to: '/pricings',
    action: 'Browse pricings',
  },
  {
    label: 'Analytics',
    heading: 'Measure the',
    emphasis: 'impact.',
    Icon: LuChartNoAxesCombined,
    image: 'analytics',
    alt: 'Pricing metrics and charts for Slack in SPHERE Analytics',
    text: 'See how adding a feature or changing a price affects the range of subscriptions and what customers pay.',
    to: '/collections',
    action: 'Explore collections',
  },
];

export default function ProductTour() {
  const [current, setCurrent] = useState(0);
  const previous = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const view = views[current];
  const src = '/assets/landing/readme-' + view.image + '.webp';
  return (
    <section className="sp-section sp-tour" aria-labelledby="tour-title">
      <div className="sp-wrap">
        <p className="sp-kicker">Inside SPHERE</p>
        <h2 id="tour-title" aria-live="polite">
          <span key={current}>
            {view.heading} <em>{view.emphasis}</em>
          </span>
        </h2>
        <div
          className="sp-tour-layout"
          data-direction={current < previous.current ? 'back' : 'next'}
        >
          <div
            className="sp-tour-controls"
            data-active={current}
            role="group"
            aria-label="Product preview"
          >
            {views.map(({ label, Icon, text, action, to }, index) => (
              <div className="sp-choice" key={label}>
                <button
                  type="button"
                  aria-expanded={current === index}
                  aria-controls={'sp-copy-' + index}
                  onClick={() => {
                    previous.current = current;
                    setCurrent(index);
                  }}
                >
                  <Icon aria-hidden /> {label}
                </button>
                <div hidden={current !== index} id={'sp-copy-' + index}>
                  <p>{text}</p>
                  <Link className="sp-link" to={to}>
                    {action} <LuArrowUpRight aria-hidden />
                  </Link>
                </div>
              </div>
            ))}
          </div>
          <button
            type="button"
            className="sp-screen"
            aria-label={'Enlarge screenshot. ' + view.alt}
            onClick={() => dialog.current?.showModal()}
          >
            <img key={src} loading="lazy" alt={view.alt} src={src} width="1600" height="1000" />
            <LuMaximize2 aria-hidden />
          </button>
          <dialog
            ref={dialog}
            aria-label={view.alt}
            className="sp-lightbox"
            onClick={event => {
              if (event.target === dialog.current) dialog.current.close();
            }}
          >
            <button
              type="button"
              aria-label="Close preview"
              onClick={() => dialog.current?.close()}
            >
              <LuX />
            </button>
            <div tabIndex={0} role="region" aria-label="Scrollable screenshot">
              <img loading="lazy" alt={view.alt} src={src} />
            </div>
          </dialog>
        </div>
      </div>
    </section>
  );
}
