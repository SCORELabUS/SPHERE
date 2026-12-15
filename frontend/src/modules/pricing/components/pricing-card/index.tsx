import CardMenu, {type MenuItem} from '../../../artifacts/CardMenu';
import { motion } from 'framer-motion';
import { useRouter } from '../../../core/hooks/useRouter';
import OrgAvatar from '../../../core/components/org-avatar';
import { getCurrency } from '../stats';
import { hasAnalytics } from '../../../core/utils/pricing-analytics';
import FavoriteButton from '../favorite-button';

interface PricingEntry {
  /** The pricing's identity; without it the card draws no favorite star. */
  pricingId?: string;
  name: string;
  slug: string;
  organization: { id: string; name: string; displayName: string; avatar: string };
  version: string;
  collection: { id: string; name: string; slug: string } | null;
  createdAt: string;
  currency: string;
  analytics: {
    configurationSpaceSize: number;
    minSubscriptionPrice: number;
    maxSubscriptionPrice: number;
  };
}

export type { MenuItem } from '../../../artifacts/CardMenu';

interface Props {
  data: PricingEntry;
  onRemoved?: () => void;
  showMenu?: boolean;
  menuItems?: MenuItem[];
}

export default function PricingCard({ data, showMenu = false, menuItems = [] }: Props) {
  const router = useRouter();
  const handleNavigate = () => {
    const pricingPath = `/pricings/${data.organization.id}/${data.slug}`;
    const collectionSlug = data.collection?.slug || data.collection?.name;

    router.push(
      collectionSlug
        ? `${pricingPath}?collection=${encodeURIComponent(collectionSlug)}`
        : pricingPath
    );
  };

  const symbol = getCurrency(data.currency);
  const withAnalytics = hasAnalytics(data.analytics);
  const configSize = data.analytics?.configurationSpaceSize ?? 0;
  const minPrice = data.analytics?.minSubscriptionPrice ?? 0;
  const maxPrice = data.analytics?.maxSubscriptionPrice ?? 0;

  return (
    <motion.div
      whileHover={{ y: -2 }}
      transition={{ duration: 0.15 }}
      onClick={handleNavigate}
      className="group cursor-pointer rounded-xl border border-tp-hairline bg-tp-canvas p-4 transition-colors hover:border-tp-hairline-strong hover:shadow-elevation-2"
    >
      {/* Header */}
      <div className="mb-3 flex items-start justify-between">
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex items-center gap-2">
            <OrgAvatar
              name={data.organization.displayName || data.organization.name}
              avatar={data.organization.avatar}
              size={20}
              square
            />
            <span className="truncate text-[11px] text-tp-steel">
              {data.organization.displayName || data.organization.name}
            </span>
            {data.collection?.name && (
              <>
                <span className="text-tp-hairline">/</span>
                <span className="truncate text-[11px] text-tp-steel">{data.collection.name}</span>
              </>
            )}
          </div>
          <h3 className="truncate text-sm font-medium text-tp-ink group-hover:text-tp-primary">
            {data.name}
          </h3>
        </div>

        <div className="ml-2 flex shrink-0 items-start gap-0.5">
          <FavoriteButton pricingId={data.pricingId} pricingName={data.name} revealOnHover />
          {showMenu && menuItems.length > 0 && (
            <CardMenu name={data.name} menuItems={menuItems}/>
          )}
        </div>
      </div>

      {/* Stats */}
      <div className="flex items-center gap-3 text-[11px] text-tp-steel">
        {withAnalytics ? (
          <>
            <span className="inline-flex items-center gap-1 rounded bg-tp-surface px-1.5 py-0.5">
              <svg
                className="h-3 w-3"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={1.5}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M3.375 19.5h17.25m-17.25 0a1.125 1.125 0 01-1.125-1.125M3.375 19.5h1.5C5.496 19.5 6 18.996 6 18.375m-3.75 0V5.625m0 12.75v-1.5c0-.621.504-1.125 1.125-1.125m18.375 2.625V5.625m0 12.75c0 .621-.504 1.125-1.125 1.125m1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125m0 3.75h-1.5A1.125 1.125 0 0118 18.375M20.625 4.5H3.375m17.25 0c.621 0 1.125.504 1.125 1.125M20.625 4.5h-1.5C18.504 4.5 18 5.004 18 5.625m3.75 0v1.5c0 .621-.504 1.125-1.125 1.125M3.375 4.5c-.621 0-1.125.504-1.125 1.125M3.375 4.5h1.5C5.496 4.5 6 5.004 6 5.625m-3.75 0v1.5c0 .621.504 1.125 1.125 1.125m0 0h1.5m-1.5 0c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125m1.5-3.75C5.496 8.25 6 7.746 6 7.125v-1.5M4.875 8.25C5.496 8.25 6 8.754 6 9.375v1.5m0-5.25v5.25m0-5.25C6 5.004 6.504 4.5 7.125 4.5h9.75c.621 0 1.125.504 1.125 1.125m1.125 2.625h1.5m-1.5 0A1.125 1.125 0 0118 7.125v-1.5m1.125 2.625c-.621 0-1.125.504-1.125 1.125v1.5m2.625-2.625c.621 0 1.125.504 1.125 1.125v1.5c0 .621-.504 1.125-1.125 1.125M18 5.625v5.25M7.125 12h9.75m-9.75 0A1.125 1.125 0 016 10.875M7.125 12C6.504 12 6 12.504 6 13.125m0-2.25C6 11.496 5.496 12 4.875 12M18 10.875c0 .621-.504 1.125-1.125 1.125M18 10.875c0 .621.504 1.125 1.125 1.125m-2.25 0c.621 0 1.125.504 1.125 1.125m-12 5.25v-5.25m0 5.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125m-12 0v-1.5c0-.621-.504-1.125-1.125-1.125M18 18.375v-5.25m0 5.25v-1.5c0-.621.504-1.125 1.125-1.125M18 13.125v1.5c0 .621.504 1.125 1.125 1.125M18 13.125c0-.621.504-1.125 1.125-1.125M6 13.125v1.5c0 .621-.504 1.125-1.125 1.125M6 13.125C6 12.504 5.496 12 4.875 12m-1.5 0h1.5m-1.5 0c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125m1.5-3.75C5.496 12 6 12.504 6 13.125"
                />
              </svg>
              {configSize.toLocaleString()} configs
            </span>
            <span className="inline-flex items-center gap-1 rounded bg-tp-surface px-1.5 py-0.5">
              {symbol}
              {minPrice.toFixed(0)}–{symbol}
              {maxPrice.toFixed(0)}
            </span>
          </>
        ) : (
          <span className="rounded bg-tp-surface px-1.5 py-0.5 text-tp-muted">No analytics</span>
        )}
        <span className="text-tp-muted">{data.version}</span>
      </div>
    </motion.div>
  );
}
