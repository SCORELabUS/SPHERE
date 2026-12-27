import { useEffect, useRef, useState } from 'react';
import { FiChevronRight } from 'react-icons/fi';
import { useAuth } from '../../../auth/hooks/useAuth';
import { usePricingCollectionsApi } from '../../../profile/api/pricingCollectionsApi';
import { useCollectionImportsApi } from '../../api/collectionImportsApi';
import { useCollectionImports } from '../../hooks/useCollectionImports';
import type { CollectionImport, CollectionImporting } from '../../types';
import {
  IMPORT_POLL_MS,
  collectionProgress,
  importSummary,
  isImportActive,
  progressText,
  readDismissed,
  writeDismissed,
} from '../../utils/collection-import';
import { ImportProgressBar, ImportStateIcon } from '../collection-import-indicator';

interface Props {
  organizationId: string;
  collection: { id: string; slug: string; name: string; importing?: CollectionImporting | null };
  /** Whether the viewer may delete the collection (offered next to a report with errors). */
  canDelete: boolean;
  /** Deletes the collection and its pricings, after asking. */
  onDelete: () => void;
  /** The pricings of the ZIP finished arriving: the page reads them again. */
  onFinished: () => void;
}

const storage = () => (typeof window === 'undefined' ? undefined : window.localStorage);

/**
 * On a collection's page: while the pricings of its ZIP are being added, how
 * far SPHERE has gone; once its uploader's upload ended with files left out (or
 * stopped), which files and why, until they dismiss it.
 */
export default function CollectionImportStatus({ organizationId, collection, canDelete, onDelete, onFinished }: Props) {
  const { authUser } = useAuth();
  const { forCollection } = useCollectionImports();
  const { listCollectionImports } = useCollectionImportsApi();
  const { getCollectionByOrganizationAndSlug } = usePricingCollectionsApi();
  const live = forCollection(collection.id);
  const [importing, setImporting] = useState<CollectionImporting | null>(collection.importing ?? null);
  const [report, setReport] = useState<CollectionImport | null>(null);
  const [dismissed, setDismissed] = useState(() => readDismissed(storage()));
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;
  const readerRef = useRef({ listCollectionImports, getCollectionByOrganizationAndSlug });
  readerRef.current = { listCollectionImports, getCollectionByOrganizationAndSlug };

  useEffect(() => setImporting(collection.importing ?? null), [collection.importing]);

  const progress = collectionProgress(importing, live);
  const inProgress = progress !== null;

  // Without its uploader's upload to follow (another member, or before it is known), the collection tells.
  useEffect(() => {
    if (!importing || live) return;
    let stopped = false;
    const timer = setInterval(() => {
      readerRef.current
        .getCollectionByOrganizationAndSlug(organizationId, collection.slug)
        .then((fresh: { importing?: CollectionImporting }) => {
          if (!stopped) setImporting(fresh.importing ?? null);
        })
        .catch(() => undefined);
    }, IMPORT_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [importing, live, organizationId, collection.slug]);

  // Once the pricings stop arriving, the page reads them again, once.
  const wasInProgress = useRef(inProgress);
  useEffect(() => {
    if (wasInProgress.current && !inProgress) onFinishedRef.current();
    wasInProgress.current = inProgress;
  }, [inProgress]);

  // The uploader's own report: the latest upload of this collection, once it ended.
  const signedIn = authUser.isAuthenticated;
  useEffect(() => {
    if (!signedIn || inProgress) return;
    let stopped = false;
    readerRef.current
      .listCollectionImports({ collectionId: collection.id })
      .then(imports => {
        if (!stopped) setReport(imports.find(job => !isImportActive(job)) ?? null);
      })
      .catch(() => undefined);
    return () => {
      stopped = true;
    };
  }, [signedIn, inProgress, collection.id, live?.status]);

  if (progress) {
    return (
      <section
        aria-label="Pricings being added"
        className="mb-6 rounded-xl border border-tp-beige-deep bg-tp-surface-cream-soft px-4 py-3.5"
      >
        <div className="flex items-center gap-3">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center" aria-hidden="true">
            <span className="h-5 w-5 rounded-full border-2 border-tp-primary/25 border-t-tp-primary motion-safe:animate-spin" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-tp-ink">Adding the pricings of the ZIP</p>
            <p className="text-xs text-tp-steel" role="status" aria-live="polite">
              {progressText(progress)} processed. The list below is updated when SPHERE finishes; you can leave this page meanwhile.
            </p>
          </div>
        </div>
        <div className="mt-3">
          <ImportProgressBar processed={progress.processed} total={progress.total} label="Pricings of the ZIP processed" />
        </div>
      </section>
    );
  }

  const failed = report?.status === 'failed';
  if (!report || dismissed.has(report.id) || (!failed && report.pricingsWithErrors.length === 0)) return null;

  const dismiss = () => {
    const next = new Set(dismissed).add(report.id);
    writeDismissed(storage(), next);
    setDismissed(next);
  };
  const files = report.pricingsWithErrors;
  const tone = failed
    ? 'border-tp-severity-error-border bg-tp-severity-error-bg'
    : 'border-tp-severity-warning-border bg-tp-severity-warning-bg';

  return (
    <section aria-label="Collection upload report" className={`mb-6 rounded-xl border px-4 py-3.5 ${tone}`} data-import={report.id}>
      <div className="flex items-start gap-3">
        <ImportStateIcon job={report} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-tp-ink">
            {failed
              ? 'The upload of this collection stopped'
              : `${files.length} ${files.length === 1 ? 'file' : 'files'} of the ZIP could not be added`}
          </p>
          <p className="mt-0.5 text-xs leading-5 text-tp-slate">
            {importSummary(report)}
            {files.length > 0 &&
              ` Fix ${files.length === 1 ? 'it' : 'them'} and add ${files.length === 1 ? 'it' : 'them'} to the collection, or delete the collection and upload the ZIP again.`}
          </p>
          {files.length > 0 && (
            <details className="group mt-2" open={files.length <= 5}>
              <summary className="flex min-h-7 cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-tp-ink [&::-webkit-details-marker]:hidden">
                <FiChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-90" />
                Files not added
                <span className="ml-1 text-tp-slate">({files.length})</span>
              </summary>
              <ul className="mt-1 max-h-72 space-y-1.5 overflow-y-auto border-t border-tp-hairline pt-2 text-xs leading-5">
                {files.map(file => (
                  <li key={file.name} className="break-words">
                    <span className="font-mono text-[11px] font-medium text-tp-ink">{file.name}</span>
                    <span className="text-tp-slate">: {file.error}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {canDelete && (
              <button
                type="button"
                onClick={onDelete}
                className="cursor-pointer rounded-lg border border-tp-hairline-strong bg-tp-canvas px-3 py-1.5 text-xs font-medium text-tp-severity-error transition-colors hover:bg-tp-cream-light"
              >
                Delete collection
              </button>
            )}
            <button
              type="button"
              onClick={dismiss}
              className="cursor-pointer rounded-lg border border-tp-hairline-strong bg-tp-canvas px-3 py-1.5 text-xs font-medium text-tp-ink transition-colors hover:bg-tp-cream-light"
            >
              Dismiss
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
