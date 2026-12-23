import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import { FaGithub } from 'react-icons/fa';
import { LuArrowDown, LuArrowRight, LuArrowUpRight } from 'react-icons/lu';
import { FUNDERS, REPO } from '../data';

export function Supporters() {
  return (
    <section className="sp-support sp-wrap" aria-label="Supporting institutions">
      <p>Supported by</p>
      {FUNDERS.map(funder => (
        <a key={funder.name} href={funder.href}>
          <img src={funder.image} alt={funder.name} />
        </a>
      ))}
    </section>
  );
}

function GlassSphere() {
  return (
    <div className="sp-glass" aria-hidden>
      <img src="/assets/landing/layers.webp" alt="" />
      <svg viewBox="0 0 600 600" fill="none">
        <g stroke="currentColor" strokeWidth="1">
          <path d="M371 127 422 76H495 M195 267 90 154H4 M432 378 495 441H588" />
          <circle cx="371" cy="127" r="4" />
          <circle cx="195" cy="267" r="4" />
          <circle cx="432" cy="378" r="4" />
          <path d="M62 104h12m-6-6v12M527 241h12m-6-6v12M100 470h12m-6-6v12" />
        </g>
        <text x="434" y="65">
          Plans
        </text>
        <text x="4" y="143">
          Features
        </text>
        <text x="506" y="430">
          Add-ons
        </text>
      </svg>
    </div>
  );
}

export default function HeroSection({ cinematic }: { cinematic: boolean }) {
  const hero = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: hero, offset: ['start start', 'end start'] });
  const y = useTransform(scrollYProgress, [0, 1], ['0%', '18%']);

  return (
    <section className="sp-cover" ref={hero} aria-labelledby="sp-title">
      {cinematic && (
        <motion.div style={{ y: reduced ? 0 : y }} className="sp-scene">
          <img src="/assets/landing/horizon.webp" alt="" />
        </motion.div>
      )}
      <div className="sp-hero sp-wrap">
        <div className="sp-intro">
          {!cinematic && (
            <a className="sp-source" href={REPO}>
              <FaGithub aria-hidden /> Open source on GitHub <LuArrowUpRight aria-hidden />
            </a>
          )}
          <h1 id="sp-title">
            {cinematic ? (
              <>
                SaaS pricing,
                <br />
                <em>in motion.</em>
              </>
            ) : (
              <>
                Version control
                <br />
                for SaaS <em>pricing.</em>
              </>
            )}
          </h1>
          <p>
            {cinematic
              ? 'Design, version and analyze SaaS pricing. See how GitHub turned three plans into 1,896 ways to subscribe.'
              : 'Design plans, compare versions and find the best mix of features and add-ons for your customers.'}
          </p>
          <div className="sp-actions">
            <Link className="sp-cta" to="/editor">
              Open editor <LuArrowRight aria-hidden />
            </Link>
            <Link className="sp-cta sp-outline" to="/pricings">
              Explore pricings
            </Link>
          </div>
        </div>
        {!cinematic && <GlassSphere />}
      </div>
      {cinematic && (
        <div className="sp-wrap sp-scroll">
          <a href="#github-story">
            <LuArrowDown aria-hidden /> Scroll to explore
          </a>
        </div>
      )}
    </section>
  );
}
