import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../auth/hooks/useAuth';
import { useFavoritesApi } from '../api/favoritesApi';
import { FavoritesContext } from './favoritesContext';

/**
 * The ids of the signed-in user's favorite pricings, read once per sign-in, so every star
 * on screen (the pricing page, the cards of every listing) shows the same state.
 */
export function FavoritesProvider({ children }: { children: React.ReactNode }) {
  const { authUser } = useAuth();
  const api = useFavoritesApi();
  const apiRef = useRef(api);
  apiRef.current = api;

  const username = authUser.isAuthenticated ? authUser.user?.username ?? null : null;
  const [ids, setIds] = useState<Set<string>>(new Set());
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const loadSeq = useRef(0);

  useEffect(() => {
    const seq = ++loadSeq.current;
    setIds(new Set());
    setPending(new Set());
    setReady(false);
    if (!username) return;
    apiRef.current
      .getFavoriteIds()
      .then(pricingIds => {
        if (seq !== loadSeq.current) return;
        setIds(new Set(pricingIds));
        setReady(true);
      })
      .catch(() => {
        // Without the list, stars stay hidden rather than show a wrong state.
      });
  }, [username]);

  const isFavorite = useCallback((pricingId?: string | null) => Boolean(pricingId && ids.has(pricingId)), [ids]);
  const isPending = useCallback((pricingId?: string | null) => Boolean(pricingId && pending.has(pricingId)), [pending]);

  const setFavorite = useCallback(async (pricingId: string, favorite: boolean) => {
    const seq = loadSeq.current;
    const apply = (add: boolean) =>
      setIds(previous => {
        const next = new Set(previous);
        if (add) next.add(pricingId);
        else next.delete(pricingId);
        return next;
      });
    const mark = (on: boolean) =>
      setPending(previous => {
        const next = new Set(previous);
        if (on) next.add(pricingId);
        else next.delete(pricingId);
        return next;
      });

    apply(favorite);
    mark(true);
    try {
      await apiRef.current.setFavorite(pricingId, favorite);
    } catch (error) {
      if (seq === loadSeq.current) apply(!favorite);
      throw error;
    } finally {
      if (seq === loadSeq.current) mark(false);
    }
  }, []);

  const value = useMemo(() => ({ ready, isFavorite, isPending, setFavorite }), [ready, isFavorite, isPending, setFavorite]);

  return <FavoritesContext.Provider value={value}>{children}</FavoritesContext.Provider>;
}
