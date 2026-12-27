import { useMemo } from 'react';
import { FiAlertCircle, FiAlertTriangle, FiCheckCircle, FiInfo } from 'react-icons/fi';
import type { OrbitPricingReview, OrbitReviewStatus } from '../../../orbit/types/orbit';
import { reviewCounts, reviewRows } from '../../services/orbit-editor';

interface Props {
  review: { before: OrbitPricingReview | null; after: OrbitPricingReview | null };
}

const STATUS: Record<Exclude<OrbitReviewStatus, 'skip'>, { label: string; icon: typeof FiCheckCircle; className: string }> = {
  pass: { label: 'passes', icon: FiCheckCircle, className: 'text-tp-severity-success' },
  tip: { label: 'tip', icon: FiInfo, className: 'text-tp-primary' },
  warn: { label: 'warning', icon: FiAlertTriangle, className: 'text-tp-severity-warning' },
  fail: { label: 'fails', icon: FiAlertCircle, className: 'text-tp-severity-error' },
};

function countLabel(status: Exclude<OrbitReviewStatus, 'skip'>, count: number): string {
  if (status === 'pass') return `${count} passed`;
  if (status === 'fail') return `${count} failed`;
  const noun = status === 'tip' ? 'tip' : 'warning';
  return `${count} ${count === 1 ? noun : `${noun}s`}`;
}

/**
 * SPHERE's checks of a suggested pricing against the pricing design method,
 * made by code rather than the model: what each check finds in the proposal,
 * and what it found in the pricing in the editor when that differs.
 */
export default function OrbitPricingReviewCard({ review }: Props) {
  const rows = useMemo(() => reviewRows(review), [review]);
  if (!review.after || rows.length === 0) return null;

  const counts = reviewCounts(rows);
  const space = review.after.configurationSpace;
  const plans = review.after.plans.length;
  const addOns = review.after.addOns.length;
  const tags = review.after.tags?.length ?? 0;
  // Features nobody could buy are worth seeing without opening the card.
  const missesFeatures = rows.some(row => row.id === 'feature-coverage' && row.status !== 'pass');

  return (
    <details data-orbit-review open={missesFeatures} className="group mt-2 w-full min-w-[15rem] rounded-xl border border-tp-hairline bg-tp-canvas text-[12px] text-tp-ink shadow-sm">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 [&::-webkit-details-marker]:hidden">
        <span className="font-semibold">Method checks</span>
        <span className="flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5 text-[11px]">
          {counts.map(({ status, count }) => {
            if (status === 'skip') return null;
            const { icon: Icon, className } = STATUS[status];
            return (
              <span key={status} className={`inline-flex items-center gap-1 ${className}`}>
                <Icon className="h-3 w-3" aria-hidden />
                {countLabel(status, count)}
              </span>
            );
          })}
        </span>
      </summary>
      <div className="border-t border-tp-hairline px-3 py-2">
        <p className="text-[11px] text-tp-steel">
          {plans} {plans === 1 ? 'plan' : 'plans'} · {addOns} {addOns === 1 ? 'add-on' : 'add-ons'} ·{' '}
          {tags > 0 ? `${tags} ${tags === 1 ? 'tag' : 'tags'} · ` : ''}
          {space.exact ? '' : 'up to '}
          {space.size} possible {space.size === 1 ? 'subscription' : 'subscriptions'}
        </p>
        <ul className="mt-1.5 flex flex-col gap-1.5">
          {rows.map(row => {
            const status = STATUS[row.status as Exclude<OrbitReviewStatus, 'skip'>];
            const Icon = status.icon;
            return (
              <li key={row.id} data-check={row.id} data-status={row.status} className="flex items-start gap-1.5">
                <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${status.className}`} aria-label={status.label} />
                <div className="min-w-0">
                  <p className="leading-snug">
                    {row.title}
                    {row.before ? (
                      <span className="ml-1 text-[10px] text-tp-muted">(was: {STATUS[row.before as Exclude<OrbitReviewStatus, 'skip'>].label})</span>
                    ) : null}
                  </p>
                  {row.findings.map(finding => (
                    <p key={finding} className="text-[11px] leading-snug text-tp-steel [overflow-wrap:anywhere]">
                      {finding}
                    </p>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </details>
  );
}
