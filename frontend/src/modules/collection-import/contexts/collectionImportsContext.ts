import { createContext } from 'react';
import type { CollectionImport } from '../types';

export interface CollectionImportsContextValue {
  /** The signed-in user's uploads this page follows: in progress, and those that ended while followed. */
  imports: CollectionImport[];
  /** Starts following an upload, e.g. one just made in this page. */
  track: (job: CollectionImport) => void;
  /**
   * Resolves with the upload once it ends (done or failed), calling `onUpdate`
   * with every read meanwhile. `cancel` stops listening; the upload goes on.
   */
  follow: (job: CollectionImport, onUpdate?: (job: CollectionImport) => void) => { done: Promise<CollectionImport>; cancel: () => void };
  /** The newest upload of a collection this page follows. */
  forCollection: (collectionId: string | undefined) => CollectionImport | undefined;
  /** Takes an upload that ended out of the indicator (its report stays on the collection's page). */
  hide: (importId: string) => void;
}

export const CollectionImportsContext = createContext<CollectionImportsContextValue | null>(null);
