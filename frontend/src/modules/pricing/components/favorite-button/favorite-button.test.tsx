import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FavoritesProvider } from '../../contexts/favoritesProvider';
import PricingCard from '../pricing-card';
import FavoriteButton from '.';

const mocks = vi.hoisted(() => ({
  authUser: { isAuthenticated: true, token: 'token', user: { username: 'fan' } } as Record<string, unknown>,
  push: vi.fn(),
  alert: vi.fn(),
}));

vi.mock('../../../auth/hooks/useAuth', () => ({
  useAuth: () => ({ authUser: mocks.authUser, fetchWithInterceptor: (url: string, init: RequestInit) => fetch(url, init) }),
}));
vi.mock('../../../core/hooks/useRouter', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('../../../core/utils/custom-alert', () => ({ default: mocks.alert }));

const card = (pricingId?: string) => ({
  pricingId,
  name: 'Zoom',
  slug: 'zoom',
  organization: { id: 'org', name: 'zoom', displayName: 'Zoom', avatar: '' },
  version: '2024',
  collection: null,
  createdAt: '2024-01-01',
  currency: 'USD',
  analytics: { configurationSpaceSize: 3, minSubscriptionPrice: 0, maxSubscriptionPrice: 10 },
});

const stars = (view: ReactTestRenderer): ReactTestInstance[] =>
  view.root.findAll(node => node.type === 'button' && node.props['data-testid'] === 'favorite-button');

const click = async (star: ReactTestInstance) => {
  const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
  await act(async () => { await star.props.onClick(event); });
  return event;
};

describe('favorite star', () => {
  let view: ReactTestRenderer;
  let request: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mocks.authUser = { isAuthenticated: true, token: 'token', user: { username: 'fan' } };
    mocks.push.mockReset();
    mocks.alert.mockReset();
    request = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('/pricing-favorites/ids')) return Response.json({ pricingIds: ['starred'] });
      return Response.json({ favorite: init.method === 'PUT' });
    });
    vi.stubGlobal('fetch', request);
  });

  afterEach(() => {
    act(() => view?.unmount());
    vi.unstubAllGlobals();
  });

  const render = async (element: React.ReactElement) => {
    await act(async () => { view = create(<FavoritesProvider>{element}</FavoritesProvider>); });
  };

  it('draws nothing for a visitor, and asks nothing', async () => {
    mocks.authUser = { isAuthenticated: false, token: null, user: null };
    await render(<FavoriteButton pricingId="starred" pricingName="Zoom" />);
    expect(stars(view)).toHaveLength(0);
    expect(request).not.toHaveBeenCalled();
  });

  it('draws nothing outside a provider or without the pricing id', async () => {
    await act(async () => { view = create(<FavoriteButton pricingId="starred" pricingName="Zoom" />); });
    expect(stars(view)).toHaveLength(0);
    await act(async () => view.unmount());
    await render(<PricingCard data={card()} />);
    expect(stars(view)).toHaveLength(0);
  });

  it('reads the favorites once and shows each star in its state', async () => {
    await render(
      <>
        <FavoriteButton pricingId="starred" pricingName="Zoom" />
        <FavoriteButton pricingId="other" pricingName="Slack" />
      </>
    );
    expect(request).toHaveBeenCalledTimes(1);
    const [starred, other] = stars(view);
    expect(starred.props['aria-pressed']).toBe(true);
    expect(starred.props['aria-label']).toBe('Remove Zoom from favorites');
    expect(other.props['aria-pressed']).toBe(false);
    expect(other.props['aria-label']).toBe('Add Slack to favorites');
    expect(String(other.props.className)).toContain('cursor-pointer');
  });

  it('stars a pricing from its card without opening it, and every star of it follows', async () => {
    await render(
      <>
        <PricingCard data={card('other')} />
        <FavoriteButton pricingId="other" pricingName="Zoom" size="md" />
      </>
    );
    const [inCard] = stars(view);
    // An empty star in a card shows on hover, focus and touch screens only.
    expect(String(inCard.props.className)).toContain('group-hover:opacity-100');

    const event = await click(inCard);
    expect(event.stopPropagation).toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
    const [url, init] = request.mock.calls[1] as [string, RequestInit];
    expect(url).toMatch(/\/pricing-favorites\/other$/);
    expect(init.method).toBe('PUT');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token');
    for (const star of stars(view)) expect(star.props['aria-pressed']).toBe(true);
    expect(String(stars(view)[0].props.className)).not.toContain('opacity-0');

    await click(stars(view)[1]);
    expect((request.mock.calls[2] as [string, RequestInit])[1].method).toBe('DELETE');
    for (const star of stars(view)) expect(star.props['aria-pressed']).toBe(false);
  });

  it('puts the star back and says why when the API refuses', async () => {
    request.mockImplementation(async (url: string) =>
      url.endsWith('/ids') ? Response.json({ pricingIds: [] }) : Response.json({ error: 'NOT FOUND: Pricing not found' }, { status: 404 }));
    await render(<FavoriteButton pricingId="gone" pricingName="Zoom" />);

    await click(stars(view)[0]);
    expect(stars(view)[0].props['aria-pressed']).toBe(false);
    expect(mocks.alert).toHaveBeenCalledWith("Couldn't update your favorites. This pricing is no longer available.", 'error');
  });

  it('shows the limit the API gives', async () => {
    request.mockImplementation(async (url: string) =>
      url.endsWith('/ids') ? Response.json({ pricingIds: [] }) : Response.json({ error: 'CONFLICT: You can keep up to 500 favorite pricings.' }, { status: 409 }));
    await render(<FavoriteButton pricingId="one-more" pricingName="Zoom" />);

    await click(stars(view)[0]);
    expect(stars(view)[0].props['aria-pressed']).toBe(false);
    expect(mocks.alert.mock.calls[0][0]).toContain('500 favorite pricings');
  });
});
