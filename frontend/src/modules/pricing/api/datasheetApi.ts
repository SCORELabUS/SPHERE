import { useCallback, useMemo } from 'react';
import { useAuth } from '../../auth/hooks/useAuth';

const apiUrl = () => import.meta.env.VITE_API_URL ?? '';

export interface PricingDatasheet {
  fileName: string;
  content: string;
  /** Bytes of the text (UTF-8). */
  size: number;
  createdAt: string;
  updatedAt: string;
}

export interface PricingDatasheetView {
  pricingId: string;
  /** Null while the pricing has none. */
  datasheet: PricingDatasheet | null;
  /** Whether the user may upload, replace or remove it (PUT on the pricing). */
  canEdit: boolean;
}

const datasheetUrl = (organizationId: string, slug: string, collectionSlug?: string | null) =>
  `${apiUrl()}/pricing-datasheets/${encodeURIComponent(organizationId)}/${encodeURIComponent(slug)}${
    collectionSlug ? `?collection=${encodeURIComponent(collectionSlug)}` : ''
  }`;

async function failure(response: Response, fallback: string): Promise<Error> {
  const body = await response.json().catch(() => ({}));
  return new Error(body.error || fallback);
}

/** The datasheet of a pricing (beta): read by who may read the pricing, changed by who may edit it. */
export function usePricingDatasheetApi() {
  const { fetchWithInterceptor } = useAuth();

  const getDatasheet = useCallback(
    async (organizationId: string, slug: string, collectionSlug?: string | null): Promise<PricingDatasheetView> => {
      const response = await fetchWithInterceptor(datasheetUrl(organizationId, slug, collectionSlug));
      if (!response.ok) throw await failure(response, 'The datasheet could not be loaded');
      return response.json();
    },
    [fetchWithInterceptor]
  );

  const saveDatasheet = useCallback(
    async (
      organizationId: string,
      slug: string,
      file: { fileName: string; content: string },
      collectionSlug?: string | null
    ): Promise<PricingDatasheetView> => {
      const response = await fetchWithInterceptor(datasheetUrl(organizationId, slug, collectionSlug), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.fileName, content: file.content }),
      });
      if (!response.ok) throw await failure(response, 'The datasheet could not be saved');
      return response.json();
    },
    [fetchWithInterceptor]
  );

  const removeDatasheet = useCallback(
    async (organizationId: string, slug: string, collectionSlug?: string | null): Promise<void> => {
      const response = await fetchWithInterceptor(datasheetUrl(organizationId, slug, collectionSlug), {
        method: 'DELETE',
      });
      if (!response.ok) throw await failure(response, 'The datasheet could not be removed');
    },
    [fetchWithInterceptor]
  );

  return useMemo(
    () => ({ getDatasheet, saveDatasheet, removeDatasheet }),
    [getDatasheet, saveDatasheet, removeDatasheet]
  );
}
