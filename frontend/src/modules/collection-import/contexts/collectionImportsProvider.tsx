import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../auth/hooks/useAuth';
import { useCollectionImportsApi } from '../api/collectionImportsApi';
import type { CollectionImport } from '../types';
import { IMPORT_POLL_HIDDEN_MS, IMPORT_POLL_MS, isImportActive, mergeImports } from '../utils/collection-import';
import { CollectionImportsContext, type CollectionImportsContextValue } from './collectionImportsContext';

/**
 * Follows the signed-in user's collection uploads while SPHERE adds their
 * pricings, whatever page they are on: it reads the ones in progress when
 * they sign in (or reload), asks each one where it stands every couple of
 * seconds, and keeps those that end, so the indicator can report them.
 */
export function CollectionImportsProvider({ children }: { children: React.ReactNode }) {
  const { authUser } = useAuth();
  const api = useCollectionImportsApi();
  const apiRef = useRef(api);
  apiRef.current = api;

  const username = authUser.isAuthenticated ? authUser.user?.username ?? null : null;
  const [imports, setImports] = useState<CollectionImport[]>([]);
  const importsRef = useRef<CollectionImport[]>([]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const listeners = useRef(new Map<string, Set<(job: CollectionImport) => void>>());
  const session = useRef(0);

  const commit = useCallback((next: CollectionImport[]) => {
    importsRef.current = next;
    setImports(next);
  }, []);

  const publish = useCallback((fresh: CollectionImport[]) => {
    if (fresh.length === 0) return;
    commit(mergeImports(importsRef.current, fresh));
    for (const job of fresh) {
      for (const listener of [...(listeners.current.get(job.id) ?? [])]) listener(job);
    }
  }, [commit]);

  useEffect(() => {
    const seq = ++session.current;
    commit([]);
    setHidden(new Set());
    if (!username) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      const hiddenPage = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      timer = setTimeout(tick, hiddenPage ? IMPORT_POLL_HIDDEN_MS : IMPORT_POLL_MS);
    };
    const tick = async () => {
      const active = importsRef.current.filter(isImportActive);
      if (active.length > 0) {
        const reads = await Promise.all(active.map(job =>
          apiRef.current.getCollectionImport(job.id).then(
            fresh => ({ id: job.id, fresh }),
            (error: { status?: number }) => ({ id: job.id, fresh: null, gone: error?.status === 404 })
          )
        ));
        if (seq !== session.current) return;
        publish(reads.flatMap(read => (read.fresh ? [read.fresh] : [])));
        const gone = new Set(reads.filter(read => 'gone' in read && read.gone).map(read => read.id));
        if (gone.size > 0) commit(importsRef.current.filter(job => !gone.has(job.id)));
      }
      if (seq === session.current) schedule();
    };

    apiRef.current
      .listCollectionImports({ active: true })
      .then(active => {
        if (seq === session.current) publish(active);
      })
      .catch(() => {
        // Without the list, only uploads made in this page are followed.
      })
      .finally(() => {
        if (seq === session.current) schedule();
      });

    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [username, commit, publish]);

  const track = useCallback((job: CollectionImport) => publish([job]), [publish]);

  const follow = useCallback<CollectionImportsContextValue['follow']>((job, onUpdate) => {
    let listener: ((job: CollectionImport) => void) | null = null;
    const cancel = () => {
      if (listener) listeners.current.get(job.id)?.delete(listener);
      listener = null;
    };
    const done = new Promise<CollectionImport>(resolve => {
      listener = current => {
        onUpdate?.(current);
        if (!isImportActive(current)) {
          cancel();
          resolve(current);
        }
      };
      const set = listeners.current.get(job.id) ?? new Set();
      set.add(listener);
      listeners.current.set(job.id, set);
    });
    publish([job]);
    return { done, cancel };
  }, [publish]);

  const forCollection = useCallback(
    (collectionId: string | undefined) => (collectionId ? imports.find(job => job.collection?.id === collectionId) : undefined),
    [imports]
  );

  const hide = useCallback((importId: string) => {
    setHidden(previous => new Set(previous).add(importId));
  }, []);

  const shown = useMemo(() => imports.filter(job => !hidden.has(job.id)), [imports, hidden]);

  const value = useMemo(
    () => ({ imports: shown, track, follow, forCollection, hide }),
    [shown, track, follow, forCollection, hide]
  );

  return <CollectionImportsContext.Provider value={value}>{children}</CollectionImportsContext.Provider>;
}
