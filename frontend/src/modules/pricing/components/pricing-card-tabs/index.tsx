import { motion } from 'framer-motion';
import BetaBadge from '../../../beta/components/beta-badge';
import type { Tab } from '../../types/card';

export default function PricingCardTabs({
  tab,
  setTab,
  showSettingsTab,
  showVersions = true,
  showPricingTools = true,
  showDatasheet = false,
  showPullRequests = false,
  openPullRequests = null,
}: {
  tab: Tab;
  setTab: (tab: Tab) => void;
  showSettingsTab: boolean;
  showVersions?: boolean;
  showPricingTools?: boolean;
  /** The Datasheet tab of API products (beta): the caller decides it from the pricing and the user's beta switch. */
  showDatasheet?: boolean;
  /** The Pull requests tab, for signed-in users. */
  showPullRequests?: boolean;
  /** The open pull requests the caller sees, shown on its tab; null until known. */
  openPullRequests?: number | null;
}) {
  return (
        <div className="mb-6 border-b border-tp-hairline">
          <div
            className="mb-2 flex gap-2 overflow-x-auto pb-2 md:hidden"
            style={{
              scrollbarWidth: 'none',
              msOverflowStyle: 'none',
              WebkitOverflowScrolling: 'touch',
            }}
          >
            {(
              [
                ['overview', 'Overview'],
                ...(showDatasheet ? [['datasheet', 'Datasheet'] as const] : []),
                ...(showPricingTools ? [['analytics', 'Analytics'] as const, ['config-space', 'Config Space'] as const] : []),
                ...(showVersions ? [['versions', 'Versions'] as const] : []),
                ...(showPullRequests ? [['pull-requests', 'Pull requests'] as const] : []),
                ...(showSettingsTab ? [['settings', 'Settings'] as const] : []),
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`shrink-0 cursor-pointer whitespace-nowrap rounded-full px-4 py-2 text-sm font-medium transition-all ${
                  tab === k
                    ? 'bg-tp-primary text-tp-on-primary shadow-sm'
                    : 'bg-tp-surface text-tp-steel hover:bg-tp-hairline hover:text-tp-ink'
                }`}
              >
                {l}
                {k === 'datasheet' && <BetaBadge className="ml-1.5" />}
                {k === 'pull-requests' && openPullRequests !== null && (
                  <span className="ml-1.5 tabular-nums opacity-80">{openPullRequests}</span>
                )}
              </button>
            ))}
          </div>
          <div className="hidden gap-1 md:flex">
            {(
              [
                ['overview', 'Overview'],
                ...(showDatasheet ? [['datasheet', 'Datasheet'] as const] : []),
                ...(showPricingTools ? [['analytics', 'Analytics'] as const, ['config-space', 'Configuration Space'] as const] : []),
                ...(showVersions ? [['versions', 'Versions'] as const] : []),
                ...(showPullRequests ? [['pull-requests', 'Pull requests'] as const] : []),
                ...(showSettingsTab ? [['settings', 'Settings'] as const] : []),
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`relative cursor-pointer whitespace-nowrap px-4 py-2.5 text-sm font-medium transition-colors ${tab === k ? 'text-tp-primary' : 'text-tp-steel hover:text-tp-ink'}`}
              >
                {l}
                {k === 'datasheet' && <BetaBadge className="ml-1.5" />}
                {k === 'pull-requests' && openPullRequests !== null && (
                  <span className="ml-1.5 rounded-full bg-tp-surface px-1.5 text-xs tabular-nums text-tp-slate">
                    {openPullRequests}
                  </span>
                )}
                {tab === k && (
                  <motion.div
                    layoutId="pricing-tab"
                    className="absolute bottom-0 left-0 right-0 h-0.5 bg-tp-primary"
                    transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                  />
                )}
              </button>
            ))}
          </div>
        </div>

  );
}
