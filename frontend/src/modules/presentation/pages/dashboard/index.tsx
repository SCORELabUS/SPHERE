import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { useAuth } from '../../../auth/hooks/useAuth';
import { useOrganization } from '../../../organization/hooks/useOrganization';
import { usePricingsApi } from '../../../pricing/api/pricingsApi';
import { usePricingCollectionsApi } from '../../../profile/api/pricingCollectionsApi';
import { useRouter } from '../../../core/hooks/useRouter';
import { useRecentItems } from '../../../core/hooks/useRecentItems';
import { pickRecentCollections, pickRecentPricings } from '../../../core/utils/recentItems';
import PricingCard from '../../../pricing/components/pricing-card';
import CollectionCard from '../../../pricing/components/collection-card';
import OrganizationCard from '../../../organization/components/organization-card';
import { staggerContainer, fadeInUp, transitionDefault } from '../../../core/utils/motion-variants';
import DashboardSkeleton from '../../../core/components/skeletons/dashboard-skeleton';
import { useFavoritesApi, type FavoritePricing } from '../../../pricing/api/favoritesApi';
import FavoritesEmptyState from '../../../pricing/components/favorites-empty-state';

interface PricingEntry {
  pricingId?: string;
  name: string;
  slug: string;
  version: string;
  createdAt: string;
  currency: string;
  organization: { id: string; name: string; displayName: string; avatar: string };
  collection: { id: string; name: string; slug: string } | null;
  analytics: {
    configurationSpaceSize: number;
    minSubscriptionPrice: number;
    maxSubscriptionPrice: number;
  };
}

interface CollectionEntry {
  id: string;
  name: string;
  slug: string;
  organization: { id: string; name: string; displayName: string; avatar: string };
  numberOfPricings: number;
}

const RECENT_LIMIT = 3;
const FAVORITES_LIMIT = 6;

