import { Link } from 'react-router-dom';
import { FiAlertTriangle, FiCheck, FiX } from 'react-icons/fi';
import { useCollectionImports } from '../../hooks/useCollectionImports';
import type { CollectionImport } from '../../types';
import { importHeadline, importPercent, importSummary, isImportActive } from '../../utils/collection-import';

const MAX_SHOWN = 3;

export function ImportStateIcon({ job }: { job: CollectionImport }) {
  if (isImportActive(job)) {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center" aria-hidden="true">
        <span className="h-5 w-5 rounded-full border-2 border-tp-primary/25 border-t-tp-primary motion-safe:animate-spin" />
      </span>
    );
  }
  const failed = job.status === 'failed';
  const warning = !failed && job.pricingsWithErrors.length > 0;
  const tone = failed ? 'bg-tp-severity-error' : warning ? 'bg-tp-severity-warning' : 'bg-tp-severity-success';
  const Icon = failed ? FiX : warning ? FiAlertTriangle : FiCheck;
  return (
    <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-tp-canvas ${tone}`} aria-hidden="true">
      <Icon className="h-3.5 w-3.5" strokeWidth={3} />
    </span>
  );
}

export function ImportProgressBar({ processed, total, label }: { processed: number; total: number; label: string }) {
  return (
    <div
      className="h-1.5 overflow-hidden rounded-full bg-tp-hairline-soft"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={processed}
    >
      <div
        className="h-full rounded-full bg-tp-primary transition-[width] duration-500 ease-out"
        style={{ width: `${importPercent({ processed, total })}%` }}
      />
    </div>
  );
}

function ImportRow({ job, onHide }: { job: CollectionImport; onHide: () => void }) {
  const active = isImportActive(job);
  const name = job.collection?.name ?? 'Deleted collection';
  const link = job.collection ? `/collections/${job.organizationId}/${job.collection.slug}` : null;
  return (
    <li className="flex gap-3 px-3.5 py-3" data-import={job.id} data-status={job.status}>
      <ImportStateIcon job={job} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-tp-ink" title={name}>{name}</p>
            <p className="text-xs text-tp-steel">{importHeadline(job)}</p>
          </div>
          <button
            type="button"
            onClick={onHide}
            aria-label={active ? `Hide the progress of ${name}` : `Dismiss the upload of ${name}`}
            className="-mr-1.5 -mt-1 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-tp-muted transition-colors hover:bg-tp-surface hover:text-tp-ink"
          >
            <FiX className="h-4 w-4" />
          </button>
        </div>
        {active ? (
          <div className="mt-2">
            <ImportProgressBar processed={job.processed} total={job.total} label={`Pricings of ${name} added`} />
          </div>
        ) : (
          <p className="mt-1 text-xs leading-5 text-tp-slate">{importSummary(job)}</p>
        )}
        {link && (
          <Link
            to={link}
            className="mt-1.5 inline-block cursor-pointer text-xs font-medium text-tp-primary underline-offset-2 hover:underline"
          >
            {!active && job.pricingsWithErrors.length > 0 ? 'View report' : 'Open collection'}
          </Link>
        )}
      </div>
    </li>
  );
}

/**
 * The collection uploads in progress, wherever the user is in SPHERE, and the
 * ones that ended while they browsed, until dismissed. It sits bottom left,
 * clear of ORBIT's button and the toasts on the right.
 */
export default function CollectionImportIndicator() {
  const { imports, hide } = useCollectionImports();
  if (imports.length === 0) return null;

  const shown = imports.slice(0, MAX_SHOWN);
  const more = imports.length - shown.length;
  const active = imports.filter(isImportActive).length;

  return (
    <section
      aria-label="Collection uploads"
      className="fixed bottom-4 left-4 z-40 w-[min(21rem,calc(100vw-6.5rem))] overflow-hidden rounded-xl border border-tp-hairline bg-tp-canvas shadow-elevation-4"
    >
      <h2 className="sr-only">Collection uploads</h2>
      <p className="sr-only" role="status" aria-live="polite">
        {active > 0 ? `${active} collection ${active === 1 ? 'upload' : 'uploads'} in progress` : 'Collection uploads finished'}
      </p>
      <ul className="divide-y divide-tp-hairline-soft">
        {shown.map(job => (
          <ImportRow key={job.id} job={job} onHide={() => hide(job.id)} />
        ))}
      </ul>
      {more > 0 && (
        <p className="border-t border-tp-hairline-soft bg-tp-surface px-3.5 py-2 text-xs text-tp-steel">
          {more} more {more === 1 ? 'upload' : 'uploads'}
        </p>
      )}
    </section>
  );
}
