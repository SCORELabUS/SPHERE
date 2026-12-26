import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DashboardPage from '.';
import PricingCard from '../../../pricing/components/pricing-card';
import CollectionCard from '../../../pricing/components/collection-card';
import type { RecentItem } from '../../../core/utils/recentItems';

const ORG = '63f74bf8eeed64058364b601';
const OTHER_ORG = '6abbe7310ca793fc1d61d5e0';
const idOf = (n: number) => `6abbe6cd48e777a09bba${(0x4f00 + n).toString(16)}`;

const entry = (n: number, name: string, organizationId = ORG) => ({
  pricingId: idOf(n),
  name,
  slug: name.toLowerCase(),
  version: '2024',
  createdAt: '2024-07-01',
  currency: 'USD',
  organization: { id: organizationId, name: 'demo-org', displayName: 'Demo Organization', avatar: '' },
  collection: { id: 'c1', name: 'IEEE TSC 2025', slug: 'ieee-tsc-2025' },
  analytics: { configurationSpaceSize: 3, minSubscriptionPrice: 0, maxSubscriptionPrice: 10 },
});

// The user's pricings, in the order the listing gives them (by name): a large
// organization's, so the first page (10) leaves the last ones out.
const names = ['Box', 'Buffer', 'Canva', 'Clickup', 'Clockify', 'Crowdcast', 'Databox', 'Deskera', 'Dropbox', 'Evernote', 'Wrike', 'Zapier'];
const userPricings = names.map((name, n) => entry(n, name));
// Same slug in another organization the user belongs to.
const otherBuffer = entry(20, 'Buffer', OTHER_ORG);
userPricings.push(otherBuffer);

// The user's collections, also by name: the one visited is past the first page.
const collectionIdOf = (n: number) => `6787d0facaeb2b25748b${(0xc100 + n).toString(16)}`;
const collectionEntry = (n: number, name: string, organizationId = ORG) => ({
  id: collectionIdOf(n),
  name,
  slug: name.toLowerCase().replace(/\s+/g, '-'),
  organization: { id: organizationId, name: 'demo-org', displayName: 'Demo Organization', avatar: '' },
  numberOfPricings: 1,
});
const collectionNames = ['Alpha', 'Beta', 'Delta', 'Epsilon', 'Eta', 'Gamma', 'Iota', 'Kappa', 'Lambda', 'Mu', 'Pruebas', 'Zeta'];
const userCollections = collectionNames.map((name, n) => collectionEntry(n, name));
const otherPruebas = collectionEntry(20, 'Pruebas', OTHER_ORG);
userCollections.push(otherPruebas);

const mocks = vi.hoisted(() => ({
  getPermissionBasedUserPricings: vi.fn(),
  getPermissionBasedUserCollections: vi.fn(),
  recentPricings: [] as RecentItem[],
  recentCollections: [] as RecentItem[],
}));

