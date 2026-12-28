/** A file of the ZIP that could not be added, with why. */
export interface CollectionImportError {
  name: string;
  error: string;
}

export type CollectionImportStatus = 'pending' | 'processing' | 'done' | 'failed';

/**
 * A collection uploaded as a ZIP whose pricings SPHERE adds in the background
 * (`/collection-imports` in the API).
 */
export interface CollectionImport {
  id: string;
  status: CollectionImportStatus;
  organizationId: string;
  /** Null once the collection was deleted. */
  collection: { id: string; name: string; slug: string } | null;
  total: number;
  processed: number;
  added: number;
  pricingsWithErrors: CollectionImportError[];
  /** Why it stopped, when it failed. */
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

/** What a collection carries while the pricings of its ZIP are being added. */
export interface CollectionImporting {
  importId: string;
  processed: number;
  total: number;
}
