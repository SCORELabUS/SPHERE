/**
 * A collection uploaded as a ZIP whose pricings SPHERE adds in the background
 * (`CollectionImportService`): one document in `collectionImports` each.
 */
export const COLLECTION_IMPORT_STATUSES = ['pending', 'processing', 'done', 'failed'] as const;
export type CollectionImportStatus = (typeof COLLECTION_IMPORT_STATUSES)[number];

/** The statuses of an import that has not finished yet. */
export const ACTIVE_COLLECTION_IMPORT_STATUSES: CollectionImportStatus[] = ['pending', 'processing'];

export type CollectionImportFileStatus = 'pending' | 'done' | 'failed';

/** A file of the ZIP and what became of it. */
export interface CollectionImportFile {
  /** `<folder>/<file>` inside the ZIP, as the upload checklist shows it. */
  name: string;
  /** The stored path of the extracted file (`static/collections/...`), as pricings store `yaml`. */
  yaml: string;
  status: CollectionImportFileStatus;
  error?: string;
}

export interface CollectionImportError {
  name: string;
  error: string;
}

/** How an import is shown to its owner (`GET /collection-imports/:id`). */
export interface CollectionImportView {
  id: string;
  status: CollectionImportStatus;
  organizationId: string;
  collection: { id: string; name: string; slug: string } | null;
  /** Pricing files in the ZIP, and how many have been handled (added or failed). */
  total: number;
  processed: number;
  added: number;
  /** The files that could not be added, and Markdown files that could not be imported. */
  pricingsWithErrors: CollectionImportError[];
  /** Why the import stopped, when it failed as a whole. */
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

/** The progress a collection shows while its pricings are being added. */
export interface CollectionImporting {
  importId: string;
  processed: number;
  total: number;
}

/** Limits of collection imports, read from the environment (see AGENTS.md, "Background collection uploads"). */
export interface CollectionImportSettings {
  /** Imports processed at the same time in the whole server (each one file after another). */
  concurrency: number;
  /** Unfinished imports a user may have. */
  maxActivePerUser: number;
  /** Unfinished imports of everyone together. */
  maxQueued: number;
  /** Pricing files a ZIP may hold. */
  maxFiles: number;
  /** Bytes the pricing files of a ZIP may take once extracted. */
  maxExtractedBytes: number;
  /** How long one file may take to be read and analysed. */
  fileTimeoutMs: number;
  /** Starts of an import (the first, each restart of the API and each retry after an error) before it fails. */
  maxAttempts: number;
  /** How long an import that stopped on an error (e.g. the database connection dropped) waits before it goes on. */
  retryDelayMs: number;
  /** How long a finished import is kept, so its report can still be read. */
  retentionMs: number;
}

function positive(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

export function collectionImportSettings(): CollectionImportSettings {
  return {
    concurrency: positive('COLLECTION_IMPORT_CONCURRENCY', 1),
    maxActivePerUser: positive('COLLECTION_IMPORT_MAX_ACTIVE_PER_USER', 2),
    maxQueued: positive('COLLECTION_IMPORT_MAX_QUEUED', 20),
    maxFiles: positive('COLLECTION_IMPORT_MAX_FILES', 500),
    maxExtractedBytes: positive('COLLECTION_IMPORT_MAX_EXTRACTED_MB', 50) * 1024 * 1024,
    fileTimeoutMs: positive('COLLECTION_IMPORT_FILE_TIMEOUT_SECONDS', 120) * 1000,
    maxAttempts: positive('COLLECTION_IMPORT_MAX_ATTEMPTS', 3),
    retryDelayMs: positive('COLLECTION_IMPORT_RETRY_SECONDS', 5) * 1000,
    retentionMs: positive('COLLECTION_IMPORT_RETENTION_DAYS', 30) * 24 * 60 * 60 * 1000,
  };
}
