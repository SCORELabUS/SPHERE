import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CollectionCardPage from '.';

// Stable functions, as the real hooks give: the page's effects depend on them.
const mocks = vi.hoisted(() => ({
  getCollectionByOrganizationAndSlug: vi.fn(),
  getCollectionPermissions: () => Promise.resolve({ GET: true, PUT: false, DELETE: false, CREATE: false }),
  downloadCollection: () => Promise.resolve(),
  getPricings: () => Promise.resolve({ pricings: [], total: 0 }),
  removePricingFromCollection: () => Promise.resolve(),
  getOrgPricings: () => Promise.resolve({ pricings: [], total: 0 }),
  terms: { data: [], error: null, loading: false },
  addRecentCollection: vi.fn(),
  authUser: { isAuthenticated: true, token: 'token', user: { id: 'u1', username: 'alice' } } as {
    isAuthenticated: boolean;
    token: string | null;
    user: { id: string; username: string } | null;
  },
}));

vi.mock('../../../profile/api/pricingCollectionsApi', () => ({
  usePricingCollectionsApi: () => ({
    getCollectionByOrganizationAndSlug: mocks.getCollectionByOrganizationAndSlug,
    getCollectionPermissions: mocks.getCollectionPermissions,
    downloadCollection: mocks.downloadCollection,
  }),
}));
vi.mock('../../api/pricingsApi', () => ({
  usePricingsApi: () => ({ getPricings: mocks.getPricings, removePricingFromCollection: mocks.removePricingFromCollection }),
}));
vi.mock('../../../organization/api/organizationsApi', () => ({
  useOrganizationsApi: () => ({ getOrgPricings: mocks.getOrgPricings }),
  getPublicOrganization: () => Promise.resolve({ name: 'acme', displayName: 'Acme' }),
}));
vi.mock('../../../auth/hooks/useAuth', () => ({ useAuth: () => ({ authUser: mocks.authUser }) }));
vi.mock('../../../core/hooks/useRecentItems', () => ({
  useRecentItems: () => ({ addRecentCollection: mocks.addRecentCollection }),
}));
vi.mock('../../../core/hooks/useRouter', () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock('../../../beta/hooks/useBetaFeatures', () => ({ useBetaFeature: () => false }));
vi.mock('../../../artifacts/TermList', () => ({
  TermListView: () => null,
  useTermList: () => mocks.terms,
}));
vi.mock('react-helmet-async', () => ({ Helmet: () => null }));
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
// The page's sections are not what these tests look at.
vi.mock('recharts', () => {
  const Empty = () => null;
  return { CartesianGrid: Empty, Line: Empty, LineChart: Empty, ResponsiveContainer: Empty, Tooltip: Empty, XAxis: Empty, YAxis: Empty };
});
vi.mock('react-loading-skeleton', () => ({ default: () => null }));
vi.mock('../../../artifacts/AddExistingPricings', () => ({ default: () => null }));
vi.mock('../../../core/components/permanent-link', () => ({ default: () => null }));
vi.mock('../../../core/components/date-picker', () => ({ default: () => null }));
vi.mock('../../../core/components/skeletons/collection-card-skeleton', () => ({ default: () => null }));
vi.mock('../../components/pricing-card', () => ({ default: () => null }));
vi.mock('../../components/pagination', () => ({ default: () => null }));
vi.mock('../../components/collection-settings', () => ({ default: () => null }));
vi.mock('../../components/private-access-fallback', () => ({ default: () => null }));

const ORG = '63f74bf8eeed64058364b601';
const COLLECTION_ID = '6787d0facaeb2b25748bc12a';

const collection = {
  id: COLLECTION_ID,
  name: 'IEEE TSC 2025',
  slug: 'ieee-tsc-2025',
  description: '',
  organization: { id: ORG, name: 'demo-org', displayName: 'Demo Organization', avatar: '' },
  private: false,
  data: { pricings: [] },
  analytics: {
    evolutionOfPlans: { dates: [], values: [] },
    evolutionOfAddOns: { dates: [], values: [] },
    evolutionOfFeatures: { dates: [], values: [] },
    evolutionOfConfigurationSpaceSize: { dates: [], values: [] },
  },
  numberOfPricings: 31,
};

describe('Recent Collections: the collection page records its visit', () => {
  let view: ReactTestRenderer;

  async function render(path: string) {
    await act(async () => {
      view = create(
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/collections/:organizationId/:collectionSlug" element={<CollectionCardPage />} />
          </Routes>
        </MemoryRouter>
      );
    });
  }

  beforeEach(() => {
    mocks.getCollectionByOrganizationAndSlug.mockReset();
    mocks.addRecentCollection.mockReset();
    mocks.authUser = { isAuthenticated: true, token: 'token', user: { id: 'u1', username: 'alice' } };
  });
  afterEach(() => {
    act(() => view?.unmount());
  });

  it('records the collection by its id once it has loaded, with its name and organization', async () => {
    mocks.getCollectionByOrganizationAndSlug.mockResolvedValue(collection);
    await render(`/collections/${ORG}/ieee-tsc-2025?tab=analytics`);

    expect(mocks.getCollectionByOrganizationAndSlug).toHaveBeenCalledWith(ORG, 'ieee-tsc-2025');
    expect(mocks.addRecentCollection).toHaveBeenCalledTimes(1);
    expect(mocks.addRecentCollection).toHaveBeenCalledWith({
      id: COLLECTION_ID,
      name: 'IEEE TSC 2025',
      orgId: ORG,
      orgName: 'demo-org',
    });
  });

  it('records nothing for a visitor, nor for a collection that did not load', async () => {
    mocks.authUser = { isAuthenticated: false, token: null, user: null };
    mocks.getCollectionByOrganizationAndSlug.mockResolvedValue(collection);
    await render(`/collections/${ORG}/ieee-tsc-2025`);
    expect(mocks.addRecentCollection).not.toHaveBeenCalled();
    act(() => view.unmount());

    mocks.authUser = { isAuthenticated: true, token: 'token', user: { id: 'u1', username: 'alice' } };
    mocks.getCollectionByOrganizationAndSlug.mockRejectedValue({ error: 'Not found' });
    await render(`/collections/${ORG}/private-one`);
    expect(mocks.addRecentCollection).not.toHaveBeenCalled();
  });
});
