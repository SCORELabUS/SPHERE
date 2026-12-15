import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CollectionsTab from './CollectionsTab';
import type { OrgCollection } from '../../../api/organizationsApi';

const mocks = vi.hoisted(() => ({ enabled: true, fetch: vi.fn() }));
vi.mock('../../../../beta/hooks/useBetaFeatures', () => ({ useBetaFeature: () => mocks.enabled }));
vi.mock('../../../../auth/hooks/useAuth', () => ({
  useAuth: () => ({ authUser: {}, fetchWithInterceptor: mocks.fetch }),
}));
vi.mock('../../../api/organizationsApi', () => ({ useOrganizationsApi: () => ({}) }));
vi.mock('../../../../core/hooks/useRouter', () => ({ useRouter: () => ({}) }));

describe('Organization collection card totals', () => {
  let view: ReactTestRenderer;
  const collections = ['a', 'b', 'c'].map(id => ({
    id,
    name: id,
    slug: id,
    organization: { id: 'org', name: 'Org' },
    numberOfPricings: 2,
  })) as OrgCollection[];
  async function render(previewUserId?: string, visitor = false) {
    await act(async () => {
      view = create(
        <CollectionsTab
          collections={collections}
          collectionsTotal={3}
          orgId="org"
          collectionPage={1}
          collectionSearch=""
          myRole={null}
          readOnly
          isPublicView={visitor}
          previewUserId={previewUserId}
          onSearchChange={vi.fn()}
          onPageChange={vi.fn()}
        />
      );
    });
    return view.root
      .findAllByType('span')
      .map(span => span.children.filter(c => typeof c === 'string').join(''));
  }
  beforeEach(() => {
    mocks.enabled = true;
    mocks.fetch
      .mockReset()
      .mockResolvedValue({
        ok: true,
        json: async () => [
          { collectionId: 'a' },
          { collectionId: 'a' },
          { collectionId: 'c' },
          { collectionId: null },
        ],
      });
  });
  afterEach(() => act(() => view.unmount()));

  it('counts visible agreements once across all cards, including empty collections', async () => {
    expect(await render()).toEqual([
      '2 pricings',
      '2 consumption terms',
      '2 pricings',
      '0 consumption terms',
      '2 pricings',
      '1 consumption term',
    ]);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
  it.each(['any', 'member-id', 'visitor'])(
    'uses the %s audience for the counters',
    async audience => {
      await render(audience === 'visitor' ? undefined : audience, audience === 'visitor');
      expect(mocks.fetch.mock.calls[0][0]).toBe(
        '/api/v1/consumption-terms?organizationId=org&as=' + audience
      );
    }
  );
  it('does not issue a beta request or show a count without opt-in', async () => {
    mocks.enabled = false;
    expect(await render()).toEqual(['2 pricings', '2 pricings', '2 pricings']);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it('distinguishes unavailable counts from empty collections', async () => {
    mocks.fetch.mockRejectedValue(new Error('offline'));
    expect(await render()).toContain('— consumption terms');
  });
});
