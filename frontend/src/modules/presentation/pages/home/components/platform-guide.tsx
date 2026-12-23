import { useState } from 'react';
import { Link } from 'react-router-dom';
import { LuArrowUpRight, LuPlus } from 'react-icons/lu';
import { DOCS, REPO } from '../data';
import { Wordmark } from './landing-header';

const features = [
  {
    title: 'Organizations and permissions',
    description:
      'Create an organization for each team or course and nest them under a parent. Invite members, grant access to individual pricings or collections, and preview what a member or visitor can see.',
    links: [['Explore organizations', '/organizations']],
  },
  {
    title: 'Collections and sharing',
    description:
      'Import a ZIP of pricings into a collection. Keep drafts private, share an anonymous link for review or cite a public version with a permanent link that survives renames. Follow any pricing to hear about updates.',
    links: [['Browse collections', '/collections']],
  },
  {
    title: 'Visual and YAML editing',
    description:
      'Design plans, add-ons and usage limits in the visual editor. Switch to Pricing2Yaml to edit the same model as code. Check validation messages and preview the pricing table as you work.',
    links: [
      ['Open the editor', '/editor'],
      [
        'Pricing2Yaml syntax',
        DOCS + '/pricing-description-languages/Pricing2Yaml/the-pricing2yaml-syntax',
      ],
    ],
  },
  {
    title: 'Version history and pull requests',
    description:
      'Trace a plan back to the version that introduced it. Fork a pricing, propose changes from your fork or a YAML file, and review the differences. Resolve conflicts before merging the new version.',
    links: [['Browse pricings', '/pricings']],
  },
  {
    title: 'Pricing analytics',
    description:
      'Compare 33 metrics across versions and collections. Track the cheapest and most expensive subscriptions, see how limits evolve, and measure how much choice a new add-on creates.',
    links: [['Explore collections', '/collections']],
  },
  {
    title: 'Configuration space exploration',
    description:
      'Explore valid combinations of plans and add-ons. Filter subscriptions by the features and usage limits you need, then find the lowest price that fits.',
    links: [['Try the GitHub example', '#github-example']],
  },
  {
    title: 'AI-assisted pricing comparisons',
    description:
      'Ask HARVEY to compare a saved pricing with a competitor’s website. A-MINT turns the page into a structured pricing model. PRIME analyzes the options so HARVEY can explain which subscription fits your requirements.',
    links: [['Ask HARVEY', '/harvey']],
  },
  {
    title: 'Workspace automation',
    description:
      'Ask ORBIT who can access a collection, or have it prepare a change to your workspace. You review and confirm the plan before ORBIT carries it out. Connect Claude or ChatGPT through MCP using OAuth or a scoped API key.',
    links: [['Connect ORBIT via MCP', 'https://github.com/SCORELabUS/sphere-orbit-plugin']],
  },
  {
    title: 'Services and API datasheets',
    beta: true,
    description:
      'Map services and dependencies, document interfaces and attach pricing versions. Publish and review Markdown consumption terms and add datasheets to API products. Enable beta features in Settings to try these tools.',
    links: [['Explore organizations', '/organizations']],
  },
  {
    title: 'Runtime feature management',
    description:
      'Read pricing versions through the REST API with scoped keys. Connect SPACE to your application to decide which features a customer can use based on their subscription.',
    links: [
      ['API reference', REPO + '/blob/main/api/docs/sphere-api-docs.yaml'],
      ['SPACE guide', DOCS + '/space/introduction'],
    ],
  },
  {
    title: 'Self-hosting',
    description:
      'Run SPHERE on your own infrastructure with Docker Compose. Choose whether to enable the AI assistants and connect them to OpenAI or a model you host yourself.',
    links: [
      ['Deployment guide', DOCS + '/sphere/self-hosting'],
      ['Source code', REPO],
    ],
  },
];

function GuideEntry({ index }: { index: number }) {
  const { title, description, links, beta } = features[index];
  const [expanded, setExpanded] = useState(index === 0);
  return (
    <div className="sp-entry">
      <h3>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={'sp-feature-' + index}
          onClick={() => setExpanded(!expanded)}
        >
          {title} {beta && <small>Beta</small>}
          <LuPlus aria-hidden />
        </button>
      </h3>
      <div className="sp-expand" id={'sp-feature-' + index} aria-hidden={!expanded}>
        <div>
          <p>{description}</p>
          <div className="sp-resource-links">
            {links.map(([label, href]) =>
              href.startsWith('/') ? (
                <Link key={label} className="sp-link" tabIndex={expanded ? 0 : -1} to={href}>
                  {label}
                  <LuArrowUpRight aria-hidden />
                </Link>
              ) : (
                <a key={label} className="sp-link" tabIndex={expanded ? 0 : -1} href={href}>
                  {label}
                  <LuArrowUpRight aria-hidden />
                </a>
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function PlatformGuide() {
  return (
    <section className="sp-wrap sp-section sp-split sp-guide" aria-labelledby="guide-title">
      <div>
        <p className="sp-kicker">Platform guide</p>
        <h2 id="guide-title">
          Tools for
          <br /> your team.
        </h2>
        <a className="sp-link" href={DOCS + '/sphere/introduction'}>
          Read the documentation <LuArrowUpRight aria-hidden />
        </a>
      </div>
      <div>
        {features.map(({ title }, index) => (
          <GuideEntry key={title} index={index} />
        ))}
      </div>
    </section>
  );
}

export function Research() {
  return (
    <section className="sp-wrap sp-section sp-split sp-academic" aria-labelledby="research-title">
      <img
        loading="lazy"
        src="/assets/landing/research/group.webp"
        alt="The SPHERE research team visiting an archaeological site"
      />
      <div>
        <p className="sp-kicker">Research and education</p>
        <h2 id="research-title">
          Built in <em>Seville.</em>
        </h2>
        <p className="sp-description">
          SPHERE grew out of research at SCORE Lab, Universidad de Sevilla. Across two courses, 214
          students used the platform. In one course alone, 31 teams created 204 pricing versions as
          their software evolved.
        </p>
        <div className="sp-actions">
          <Link className="sp-link" to="/research">
            Explore the research <LuArrowUpRight aria-hidden />
          </Link>
          <Link className="sp-link" to="/team">
            Meet the team <LuArrowUpRight aria-hidden />
          </Link>
        </div>
      </div>
    </section>
  );
}

export function LandingFooter() {
  return (
    <footer className="sp-foot">
      <div className="sp-wrap">
        <Wordmark />
        <nav aria-label="Footer">
          <Link to="/editor">Editor</Link>
          <Link to="/pricings">Pricings</Link>
          <Link to="/contributions">Contributions</Link>
          <a href={DOCS + '/sphere/introduction'}>Documentation</a>
          <a href={REPO}>GitHub</a>
        </nav>
      </div>
    </footer>
  );
}
