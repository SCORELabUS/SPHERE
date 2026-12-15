import { useCallback, useMemo } from 'react';
import type { PricingGraph } from '../types/graph';
import type { EntityPermissions } from '../../organization/types/permissions';
import { useAuth } from '../../auth/hooks/useAuth';

export const PRICINGS_BASE_PATH = import.meta.env.VITE_API_URL + '/pricings';

/**
 * A change sent with the ETag of the pricing as loaded (If-Match) is refused
 * with 412 when someone else changed the pricing in between.
 */
export const PRICING_CHANGED_MESSAGE =
  'Someone else changed this pricing since you opened it. Reload the page to see the latest version, then try again.';

export function isPricingChangedError(error: unknown): boolean {
  return (error as { status?: number } | null)?.status === 412;
}

export function ifMatchHeader(etag?: string | null): Record<string, string> {
  return etag ? { 'If-Match': etag } : {};
}

/**
 * The body of an upload's answer. A refused upload throws its error with the
 * HTTP status, so the upload checklist can tell which of SPHERE's checks failed.
 */
async function readUploadAnswer(response: Response) {
  const parsedResponse = await response.json().catch((error: Error) => {
    throw Object.assign(error, { status: response.status });
  });
  if (!response.ok) {
    throw Object.assign(new Error(parsedResponse.error), {
      status: response.status,
      pricingIssues: parsedResponse.pricingIssues,
    });
  }
  return parsedResponse;
}

/** The body of a successful change, with the pricing's new ETag; the error of a failed one. */
async function readPricingChange(response: Response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    return Promise.reject({
      status: response.status,
      message: response.status === 412 ? PRICING_CHANGED_MESSAGE : body.error,
    });
  }
  return { ...body, etag: response.headers.get('ETag') ?? undefined };
}

