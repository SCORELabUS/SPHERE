import type { CollectionImport, CollectionImporting } from '../types.ts';

/** How often an upload in progress is asked where it stands. */
export const IMPORT_POLL_MS = 2000;
/** How often a page that is not in front asks. */
export const IMPORT_POLL_HIDDEN_MS = 15000;

export const isImportActive = (job: Pick<CollectionImport, 'status'>) =>
  job.status === 'pending' || job.status === 'processing';

/** 0 to 100, for a progress bar. An empty ZIP counts as finished. */
export function importPercent(progress: { processed: number; total: number }): number {
  if (progress.total <= 0) return 100;
  return Math.max(0, Math.min(100, Math.round((progress.processed / progress.total) * 100)));
}

const plural = (count: number, singular: string, many: string) => `${count} ${count === 1 ? singular : many}`;

/** "31 of 167 pricings", for progress shown in a line. */
export function progressText(progress: { processed: number; total: number }): string {
  return `${progress.processed} of ${plural(progress.total, 'pricing', 'pricings')}`;
}

/** The one-line state of an upload, as the indicator and the collection page say it. */
export function importHeadline(job: CollectionImport): string {
  if (job.status === 'pending') return 'Waiting for its turn';
  if (job.status === 'processing') return `Adding pricings · ${progressText(job)}`;
  if (job.status === 'failed') return 'Upload stopped';
  return job.pricingsWithErrors.length > 0 ? 'Uploaded with errors' : 'Uploaded';
}

/** What an upload that ended added, and what it left out. */
export function importSummary(job: CollectionImport): string {
  const added = `${job.added} of ${plural(job.total, 'pricing was', 'pricings were')} added.`;
  const left = job.pricingsWithErrors.length;
  if (job.status === 'failed') return `${job.error ?? 'The upload stopped.'} ${added}`.trim();
  return left > 0 ? `${added} ${plural(left, 'file', 'files')} could not be added.` : `Every pricing of the ZIP was added.`;
}

/** The progress a collection shows, from its upload when it is followed live, else from the collection. */
export function collectionProgress(
  importing: CollectionImporting | null | undefined,
  live: CollectionImport | undefined
): { processed: number; total: number } | null {
  if (live && isImportActive(live)) return { processed: live.processed, total: live.total };
  if (live) return null;
  return importing ? { processed: importing.processed, total: importing.total } : null;
}

/** Merges a fresh read into what is known, newest first, keeping the uploads followed. */
export function mergeImports(known: CollectionImport[], fresh: CollectionImport[]): CollectionImport[] {
  const byId = new Map(known.map(job => [job.id, job]));
  for (const job of fresh) byId.set(job.id, job);
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

const DISMISSED_KEY = 'sphere.collectionImports.dismissed';
const MAX_DISMISSED = 100;

/** Uploads whose report the user closed, kept in this browser. */
export function readDismissed(storage: Pick<Storage, 'getItem'> | undefined): Set<string> {
  try {
    const raw = storage?.getItem(DISMISSED_KEY);
    const ids = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

export function writeDismissed(storage: Pick<Storage, 'setItem'> | undefined, ids: Set<string>) {
  try {
    storage?.setItem(DISMISSED_KEY, JSON.stringify([...ids].slice(-MAX_DISMISSED)));
  } catch {
    // Private mode or a full storage: the report shows again next time.
  }
}
