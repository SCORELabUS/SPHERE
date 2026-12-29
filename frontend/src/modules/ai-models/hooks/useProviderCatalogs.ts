import { useCallback, useRef, useState } from 'react';
import { useAiModelsApi, type ConnectionCheck } from '../api/aiModelsApi';
import type { AiProvider, CatalogModel } from '../utils/ai-models';

export type Catalog =
  | { state: 'loading' }
  | { state: 'listed'; models: CatalogModel[] }
  | { state: 'failed'; message: string };

// Another address or key may offer other models; a new name or model in use does not.
const keyOf = ({ id, baseUrl, apiKey }: AiProvider) => `${id} ${baseUrl} ${apiKey?.last4 ?? ''}`;

/** The models each saved provider offers, asked for once, when they are first needed. */
export function useProviderCatalogs() {
  const api = useAiModelsApi();
  // The client changes when the session token is renewed, which must not list again.
  const apiRef = useRef(api);
  apiRef.current = api;
  const [catalogs, setCatalogs] = useState<Record<string, Catalog>>({});
  const asked = useRef(new Set<string>());

  /** Asks a provider again, whatever is known of it: its Test button. */
  const check = useCallback(async (provider: AiProvider): Promise<ConnectionCheck> => {
    const key = keyOf(provider);
    asked.current.add(key);
    setCatalogs(current => ({ ...current, [key]: { state: 'loading' } }));
    let answer: ConnectionCheck;
    try {
      answer = await apiRef.current.checkProvider({ providerId: provider.id });
    } catch (error) {
      answer = { ok: false, reason: 'unknown', message: (error as Error).message };
    }
    // A failure may pass: the next time the list is needed it is asked for again.
    if (!answer.ok) asked.current.delete(key);
    const catalog: Catalog = answer.ok ? { state: 'listed', models: answer.models } : { state: 'failed', message: answer.message };
    setCatalogs(current => ({ ...current, [key]: catalog }));
    return answer;
  }, []);

  const load = useCallback(
    (provider: AiProvider) => {
      if (!asked.current.has(keyOf(provider))) void check(provider);
    },
    [check]
  );

  const catalogOf = useCallback((provider: AiProvider): Catalog | null => catalogs[keyOf(provider)] ?? null, [catalogs]);

  return { catalogOf, load, check };
}

export type ProviderCatalogs = ReturnType<typeof useProviderCatalogs>;