export default function DashboardPage() {
  const { authUser } = useAuth();
  const { organizations } = useOrganization();
  const { getPermissionBasedUserPricings } = usePricingsApi();
  const { getPermissionBasedUserCollections } = usePricingCollectionsApi();
  const { getFavorites } = useFavoritesApi();
  const router = useRouter();
  const { recentPricings, recentCollections, recentOrganizations } = useRecentItems();

  // The visited pricings the user may still list, asked for by their pricingId.
  const [visitedPricings, setVisitedPricings] = useState<PricingEntry[]>([]);
  const [totalAccessiblePricings, setTotalAccessiblePricings] = useState<number>(0);
  // The visited collections the user may still list, asked for by their id.
  const [visitedCollections, setVisitedCollections] = useState<CollectionEntry[]>([]);
  const [totalAccessibleCollections, setTotalAccessibleCollections] = useState<number>(0);
  const [favorites, setFavorites] = useState<FavoritePricing[]>([]);
  const [totalFavorites, setTotalFavorites] = useState(0);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!authUser.isAuthenticated) return;

    // Not looked up in the first page of the user's pricings or collections: one
    // past it (most of a large organization's) would never show as recent.
    const visitedIds = recentPricings.map(item => item.id);
    const visitedCollectionIds = recentCollections.map(item => item.id);
    Promise.all([
      getPermissionBasedUserPricings().catch(() => ({ pricings: [] })),
      visitedIds.length > 0
        ? getPermissionBasedUserPricings({ pricingIds: visitedIds.join(','), limit: visitedIds.length }).catch(() => ({ pricings: [] }))
        : Promise.resolve({ pricings: [] }),
      getPermissionBasedUserCollections().catch(() => ({ collections: [] })),
      visitedCollectionIds.length > 0
        ? getPermissionBasedUserCollections({
            collectionIds: visitedCollectionIds.join(','),
            limit: visitedCollectionIds.length,
          }).catch(() => ({ collections: [] }))
        : Promise.resolve({ collections: [] }),
      getFavorites({ limit: FAVORITES_LIMIT }).catch(() => ({ pricings: [] as FavoritePricing[], total: 0 })),
    ]).then(([pricingsData, visitedData, collectionsData, visitedCollectionsData, favoritesData]) => {
      setFavorites(favoritesData.pricings);
      setTotalFavorites(favoritesData.total);
      setVisitedPricings(visitedData.pricings ?? []);
      setTotalAccessiblePricings(pricingsData.total ?? 0);
      setVisitedCollections(visitedCollectionsData.collections ?? []);
      setTotalAccessibleCollections(collectionsData.total ?? 0);
      setIsLoading(false);
    });
  }, [authUser.isAuthenticated]); // eslint-disable-line react-hooks/exhaustive-deps

  const recentPricingsData = useMemo(
    () => pickRecentPricings(recentPricings, visitedPricings, RECENT_LIMIT),
    [recentPricings, visitedPricings]
  );

  const recentCollectionsData = useMemo(
    () => pickRecentCollections(recentCollections, visitedCollections, RECENT_LIMIT),
    [recentCollections, visitedCollections]
  );

  const recentOrganizationsData = useMemo(() => {
    const orgMap = new Map<string, { id: string; name: string; displayName: string; avatar: string | null; avatarBgColor?: string; avatarFgColor?: string; isPersonal: boolean }>();
    const flatten = (orgs: typeof organizations) => {
      for (const org of orgs) {
        orgMap.set(org.id, org);
        if (org.subOrganizations) flatten(org.subOrganizations);
      }
    };
    flatten(organizations);
    return recentOrganizations
      .filter(item => orgMap.has(item.id))
      .slice(0, RECENT_LIMIT)
      .map(item => {
        const org = orgMap.get(item.id)!;
        return { ...org, visitedAt: item.visitedAt };
      });
  }, [recentOrganizations, organizations]);

  if (isLoading) {
    return <DashboardSkeleton />;
  }

  const firstName = authUser.user?.firstName ?? 'there';

  const stats: { label: string; value: number; icon: React.ReactNode; color: string }[] = [
    {
      label: 'Organizations',
      value: organizations.length,
      icon: (
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 21h16.5M4.5 3h15M5.25 3v18m13.5-18v18M9 6.75h1.5m-1.5 3h1.5m-1.5 3h1.5m3-6H15m-1.5 3H15m-1.5 3H15M9 21v-3.375c0-.621.504-1.125 1.125-1.125h3.75c.621 0 1.125.504 1.125 1.125V21" />
        </svg>
      ),
      color: 'bg-tp-primary/10 text-tp-primary',
    },
    {
      label: 'Pricings',
      value: totalAccessiblePricings,
      icon: (
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
        </svg>
      ),
      color: 'bg-blue-50 text-blue-600',
    },
    {
      label: 'Collections',
      value: totalAccessibleCollections,
      icon: (
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12.75V12A2.25 2.25 0 014.5 9.75h15A2.25 2.25 0 0121.75 12v.75m-8.69-6.44l-2.12-2.12a1.5 1.5 0 00-1.061-.44H4.5A2.25 2.25 0 002.25 6v12a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9a2.25 2.25 0 00-2.25-2.25h-5.379a1.5 1.5 0 01-1.06-.44z" />
        </svg>
      ),
      color: 'bg-purple-50 text-purple-600',
    },
  ];

  const quickActions = [
    {
      label: 'Browse Pricings',
      description: 'Explore all public pricings in the SPHERE',
      to: '/pricings',
      icon: (
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
        </svg>
      ),
    },
    {
      label: 'Browse Collections',
      description: 'Explore all public collections in the SPHERE',
      to: '/collections',
      icon: (
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
        </svg>
      ),
    },
    {
      label: 'Pricing Editor',
      description: 'Create and edit pricings with live preview',
      to: '/editor',
      icon: (
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M17.25 6.75L22.5 12l-5.25 5.25m-10.5 0L1.5 12l5.25-5.25m7.5-3l-4.5 16.5" />
        </svg>
      ),
    },
    {
      label: 'HARVEY Assistant',
      description: 'Ask AI about pricing strategies and analysis',
      to: '/harvey',
      icon: (
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.455 2.456L21.75 6l-1.036.259a3.375 3.375 0 00-2.455 2.456z" />
        </svg>
      ),
    },
  ];

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 md:px-8">
      {/* Welcome */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={transitionDefault}
        className="mb-8"
      >
        <h1 className="font-display text-3xl font-normal text-tp-ink">
          Welcome back, {firstName}
        </h1>
        <p className="mt-1 text-sm text-tp-steel">
          Here's an overview of your SPHERE workspace.
        </p>
      </motion.div>

      {/* Stats */}
      <motion.div
        variants={staggerContainer}
        initial="hidden"
        animate="visible"
        className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-3"
      >
        {stats.map(stat => (
          <motion.div
            key={stat.label}
            variants={fadeInUp}
            transition={transitionDefault}
            className="flex items-center gap-4 rounded-xl border border-tp-hairline bg-tp-canvas p-4"
          >
            <div className={`flex h-10 w-10 items-center justify-center rounded-lg ${stat.color}`}>
              {stat.icon}
            </div>
            <div>
              <p className="text-2xl font-semibold text-tp-ink">{stat.value}</p>
              <p className="text-xs text-tp-steel">{stat.label}</p>
            </div>
          </motion.div>
        ))}
      </motion.div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_340px]">
        {/* Left column */}
        <div className="space-y-6">
          {/* Favorite Pricings */}
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...transitionDefault, delay: 0.05 }}
            aria-labelledby="dashboard-favorites"
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 id="dashboard-favorites" className="flex items-center gap-1.5 text-sm font-medium text-tp-ink">
                <svg className="h-4 w-4 text-tp-primary" fill="currentColor" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5} aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M11.48 3.499a.562.562 0 011.04 0l2.125 5.111a.563.563 0 00.475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 00-.182.557l1.285 5.385a.562.562 0 01-.84.61l-4.725-2.885a.563.563 0 00-.586 0L6.982 20.54a.562.562 0 01-.84-.61l1.285-5.386a.562.562 0 00-.182-.557l-4.204-3.602a.563.563 0 01.321-.988l5.518-.442a.563.563 0 00.475-.345L11.48 3.5z" />
                </svg>
                Favorite Pricings
                {totalFavorites > FAVORITES_LIMIT && <span className="text-xs font-normal text-tp-steel">({totalFavorites})</span>}
              </h2>
              <button
                type="button"
                onClick={() => router.push('/me/favorites')}
                className="cursor-pointer text-xs text-tp-primary hover:underline"
              >
                View all
              </button>
            </div>

            {favorites.length === 0 ? (
              <FavoritesEmptyState compact />
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {favorites.map(pricing => (
                  <PricingCard key={pricing.pricingId} data={pricing} />
                ))}
              </div>
            )}
          </motion.section>

          {/* Organizations */}
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...transitionDefault, delay: 0.1 }}
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-medium text-tp-ink">Recent Organizations</h2>
              <button
                type="button"
                onClick={() => router.push('/me/orgs')}
                className="cursor-pointer text-xs text-tp-primary hover:underline"
              >
                View all
              </button>
            </div>

            {recentOrganizationsData.length === 0 ? (
              <div className="rounded-xl border border-tp-hairline bg-tp-canvas p-6 text-center">
                <p className="text-sm text-tp-steel">No recent organizations yet</p>
                <button
                  type="button"
                  onClick={() => router.push('/me/orgs')}
                  className="mt-2 cursor-pointer text-sm font-medium text-tp-primary hover:underline"
                >
                  Browse organizations
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {recentOrganizationsData.map(org => (
                  <OrganizationCard key={org.id} org={org} />
                ))}
              </div>
            )}
          </motion.section>

          {/* Recent Pricings */}
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...transitionDefault, delay: 0.2 }}
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-medium text-tp-ink">Recent Pricings</h2>
              <button
                type="button"
                onClick={() => router.push('/me/pricings')}
                className="cursor-pointer text-xs text-tp-primary hover:underline"
              >
                View all
              </button>
            </div>

            {recentPricingsData.length === 0 ? (
              <div className="rounded-xl border border-tp-hairline bg-tp-canvas p-6 text-center">
                <p className="text-sm text-tp-steel">No recent activity yet</p>
                <button
                  type="button"
                  onClick={() => router.push('/me/pricings')}
                  className="mt-2 cursor-pointer text-sm font-medium text-tp-primary hover:underline"
                >
                  Browse pricings
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {recentPricingsData.map(pricing => (
                  <PricingCard key={pricing.pricingId} data={pricing} />
                ))}
              </div>
            )}
          </motion.section>

          {/* Recent Collections */}
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...transitionDefault, delay: 0.3 }}
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-medium text-tp-ink">Recent Collections</h2>
              <button
                type="button"
                onClick={() => router.push('/me/collections')}
                className="cursor-pointer text-xs text-tp-primary hover:underline"
              >
                View all
              </button>
            </div>

            {recentCollectionsData.length === 0 ? (
              <div className="rounded-xl border border-tp-hairline bg-tp-canvas p-6 text-center">
                <p className="text-sm text-tp-steel">No recent activity yet</p>
                <button
                  type="button"
                  onClick={() => router.push('/me/collections')}
                  className="mt-2 cursor-pointer text-sm font-medium text-tp-primary hover:underline"
                >
                  Browse collections
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {recentCollectionsData.map(collection => (
                  <CollectionCard key={collection.id} collection={collection} />
                ))}
              </div>
            )}
          </motion.section>
        </div>

        {/* Right column — Quick Actions */}
        <motion.aside
          initial={{ opacity: 0, x: 12 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ ...transitionDefault, delay: 0.2 }}
          className="space-y-3"
        >
          <h2 className="text-sm font-medium text-tp-ink">Quick Actions</h2>

          {quickActions.map(action => (
            <button
              key={action.to}
              type="button"
              onClick={() => router.push(action.to)}
              className="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-tp-hairline bg-tp-canvas p-4 text-left transition-all hover:border-tp-primary/30 hover:shadow-elevation-1"
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-tp-surface text-tp-steel">
                {action.icon}
              </div>
              <div>
                <p className="text-sm font-medium text-tp-ink">{action.label}</p>
                <p className="text-[11px] text-tp-steel">{action.description}</p>
              </div>
            </button>
          ))}
        </motion.aside>
      </div>
    </div>
  );
}
