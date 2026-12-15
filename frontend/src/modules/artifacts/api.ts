import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../auth/hooks/useAuth';

export type OrganizationBadge = { id: string; name: string; color: string };
export type BadgeCatalog = { revision: number; badges: OrganizationBadge[] };
export const badgePath = (org: string) => '/orgs/' + org + '/term-badges';

export interface Summary {
  canEdit?: boolean;
  canMove?: boolean;
  revision?: number;
  id: string;
  name: string;
  slug: string;
  organizationId: string;
  collectionId: string | null;
  description: string;
  badgeIds: string[];
  badges: string[];
  badgeColors?: string[];
  version: string;
  updatedAt: string;
}
export interface Version {
  id: string;
  version: string;
  content: string;
  createdAt: string;
  addedAt?: string;
  private: boolean;
  mergedFrom?: number;
}
export interface Term extends Summary {
  organizationName?: string;
  collection?: { name: string; slug: string } | null;
  versions: Version[];
  revision: number;
  unlisted: boolean;
  following: boolean;
  rights: Record<'edit' | 'read' | 'publish' | 'direct' | 'admin' | 'remove', boolean>;
  origin?: { id: string; versionId: string; name: string };
  proposals: {
    number: number;
    title: string;
    createdAt?: string;
    base?: string;
    state: string;
    content: string;
    own: boolean;
    editable: boolean;
    reason?: string;
    preview?: { targetId: string; conflict: boolean; content: string };
  }[];
  links?: { token: string; versionId?: string }[];
}
export const base = import.meta.env.VITE_API_URL;
export function useRequest() {
  const { fetchWithInterceptor } = useAuth();
  return useCallback(
    async (path: string, body?: object) => {
      const url = base + path;
      const response = await (
        path.startsWith('/anonymous-terms/')
          ? fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' })
          : fetchWithInterceptor(
              url,
              body
                ? {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body),
                  }
                : {}
            )
      ).catch(err => {
        if (err instanceof Response) return err;
        throw err;
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load the agreement');
      return result;
    },
    [fetchWithInterceptor]
  );
}
export function useData<T>(path: string, revision = 0): { data?: T; error?: string } {
  const request = useRequest();
  const [result, setResult] = useState<{ path: string; data?: T; error?: string }>();
  useEffect(() => {
    let active = true;
    if (path)
      request(path)
        .then(data => {
          if (active) setResult({ path, data });
        })
        .catch(error => {
          if (active) setResult({ path, error: error.message });
        });
    return () => {
      active = false;
    };
  }, [path, request, revision]);
  return result?.path === path ? result : {};
}
export function useTerms(
  org?: string,
  collection?: string,
  as?: string,
  following = false,
  revision = 0,
  enabled = true
) {
  const params = new URLSearchParams();
  if (org) params.set('organizationId', org);
  if (collection) params.set('collectionId', collection);
  if (as) params.set('as', as);
  if (following) params.set('following', 'true');
  return useData<Summary[]>(enabled ? '/consumption-terms?' + params : '', revision);
}
