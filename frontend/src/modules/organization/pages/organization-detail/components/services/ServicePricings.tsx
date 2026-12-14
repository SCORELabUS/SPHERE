import Iconify from '../../../../../core/components/iconify';
import type { LinkedPricing } from './ServiceTreeNode';
import ServicePricingView, { type PricingLoader } from './ServicePricingView';
import { BADGE_SHAPE, BADGE_TONES } from './badgeTones';
import { planSummary, servicePricings, shownPricingIndex } from './pricings';

interface Props {
  pricingIds: string[];
  linkedPricing: (pricingId: string) => LinkedPricing | null;
  /** The pricing picked (in the tree or here), by its place in the service's list; none is rendered until one is. */
  selected: number | null;
  onSelect: (index: number) => void;
  loadPricing: PricingLoader;
}

/**
 * A service's pricings: a card for each one the viewer may list and, once one
 * is picked, that one rendered below them as the Overview of its page renders
 * it (nothing is read before). The ones they may not list are only counted.
 */
export default function ServicePricings({ pricingIds, linkedPricing, selected, onSelect, loadPricing }: Props) {
  if (!pricingIds.length) {
    return <p className="text-sm text-tp-steel">No pricings are linked to this service.</p>;
  }

  const { visible, hidden } = servicePricings(pricingIds, linkedPricing);
  const shown = shownPricingIndex(visible, selected);
  const picked = visible.find(entry => entry.index === shown);

  return (
    <div className="grid gap-4">
      {visible.length > 0 && (
        <ul className="grid gap-2 sm:grid-cols-2" aria-label="Pricings">
          {visible.map(({ index, pricingId, pricing }) => {
            const summary = planSummary(pricing.plans, pricing.addOns);
            return (
              <li key={pricingId} className="min-w-0">
                <button
                  type="button"
                  onClick={() => onSelect(index)}
                  aria-pressed={index === shown}
                  className={`grid h-full w-full cursor-pointer gap-1 rounded-xl border p-3 text-left transition-colors ${
                    index === shown
                      ? 'border-tp-primary/50 bg-tp-primary/5'
                      : 'border-tp-hairline hover:border-tp-primary/30 hover:bg-tp-surface'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Iconify icon="tabler:currency-dollar" width={16} className="shrink-0 text-tp-steel" />
                    <span className="min-w-0 break-words text-sm font-semibold text-tp-ink">
                      {pricing.name}
                    </span>
                    <span className={`${BADGE_SHAPE} ${BADGE_TONES.indigo} shrink-0`}>Pricing</span>
                    {pricing.private && (
                      <Iconify
                        icon="mdi:lock-outline"
                        width={13}
                        className="shrink-0 text-tp-steel"
                        aria-label="Private version"
                      />
                    )}
                  </span>
                  <span className="flex flex-wrap gap-x-2 text-xs text-tp-steel">
                    {pricing.version && <span className="font-mono text-[11px]">{pricing.version}</span>}
                    {summary && <span>{summary}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {hidden > 0 && (
        <p className="flex items-center gap-2 text-xs text-tp-steel">
          <Iconify icon="mdi:lock-outline" width={13} className="shrink-0" />
          {hidden === 1 ? '1 pricing you cannot see' : `${hidden} pricings you cannot see`}
        </p>
      )}
      {picked ? (
        <ServicePricingView
          key={picked.pricingId}
          pricingId={picked.pricingId}
          pricing={picked.pricing}
          loadPricing={loadPricing}
        />
      ) : (
        visible.length > 0 && (
          <p className="flex items-center gap-2 rounded-xl border border-dashed border-tp-hairline-strong px-4 py-6 text-sm text-tp-steel">
            <Iconify icon="mdi:arrow-up" width={16} className="shrink-0" />
            {visible.length === 1 ? 'Pick the pricing above to see it here.' : 'Pick a pricing above to see it here.'}
          </p>
        )
      )}
    </div>
  );
}
