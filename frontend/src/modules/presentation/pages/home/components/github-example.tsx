import SphereSelect from '../../../../core/components/SphereSelect';
import { useId, useState } from 'react';
import { FaGithub } from 'react-icons/fa';
import { LuArrowUpRight, LuCheck, LuMinus, LuPlus, LuRotateCcw } from 'react-icons/lu';
import { Link } from 'react-router-dom';
import {
  copilot,
  githubSource,
  initialFilters,
  matchGithub,
  requirements,
  total,
  type Filters,
} from '../github-pricing';

const number = (value: number) => value.toLocaleString('en-US');

// 79 columns of 24 dots, one for every subscription in the 2025 model.
function Matches({ count }: { count: number }) {
  const id = useId();
  return (
    <svg className="sp-match-grid" viewBox="0 0 316 96" aria-hidden>
      <defs>
        <pattern id={id} width="4" height="4" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1.28" fill="white" />
        </pattern>
        <mask id={id + '-dots'}>
          <rect width="316" height="96" fill={`url(#${id})`} />
        </mask>
      </defs>
      <g mask={`url(#${id}-dots)`}>
        <rect width="316" height="96" fill="#514b43" />
        <rect className="sp-match-fill" width={(316 * count) / total} height="96" fill="#ff925a" />
      </g>
    </svg>
  );
}

export default function GithubExample() {
  const [filters, setFilters] = useState(initialFilters);
  const [seats, setSeats] = useState(5);
  const { count, plan, assistant, security, perSeat, needsQuote } = matchGithub(filters);

  return (
    <section className="sp-example" id="github-example" aria-labelledby="github-title">
      <div className="sp-section sp-wrap">
        <p className="sp-kicker">Interactive example · March 2025</p>
        <h2 id="github-title">
          Which GitHub configuration <em>fits your needs?</em>
        </h2>
        <p className="sp-description">
          Choose what your team needs. SPHERE filters the 1,896 configurations and shows the
          lowest-cost match for those requirements.
        </p>
        <div className="sp-config">
          <div className="sp-inputs">
            <div className="sp-model">
              <h3>
                <FaGithub aria-hidden /> GitHub
              </h3>
              <button
                type="button"
                onClick={() => {
                  setFilters(initialFilters);
                  setSeats(5);
                }}
              >
                <LuRotateCcw aria-hidden /> Reset
              </button>
            </div>
            <div className="sp-seats">
              <span>Team size</span>
              <div>
                <button
                  type="button"
                  aria-label="Remove one seat"
                  disabled={seats === 1}
                  onClick={() => setSeats(seats - 1)}
                >
                  <LuMinus aria-hidden />
                </button>
                <span>
                  {seats} {seats === 1 ? 'seat' : 'seats'}
                </span>
                <button
                  type="button"
                  aria-label="Add one seat"
                  disabled={seats === 100}
                  onClick={() => setSeats(seats + 1)}
                >
                  <LuPlus aria-hidden />
                </button>
              </div>
            </div>
            <div className="sp-selects">
              <label>
                Actions minutes / month
                <SphereSelect
                  aria-label="Actions minutes / month"
                  value={filters.minutes}
                  onValueChange={value => setFilters({ ...filters, minutes: Number(value) })}
                >
                  {[2000, 3000, 50000].map(m => (
                    <option key={m} value={m}>
                      {number(m)} or more
                    </option>
                  ))}
                </SphereSelect>
              </label>
              <label>
                Copilot edition
                <SphereSelect
                  aria-label="Copilot edition"
                  value={filters.copilot}
                  onValueChange={value =>
                    setFilters({ ...filters, copilot: value as Filters['copilot'] })
                  }
                >
                  {Object.keys(copilot).map(name => (
                    <option key={name} value={name}>
                      {name === 'Any' ? 'No preference' : name}
                    </option>
                  ))}
                </SphereSelect>
              </label>
            </div>
            <fieldset>
              <legend>Required features</legend>
              {(Object.keys(requirements) as (keyof typeof requirements)[]).map(key => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={filters[key]}
                    onChange={e => setFilters({ ...filters, [key]: e.currentTarget.checked })}
                  />
                  <span>
                    <LuCheck aria-hidden />
                  </span>
                  {requirements[key]}
                </label>
              ))}
            </fieldset>
          </div>
          <div className="sp-result" role="status" aria-atomic="true">
            <p>
              <strong>{number(count)}</strong> of 1,896 options match
            </p>
            <Matches count={count} />
            <div className="sp-receipt">
              <p>
                GitHub {plan.name} × {seats}
                <span>${number(plan.price * seats)}</span>
              </p>
              {filters.copilot !== 'Any' && (
                <p>
                  Copilot {filters.copilot} × {seats}
                  <span>${number(assistant * seats)}</span>
                </p>
              )}
              {filters.security && (
                <p>
                  Advanced Security × {seats}
                  <span>${number(security * seats)}</span>
                </p>
              )}
              {needsQuote && (
                <p>
                  Enterprise Cloud<span>Contact sales</span>
                </p>
              )}
              <div>
                <span>{needsQuote ? 'Subtotal' : 'Estimated total'}</span>
                <strong key={perSeat * seats}>${number(perSeat * seats)}</strong> / month
              </div>
            </div>
            <small>
              {needsQuote && 'Enterprise Cloud requires a separate quote. '}
              {filters.security && 'Assumes one active committer per seat. '}Historical USD rates.
              Excludes metered extras.
            </small>
          </div>
        </div>
        <div className="sp-config-links">
          <a href={githubSource} className="sp-link">
            GitHub 2025 · SPECTRA v1.4.0 <LuArrowUpRight aria-hidden />
          </a>
          <Link to="/harvey" className="sp-link">
            Compare other configurations with HARVEY <LuArrowUpRight aria-hidden />
          </Link>
        </div>
      </div>
    </section>
  );
}
