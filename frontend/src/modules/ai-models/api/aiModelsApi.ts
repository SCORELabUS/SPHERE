import { useCallback, useMemo } from 'react';
import { useAuth } from '../../auth/hooks/useAuth';
import type { AiSettings, CatalogModel, Reasoning } from '../utils/ai-models';

const SETTINGS_URL = `${import.meta.env.VITE_API_URL}/users/me/settings/ai-models`;

export interface ProviderDraft {
  name?: string;
  type?: string;
  baseUrl?: string;
  /** Left out keeps the stored key on an edit; null is no key. */
  apiKey?: string | null;
  /** Its models to keep at hand; the ones in use always stay. */
  models?: string[];
}

export interface AssignmentDraft {
  feature: string;
  /** Null for SPHERE's model. */
  providerId: string | null;
  model?: string;
  /** Left out keeps the feature's. */
  reasoning?: Reasoning;
}

type CheckFailure = { ok: false; reason: string; message: string };

/** What a connection answered: the models it offers. */
export type ConnectionCheck = { ok: true; latencyMs: number; models: CatalogModel[] } | CheckFailure;

/** What came of trying a model for a feature; `tools` and `json` only when the feature needs them. */
export type ModelTrial =
  | {
      ok: true;
      latencyMs: number;
      tools?: boolean | null;
      json?: boolean | null;
      reasoning?: 'used' | 'without_tools' | 'refused';
    }
  | CheckFailure;

/** A session for a feature that runs in another service; null while it uses SPHERE's model. */
export type FeatureSessions = Record<string, { token: string; expiresAt: string } | null>;

export class AiModelsApiError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: string) {
    super(message);
  }
}

/** The user's AI providers and the model each feature uses (beta feature `ai-models`). */
export function useAiModelsApi() {
  const { fetchWithInterceptor } = useAuth();

  const call = useCallback(
    async <T>(path: string, method: string, fallback: string, body?: unknown): Promise<T> => {
      const response: Response = await fetchWithInterceptor(`${SETTINGS_URL}${path}`, {
        method,
        ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
      if (response.ok) return response.json();
      const answer = await response.json().catch(() => ({}));
      const message = response.status === 429 ? 'Too many attempts. Wait a few minutes and try again.' : answer?.error;
      throw new AiModelsApiError(message || fallback, response.status, answer?.code);
    },
    [fetchWithInterceptor]
  );

  return useMemo(
    () => ({
      settings: () => call<AiSettings>('', 'GET', 'Failed to load your AI models'),
      addProvider: (draft: ProviderDraft) =>
        call<AiSettings & { providerId: string }>('/providers', 'POST', 'Failed to save the provider', draft),
      editProvider: (id: string, draft: ProviderDraft) =>
        call<AiSettings>(`/providers/${id}`, 'PUT', 'Failed to save the provider', draft),
      removeProvider: (id: string) => call<AiSettings>(`/providers/${id}`, 'DELETE', 'Failed to remove the provider'),
      /** Tries a connection and lists its models; `providerId` lends the key saved for it. */
      checkProvider: (draft: ProviderDraft & { providerId?: string }) =>
        call<ConnectionCheck>('/providers/check', 'POST', 'Failed to test the provider', draft),
      assign: (draft: AssignmentDraft) => call<AiSettings>('/assignments', 'PUT', 'Failed to change the model', draft),
      testAssignment: (draft: AssignmentDraft) =>
        call<ModelTrial>('/assignments/test', 'POST', 'Failed to test the model', draft),
      openSessions: (features: string[]) =>
        call<{ sessions: FeatureSessions }>('/sessions', 'POST', 'Could not reach your AI model settings', { features }),
    }),
    [call]
  );
}
