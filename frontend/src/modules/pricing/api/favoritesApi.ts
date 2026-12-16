import { useCallback, useMemo } from 'react';
import { useAuth } from '../../auth/hooks/useAuth';

export const FAVORITES_BASE_PATH = import.meta.env.VITE_API_URL + '/pricing-favorites';

/** A favorite as its card shows it: the fields of a pricing in a listing, plus when it was marked. */
export interface FavoritePricing {
  pricingId: string;
  name: string;
  slug: string;
  version: string;
  createdAt: string;
  currency: string;
  private: boolean;
  unlisted: boolean;
  organization: { id: string; name: string; displayName: string; avatar: string };
  collection: { id: string; name: string; slug: string } | null;
  analytics: {
    configurationSpaceSize: number;
    minSubscriptionPrice: number;
    maxSubscriptionPrice: number;
  };
  favoritedAt: string;
}

async function readAnswer<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(body?.error || `Request failed (${response.status})`), { status: response.status });
  }
  return body as T;
}

/** The signed-in user's favorite pricings: `/pricing-favorites` in the API. */
export function useFavoritesApi() {
  const { fetchWithInterceptor, authUser } = useAuth();
  const token = authUser?.token;

  const headers = useMemo(() => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  }), [token]);

  const getFavorites = useCallback(async (filters: Record<string, string | number> = {}) => {
    const params = new URLSearchParams();
    for (const key of ['name', 'limit', 'offset']) {
      const value = filters[key];
      if (value !== undefined && String(value).trim() !== '') params.append(key, String(value));
    }
    const query = params.toString();
    const response = await fetchWithInterceptor(`${FAVORITES_BASE_PATH}${query ? `?${query}` : ''}`, { method: 'GET', headers });
    return readAnswer<{ pricings: FavoritePricing[]; total: number }>(response);
  }, [fetchWithInterceptor, headers]);

  const getFavoriteIds = useCallback(async () => {
    const response = await fetchWithInterceptor(`${FAVORITES_BASE_PATH}/ids`, { method: 'GET', headers });
    return (await readAnswer<{ pricingIds: string[] }>(response)).pricingIds;
  }, [fetchWithInterceptor, headers]);

  const setFavorite = useCallback(async (pricingId: string, favorite: boolean) => {
    const response = await fetchWithInterceptor(`${FAVORITES_BASE_PATH}/${encodeURIComponent(pricingId)}`, {
      method: favorite ? 'PUT' : 'DELETE',
      headers,
    });
    return (await readAnswer<{ favorite: boolean }>(response)).favorite;
  }, [fetchWithInterceptor, headers]);

  return useMemo(() => ({ getFavorites, getFavoriteIds, setFavorite }), [getFavorites, getFavoriteIds, setFavorite]);
}
