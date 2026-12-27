import { useContext } from 'react';
import { CollectionImportsContext, type CollectionImportsContextValue } from '../contexts/collectionImportsContext';

const NOTHING_FOLLOWED: CollectionImportsContextValue = {
  imports: [],
  track: () => undefined,
  follow: job => ({ done: Promise.resolve(job), cancel: () => undefined }),
  forCollection: () => undefined,
  hide: () => undefined,
};

/** The collection uploads this page follows; outside `CollectionImportsProvider`, none. */
export function useCollectionImports(): CollectionImportsContextValue {
  return useContext(CollectionImportsContext) ?? NOTHING_FOLLOWED;
}
