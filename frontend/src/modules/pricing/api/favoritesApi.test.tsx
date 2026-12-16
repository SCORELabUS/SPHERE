import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useFavoritesApi } from './favoritesApi';

vi.mock('../../auth/hooks/useAuth', () => ({ useAuth: () => ({
  authUser: { token: 'fan-token', user: { username: 'fan' } },
  fetchWithInterceptor: (url: string, init: RequestInit) => fetch(url, init),
}) }));

describe('favorites client', () => {
  let view: ReactTestRenderer;
  let api: ReturnType<typeof useFavoritesApi>;
  function Probe() { api = useFavoritesApi(); return null; }
  afterEach(() => {
    act(() => view?.unmount());
    vi.unstubAllGlobals();
  });

  it('lists favorites with the session, sending only the search and the page', async () => {
    const request = vi.fn(async () => Response.json({ pricings: [], total: 0 }));
    vi.stubGlobal('fetch', request);
    act(() => { view = create(<Probe />); });

    await api.getFavorites({ name: 'zo om', limit: 12, offset: 24, 'min-minPrice': 3, selectedOwners: 'x' });
    await api.getFavorites({ name: ' ' });
    const [first, second] = request.mock.calls as unknown as Array<[string, RequestInit]>;
    expect(first[0]).toBe('/api/v1/pricing-favorites?name=zo+om&limit=12&offset=24');
    expect((first[1].headers as Record<string, string>).Authorization).toBe('Bearer fan-token');
    expect(second[0]).toBe('/api/v1/pricing-favorites');
  });

  it('reads the ids, and adds and removes one', async () => {
    const request = vi.fn(async (url: string, init: RequestInit) =>
      url.endsWith('/ids') ? Response.json({ pricingIds: ['a', 'b'] }) : Response.json({ favorite: init.method === 'PUT' }));
    vi.stubGlobal('fetch', request);
    act(() => { view = create(<Probe />); });

    expect(await api.getFavoriteIds()).toEqual(['a', 'b']);
    expect(await api.setFavorite('a/b', true)).toBe(true);
    expect(await api.setFavorite('a', false)).toBe(false);
    const calls = (request.mock.calls as unknown as Array<[string, RequestInit]>).map(([url, init]) => [url, init.method]);
    expect(calls).toEqual([
      ['/api/v1/pricing-favorites/ids', 'GET'],
      ['/api/v1/pricing-favorites/a%2Fb', 'PUT'],
      ['/api/v1/pricing-favorites/a', 'DELETE'],
    ]);
  });

  it('rejects with the error and status the API gave', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'NOT FOUND: Pricing not found' }, { status: 404 })));
    act(() => { view = create(<Probe />); });
    await expect(api.setFavorite('gone', true)).rejects.toMatchObject({ status: 404, message: 'NOT FOUND: Pricing not found' });
  });
});