export function usePricingsApi() {
  const { fetchWithInterceptor, authUser } = useAuth();
  const token = authUser?.token;
  const username = authUser?.user?.username;

  const basicHeaders = useMemo(() => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  }), [token]);

  const getPricings = useCallback(async (filters: Record<string, string | number> = {}) => {
    let requestUrl;

    if (Object.keys(filters).length === 0) {
      requestUrl = `${PRICINGS_BASE_PATH}`;
    } else {
      const filterParams = new URLSearchParams();
      Object.entries(filters).forEach(([key, value]) => {
        // handle numeric pagination params
        if (key === 'limit' || key === 'offset') {
          if (value !== undefined && value !== null) filterParams.append(key, String(value));
          return;
        }
        if (Array.isArray(value)) {
          if (typeof value[0] === 'number') {
            if (value[0])
              filterParams.append('min-' + key.replace('Range', ''), value[0].toString());
            if (value[1])
              filterParams.append('max-' + key.replace('Range', ''), value[1].toString());
          } else if (typeof value[0] === 'string') {
            const selectedOwners = value as string[];

            const owners = selectedOwners.join(',');
            filterParams.append(key, owners);
          }
        } else {
          const stringValue = value as string;

          if (stringValue.trim().length > 0) filterParams.append(key, value as string);
        }
      });
      requestUrl = `${PRICINGS_BASE_PATH}?${filterParams.toString()}`;
    }

    return fetch(requestUrl as string, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
      },
    })
      .then(response => {
        if (!response.ok) {
          return Promise.reject(response);
        } else {
          return response.json();
        }
      })
      .catch(async error => {
        const body = await (error as Response).json().catch(() => ({}));
        return Promise.reject({message: body.error});
      });
  }, []);

  const getPricingBySlug = useCallback(async (slug: string, organizationId: string, collectionSlug: string | null, signal?: AbortSignal) => {
    const withCollection = !!collectionSlug && collectionSlug !== 'undefined';
    const url = `${PRICINGS_BASE_PATH}/${organizationId}/${slug}`;
    return fetch(withCollection ? `${url}?collection=${collectionSlug}` : url, {
      method: 'GET',
      headers: basicHeaders,
      signal,
    })
      // A link may name a private collection the visitor cannot see: the API
      // then answers 404 for it, while the pricing's public versions are still
      // there without the collection.
      .then(async response => {
        if (!withCollection || response.status !== 404) return response;
        const fallback = await fetch(url, { method: 'GET', headers: basicHeaders, signal });
        if (fallback.ok) {
          const body = await fallback.clone().json();
          // A hidden collection is stripped from the response. A visible, different
          // collection instead identifies another pricing with the same slug: never
          // display that family or use its ETag for changes to the requested one.
          if (body.collection?.id) return response;
        }
        return fallback;
      })
      .then(response => {
        if (!response.ok) {
          return Promise.reject(response);
        } else {
          // The ETag goes back in If-Match when this pricing is changed.
          return response.json().then(body => ({ ...body, etag: response.headers.get('ETag') ?? undefined }));
        }
      })
      .catch(async error => {
        if (!(error instanceof Response)) throw error;
        const body = await (error as Response).json().catch(() => ({}));
        return Promise.reject({message: body.error});
      });
  }, [basicHeaders]);

  /**
   * What the caller may do with a pricing: CREATE publishes versions of it (the
   * "POST" permission), PUT edits it and DELETE removes it.
   */
  const getPricingPermissions = useCallback(
    async (organizationId: string, slug: string, collectionSlug?: string | null): Promise<EntityPermissions> => {
      const query = collectionSlug ? `?collection=${encodeURIComponent(collectionSlug)}` : '';
      const response = await fetchWithInterceptor(`${PRICINGS_BASE_PATH}/${organizationId}/${slug}/permissions${query}`, {
        method: 'GET',
        headers: basicHeaders,
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        return Promise.reject({ status: response.status, message: body.error });
      }
      return response.json();
    },
    [fetchWithInterceptor, basicHeaders]
  );

  const USERS_BASE_PATH = import.meta.env.VITE_API_URL + '/users';

  const getPermissionBasedUserPricings = useCallback(async (filters: Record<string, string | number> = {}) => {
    const filterParams = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => {
      if (value === undefined || value === null) return;
      if (key === 'limit' || key === 'offset') {
        filterParams.append(key, String(value));
        return;
      }
      const stringValue = String(value);
      if (stringValue.trim().length > 0) filterParams.append(key, stringValue);
    });
    const qs = filterParams.toString();
    const url = `${USERS_BASE_PATH}/me/pricings${qs ? `?${qs}` : ''}`;

    return fetchWithInterceptor(url, {
      method: 'GET',
      headers: basicHeaders,
    })
      .then(response => {
        if (!response.ok) {
          return Promise.reject(response);
        } else {
          return response.json();
        }
      })
      .catch(async error => {
        const body = await (error as Response).json().catch(() => ({}));
        return Promise.reject({message: body.error});
      });
  }, [fetchWithInterceptor, basicHeaders]); // eslint-disable-line react-hooks/exhaustive-deps

  const getConfigurationSpace = useCallback(async (organizationId: string, pricingSlug: string, pricingVersion: string, limit?: number, offset?: number) => {
    
    const params = new URLSearchParams();

    if (limit !== undefined) params.set('limit', limit.toString());
    if (offset !== undefined) params.set('offset', offset.toString());

    const queryString = params.toString(); 
    
    const response = await fetchWithInterceptor(
      `${PRICINGS_BASE_PATH}/${organizationId}/${pricingSlug}/${pricingVersion}${queryString ? `?${queryString}` : ''}`,
      { method: 'GET', headers: basicHeaders }
    );
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.error || 'Could not load configuration space');
    return data;
  }, [fetchWithInterceptor, basicHeaders]);

  const createPricing = useCallback(async (formData: FormData, organizationId: string, setErrors: (errors: string[]) => void = () => {}) => {
    return fetchWithInterceptor(`${PRICINGS_BASE_PATH}/${organizationId}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: formData,
    })
      .then(readUploadAnswer)
      .catch((error: Error) => {
        setErrors([error.message]);
        throw error;
      });
  }, [fetchWithInterceptor, token]);

  const createPricingVersion = useCallback(async (formData: FormData, organizationId: string, pricingSlug: string, pricingVersion: string) => {
    return fetchWithInterceptor(`${PRICINGS_BASE_PATH}/${organizationId}/${pricingSlug}/${pricingVersion}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: formData,
    }).then(readUploadAnswer);
  }, [fetchWithInterceptor, token]);

  const addPricingToCollection = useCallback(async (organizationId: string, pricingSlug: string, collectionSlug: string, unassignedPricingId?: string) => {
    return fetchWithInterceptor(`${import.meta.env.VITE_API_URL}/collections/${organizationId}/${collectionSlug}`, {
      method: 'POST',
      headers: basicHeaders,
      body: JSON.stringify({ pricingSlug, unassignedPricingId }),
    })
      .then(response => {
        if (!response.ok) {
          return Promise.reject(response);
        } else {
          return response.json();
        }
      })
      .catch(async error => {
        const body = await (error as Response).json().catch(() => ({}));
        return Promise.reject({message: body.error});
      });
  }, [fetchWithInterceptor, basicHeaders, authUser]);

   
  const updatePricing = useCallback((organizationId: string, pricingSlug: string, collectionSlug: string, pricingData: any, etag?: string | null) => {
    return fetchWithInterceptor(`${PRICINGS_BASE_PATH}/${organizationId}/${pricingSlug}?collection=${collectionSlug}`, {
      method: 'PUT',
      headers: { ...basicHeaders, ...ifMatchHeader(etag) },
      body: JSON.stringify(pricingData),
    }).then(readPricingChange);
  }, [fetchWithInterceptor, basicHeaders, username]);

  const updatePricingVersionVisibility = useCallback((organizationId: string, pricingSlug: string, pricingVersion: string, isPrivate: boolean, etag?: string | null) => {
    return fetchWithInterceptor(`${PRICINGS_BASE_PATH}/${organizationId}/${pricingSlug}/${pricingVersion}`, {
      method: 'PUT',
      headers: { ...basicHeaders, ...ifMatchHeader(etag) },
      body: JSON.stringify({ private: isPrivate }),
    }).then(readPricingChange);
  }, [fetchWithInterceptor, basicHeaders]);

  const updateClientPricingVersion = useCallback(async (pricingString: string) => {
    return fetchWithInterceptor(`${PRICINGS_BASE_PATH}`, {
      method: 'PUT',
      headers: basicHeaders,
      body: JSON.stringify({pricing: pricingString}),
    })
      .then(response => {
        if (!response.ok) {
          return Promise.reject(response);
        } else {
          return response.json();
        }
      })
      .catch(async error => {
        const body = await (error as Response).json().catch(() => ({}));
        return Promise.reject({message: body.error});
      });
  }, [fetchWithInterceptor, basicHeaders]);

  const removePricingVersion = useCallback(async (organizationId: string, pricingSlug: string, pricingVersion: string, etag?: string | null) => {
    return fetchWithInterceptor(
      `${PRICINGS_BASE_PATH}/${organizationId}/${pricingSlug}/${pricingVersion}`,
      {
        method: 'DELETE',
        headers: { ...basicHeaders, ...ifMatchHeader(etag) },
      }
    ).then(readPricingChange);
  }, [fetchWithInterceptor, basicHeaders, username]);

  const removePricingFromCollection = useCallback(async (pricingName: string, organizationId: string, collectionSlug: string) => {
    return fetchWithInterceptor(
      `${import.meta.env.VITE_API_URL}/collections/${organizationId}/${collectionSlug}/pricings/${pricingName}`,
      {
        method: 'DELETE',
        headers: basicHeaders,
      }
    )
      .then(response => {
        if (!response.ok) {
          return Promise.reject(response);
        } else {
          return response.json();
        }
      })
      .catch(async error => {
        const body = await (error as Response).json().catch(() => ({}));
        return Promise.reject({message: body.error});
      });
  }, [fetchWithInterceptor, basicHeaders]);

  const forkPricing = useCallback(async (
    sourceOrganizationId: string,
    sourceSlug: string,
    sourceVersion: string,
    targetOrganizationId: string,
    name?: string
  ) => {
    return fetchWithInterceptor(`${import.meta.env.VITE_API_URL}/pricing-forks`, {
      method: 'POST',
      headers: basicHeaders,
      body: JSON.stringify({
        sourceOrganizationId,
        sourceSlug,
        sourceVersion,
        targetOrganizationId,
        name,
      }),
    })
      .then(async response => {
        const parsedResponse = await response.json();

        if (!response.ok) {
          throw new Error(parsedResponse.error);
        }

        return parsedResponse;
      });
  }, [fetchWithInterceptor, basicHeaders]);

  /** The pricing's lane and that of the pricing it was forked from. */
  const getPricingGraph = useCallback(
    async (organizationId: string, pricingSlug: string, signal?: AbortSignal, collectionSlug?: string | null): Promise<PricingGraph> => {
      const query = collectionSlug ? `?collection=${encodeURIComponent(collectionSlug)}` : '';
      const response = await fetchWithInterceptor(
        `${import.meta.env.VITE_API_URL}/pricing-graphs/${organizationId}/${pricingSlug}${query}`,
        { method: 'GET', headers: basicHeaders, signal }
      );
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Could not load the version graph');
      return body as PricingGraph;
    },
    [fetchWithInterceptor, basicHeaders]
  );

  const followRequest = useCallback(async (method: 'GET' | 'PUT' | 'DELETE', organizationId: string, pricingSlug: string) => {
    return fetchWithInterceptor(`${import.meta.env.VITE_API_URL}/pricing-follows/${organizationId}/${pricingSlug}`, {
      method,
      headers: basicHeaders,
    })
      .then(async response => {
        const parsedResponse = await response.json();

        if (!response.ok) {
          throw new Error(parsedResponse.error);
        }

        return parsedResponse as { following: boolean };
      });
  }, [fetchWithInterceptor, basicHeaders]);

  const getPricingFollow = useCallback(
    (organizationId: string, pricingSlug: string) => followRequest('GET', organizationId, pricingSlug),
    [followRequest]
  );

  const followPricing = useCallback(
    (organizationId: string, pricingSlug: string) => followRequest('PUT', organizationId, pricingSlug),
    [followRequest]
  );

  const unfollowPricing = useCallback(
    (organizationId: string, pricingSlug: string) => followRequest('DELETE', organizationId, pricingSlug),
    [followRequest]
  );

  const removePricingBySlug = useCallback(async (organizationId: string, slug: string, collectionSlug?: string, etag?: string | null) => {
    return fetchWithInterceptor(
      `${PRICINGS_BASE_PATH}/${organizationId}/${slug}${
        collectionSlug ? `?collection=${collectionSlug}` : ''
      }`,
      {
        method: 'DELETE',
        headers: { ...basicHeaders, ...ifMatchHeader(etag) },
      }
    ).then(readPricingChange);
  }, [fetchWithInterceptor, basicHeaders, username]);

  return useMemo(
    () => ({
      getPricings,
      getPricingBySlug,
      getPricingPermissions,
      getPermissionBasedUserPricings,
      getConfigurationSpace,
      createPricing,
      createPricingVersion,
      forkPricing,
      getPricingGraph,
      getPricingFollow,
      followPricing,
      unfollowPricing,
      addPricingToCollection,
      removePricingFromCollection,
      removePricingBySlug,
      updatePricing,
      updatePricingVersionVisibility,
      updateClientPricingVersion,
      removePricingVersion,
    }),
    [
      getPricings,
      getPricingBySlug,
      getPricingPermissions,
      getPermissionBasedUserPricings,
      getConfigurationSpace,
      createPricing,
      createPricingVersion,
      forkPricing,
      getPricingGraph,
      getPricingFollow,
      followPricing,
      unfollowPricing,
      addPricingToCollection,
      removePricingFromCollection,
      removePricingBySlug,
      updatePricing,
      updatePricingVersionVisibility,
      updateClientPricingVersion,
      removePricingVersion,
    ]
  );
}