vi.mock('../../../auth/hooks/useAuth', () => ({
  useAuth: () => ({ authUser: { isAuthenticated: true, token: 'token', user: { username: 'alice', firstName: 'Alice' } } }),
}));
vi.mock('../../../organization/hooks/useOrganization', () => ({ useOrganization: () => ({ organizations: [] }) }));
vi.mock('../../../pricing/api/pricingsApi', () => ({
  usePricingsApi: () => ({ getPermissionBasedUserPricings: mocks.getPermissionBasedUserPricings }),
}));
vi.mock('../../../profile/api/pricingCollectionsApi', () => ({
  usePricingCollectionsApi: () => ({ getPermissionBasedUserCollections: mocks.getPermissionBasedUserCollections }),
}));
vi.mock('../../../pricing/api/favoritesApi', () => ({
  useFavoritesApi: () => ({ getFavorites: async () => ({ pricings: [], total: 0 }) }),
}));
vi.mock('../../../core/hooks/useRecentItems', () => ({
  useRecentItems: () => ({
    recentPricings: mocks.recentPricings,
    recentCollections: mocks.recentCollections,
    recentOrganizations: [],
  }),
}));
vi.mock('../../../core/hooks/useRouter', () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock('../../../pricing/components/pricing-card', () => ({ default: () => null }));
vi.mock('../../../pricing/components/collection-card', () => ({ default: () => null }));
vi.mock('../../../organization/components/organization-card', () => ({ default: () => null }));
vi.mock('../../../pricing/components/favorites-empty-state', () => ({ default: () => null }));
vi.mock('../../../core/components/skeletons/dashboard-skeleton', () => ({ default: () => null }));
// Plain elements instead of animations.
vi.mock('framer-motion', async () => {
  const React = await import('react');
  const cache = new Map<string, unknown>();
  const motion = new Proxy({}, {
    get: (_, tag: string) => {
      if (!cache.has(tag)) {
        cache.set(tag, ({ initial, animate, exit, transition, whileTap, whileHover, variants, layoutId, ...rest }: Record<string, unknown>) => {
          void initial; void animate; void exit; void transition; void whileTap; void whileHover; void variants; void layoutId;
          return React.createElement(tag, rest);
        });
      }
      return cache.get(tag);
    },
  });
  return { motion, AnimatePresence: ({ children }: { children: React.ReactNode }) => children };
});

/** As the API answers: a page of the user's pricings, or exactly the ones named by `pricingIds`. */
async function listUserPricings(filters: Record<string, string | number> = {}) {
  const named = typeof filters.pricingIds === 'string' ? filters.pricingIds.split(',') : null;
  const matching = named ? userPricings.filter(p => named.includes(p.pricingId)) : userPricings;
  const limit = Number(filters.limit ?? 10);
  return { pricings: matching.slice(0, limit), total: matching.length };
}

/** As the API answers: a page of the user's collections, or exactly the ones named by `collectionIds`. */
async function listUserCollections(filters: Record<string, string | number> = {}) {
  const named = typeof filters.collectionIds === 'string' ? filters.collectionIds.split(',') : null;
  const matching = named ? userCollections.filter(c => named.includes(c.id)) : userCollections;
  const limit = Number(filters.limit ?? 10);
  return { collections: matching.slice(0, limit), total: matching.length };
}

const visited = (...ids: string[]): RecentItem[] =>
  ids.map((id, i) => ({ id, name: id, orgId: ORG, orgName: ORG, visitedAt: `2026-12-1${8 - i}T10:00:00.000Z` }));

describe('Recent Pricings on the dashboard', () => {
  let view: ReactTestRenderer;

  async function render() {
    await act(async () => {
      view = create(createElement(DashboardPage));
    });
  }
  const recentCards = () => view.root.findAllByType(PricingCard).map(card => card.props.data);

  beforeEach(() => {
    mocks.getPermissionBasedUserPricings.mockReset();
    mocks.getPermissionBasedUserPricings.mockImplementation(listUserPricings);
    mocks.getPermissionBasedUserCollections.mockReset();
    mocks.getPermissionBasedUserCollections.mockImplementation(listUserCollections);
    mocks.recentCollections = [];
  });
  afterEach(() => {
    act(() => view?.unmount());
  });

  it('shows a pricing opened from a large organization, past the first page of the user\'s pricings', async () => {
    const zapier = idOf(11);
    mocks.recentPricings = visited(zapier);
    await render();

    expect(recentCards().map(p => p.name)).toEqual(['Zapier']);
    expect(recentCards()[0]).toMatchObject({ pricingId: zapier, visitedAt: '2026-12-18T10:00:00.000Z' });
    expect(mocks.getPermissionBasedUserPricings).toHaveBeenCalledWith({ pricingIds: zapier, limit: 1 });
  });

  it('keeps the order of the visits, three at most, and skips what the user may no longer list', async () => {
    const gone = '6abbe6cd48e777a09bba9999';
    mocks.recentPricings = visited(idOf(10), gone, otherBuffer.pricingId, idOf(1), idOf(11));
    await render();

    expect(recentCards().map(p => [p.name, p.organization.id])).toEqual([
      ['Wrike', ORG],
      ['Buffer', OTHER_ORG],
      ['Buffer', ORG],
    ]);
    // The stats still count every pricing the user has.
    expect(mocks.getPermissionBasedUserPricings).toHaveBeenCalledWith();
  });

  it('asks for no pricings when nothing was visited', async () => {
    mocks.recentPricings = [];
    await render();

    expect(recentCards()).toEqual([]);
    expect(mocks.getPermissionBasedUserPricings).toHaveBeenCalledTimes(1);
    expect(mocks.getPermissionBasedUserPricings).toHaveBeenCalledWith();
  });
});
describe('Recent Collections on the dashboard', () => {
  let view: ReactTestRenderer;

  async function render() {
    await act(async () => {
      view = create(createElement(DashboardPage));
    });
  }
  const recentCards = () => view.root.findAllByType(CollectionCard).map(card => card.props.collection);

  beforeEach(() => {
    mocks.getPermissionBasedUserPricings.mockReset();
    mocks.getPermissionBasedUserPricings.mockImplementation(listUserPricings);
    mocks.getPermissionBasedUserCollections.mockReset();
    mocks.getPermissionBasedUserCollections.mockImplementation(listUserCollections);
    mocks.recentPricings = [];
  });
  afterEach(() => {
    act(() => view?.unmount());
  });

  it('shows a collection past the first page of the user\'s collections', async () => {
    const pruebas = collectionIdOf(10);
    mocks.recentCollections = visited(pruebas);
    await render();

    expect(recentCards().map(c => c.name)).toEqual(['Pruebas']);
    expect(recentCards()[0]).toMatchObject({ id: pruebas, visitedAt: '2026-12-18T10:00:00.000Z' });
    expect(mocks.getPermissionBasedUserCollections).toHaveBeenCalledWith({ collectionIds: pruebas, limit: 1 });
  });

  it('keeps the order of the visits, three at most, and skips what the user may no longer list', async () => {
    const gone = '6787d0facaeb2b25748b9999';
    mocks.recentCollections = visited(collectionIdOf(11), gone, otherPruebas.id, collectionIdOf(10), collectionIdOf(0));
    await render();

    expect(recentCards().map(c => [c.name, c.organization.id])).toEqual([
      ['Zeta', ORG],
      ['Pruebas', OTHER_ORG],
      ['Pruebas', ORG],
    ]);
    // The stats still count every collection the user has.
    expect(mocks.getPermissionBasedUserCollections).toHaveBeenCalledWith();
  });

  it('asks for no collections when nothing was visited', async () => {
    mocks.recentCollections = [];
    await render();

    expect(recentCards()).toEqual([]);
    expect(mocks.getPermissionBasedUserCollections).toHaveBeenCalledTimes(1);
    expect(mocks.getPermissionBasedUserCollections).toHaveBeenCalledWith();
  });
});
