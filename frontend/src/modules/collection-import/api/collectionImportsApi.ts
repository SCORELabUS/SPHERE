import { useCallback, useMemo } from 'react';
import { useAuth } from '../../auth/hooks/useAuth';
import type { CollectionImport } from '../types';

export const COLLECTION_IMPORTS_BASE_PATH = import.meta.env.VITE_API_URL + '/collection-imports';

async function readAnswer<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(body?.error || `Request failed (${response.status})`), { status: response.status });
  }
  return body as T;
}

/** The signed-in user's own collection uploads: `/collection-imports` in the API. */
export function useCollectionImportsApi() {
  const { fetchWithInterceptor, authUser } = useAuth();
  const token = authUser?.token;

  const headers = useMemo(() => ({ Authorization: `Bearer ${token}` }), [token]);

  const listCollectionImports = useCallback(
    async (filters: { active?: boolean; collectionId?: string } = {}) => {
      const params = new URLSearchParams();
      if (filters.active) params.set('active', 'true');
      if (filters.collectionId) params.set('collectionId', filters.collectionId);
      const query = params.toString();
      const response = await fetchWithInterceptor(`${COLLECTION_IMPORTS_BASE_PATH}${query ? `?${query}` : ''}`, {
        method: 'GET',
        headers,
      });
      return (await readAnswer<{ imports: CollectionImport[] }>(response)).imports;
    },
    [fetchWithInterceptor, headers]
  );

  const getCollectionImport = useCallback(
    async (importId: string) => {
      const response = await fetchWithInterceptor(`${COLLECTION_IMPORTS_BASE_PATH}/${encodeURIComponent(importId)}`, {
        method: 'GET',
        headers,
      });
      return readAnswer<CollectionImport>(response);
    },
    [fetchWithInterceptor, headers]
  );

  return useMemo(() => ({ listCollectionImports, getCollectionImport }), [listCollectionImports, getCollectionImport]);
}