const BASE_URL = import.meta.env.VITE_API_URL;

export async function getPublicOrgPricings(orgId: string, filters?: Record<string, string>, signal?: AbortSignal): Promise<{ pricings: any[]; total: number }> {
  const params = new URLSearchParams();
  if (filters) {
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') params.set(k, v);
    });
  }
  const response = await fetch(`${BASE_URL}/pricings/${orgId}?${params.toString()}`, { signal });
  if (!response.ok) throw new Error('Failed to fetch organization pricings');
  const data = await response.json();
  return { pricings: data.pricings ?? [], total: data.total ?? 0 };
}

export async function getPublicOrgCollections(orgId: string, filters?: Record<string, string>): Promise<{ collections: any[]; total: number }> {
  const params = new URLSearchParams();
  if (filters) {
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') params.set(k, v);
    });
  }
  const qs = params.toString();
  const response = await fetch(`${BASE_URL}/collections/${orgId}${qs ? `?${qs}` : ''}`);
  if (!response.ok) throw new Error('Failed to fetch organization collections');
  const data = await response.json();
  return { collections: data.collections ?? [], total: data.total ?? 0 };
}

/**
 * A pricing as a signed-out visitor reads it (only its public versions), sent
 * with no credentials, as the organization page's visitor view reads the rest.
 */
export async function getPublicPricingBySlug(
  organizationId: string,
  slug: string,
  collectionSlug?: string | null
): Promise<{ pricingId?: string; name: string; slug: string; versions: any[] }> {
  const url = `${BASE_URL}/pricings/${organizationId}/${encodeURIComponent(slug)}`;
  const response = await fetch(
    collectionSlug ? `${url}?collection=${encodeURIComponent(collectionSlug)}` : url,
    { credentials: 'omit' }
  );
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || 'Failed to load the pricing');
  }
  return response.json();
}
