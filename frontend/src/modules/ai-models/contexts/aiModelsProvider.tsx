import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../../auth/hooks/useAuth';
import { useBetaFeature } from '../../beta/hooks/useBetaFeatures';
import { useAiModelsApi, type AssignmentDraft } from '../api/aiModelsApi';
import type { AiSettings } from '../utils/ai-models';
import { AiModelsContext, type AiModelsContextValue } from './aiModelsContext';

// Settings open in their own tab from a chat, so coming back reads the models again.
const STALE_AFTER_MS = 5_000;

/**
 * The AI providers of the signed-in user and the model each feature uses, read once per
 * sign-in, so every chat of a feature shows the same and a change in one reaches the rest.
 */
export function AiModelsProvider({ children }: { children: ReactNode }) {
  const { authUser } = useAuth();
  const beta = useBetaFeature('ai-models');
  const api = useAiModelsApi();
  // The client changes when the session token is renewed, which needs no reload.
  const apiRef = useRef(api);
  apiRef.current = api;

  const username = authUser?.isAuthenticated ? authUser.user?.username ?? null : null;
  const enabled = username !== null && beta;
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [switching, setSwitching] = useState<string | null>(null);
  // Only the latest answer counts: an older read must not undo a change.
  const sequence = useRef(0);
  const loadedAt = useRef(0);

  const apply = useCallback((next: AiSettings) => {
    sequence.current++;
    loadedAt.current = Date.now();
    setSettings(next);
    setLoadError(null);
  }, []);

  const reload = useCallback(async () => {
    const current = ++sequence.current;
    loadedAt.current = Date.now();
    try {
      const next = await apiRef.current.settings();
      if (current !== sequence.current) return;
      setSettings(next);
      setLoadError(null);
    } catch (error) {
      if (current === sequence.current) setLoadError((error as Error).message);
    }
  }, []);

  useEffect(() => {
    sequence.current++;
    setSettings(null);
    setLoadError(null);
    if (!enabled) return;
    void reload();
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - loadedAt.current > STALE_AFTER_MS) void reload();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [enabled, username, reload]);

  const assign = useCallback(
    async (draft: AssignmentDraft) => {
      setSwitching(draft.feature);
      try {
        apply(await apiRef.current.assign(draft));
      } catch (error) {
        // The provider may have been removed in another tab.
        void reload();
        throw error;
      } finally {
        setSwitching(null);
      }
    },
    [apply, reload]
  );

  const value = useMemo<AiModelsContextValue>(
    () => ({
      enabled,
      settings,
      loadError,
      switching,
      assign,
      apply,
      reload,
    }),
    [enabled, settings, loadError, switching, assign, apply, reload]
  );

  return <AiModelsContext.Provider value={value}>{children}</AiModelsContext.Provider>;
}
