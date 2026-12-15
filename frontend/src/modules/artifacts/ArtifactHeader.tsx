import SphereSelect from '../core/components/SphereSelect';
import { formatDistanceToNow, parseISO } from 'date-fns';
import { useNavigate } from 'react-router-dom';
import type { ReactNode } from 'react';
type Release = { id: string; version: string; createdAt: string };
export function ArtifactHeader({
  name,
  orgDisplayName,
  orgPath,
  collectionName,
  collectionPath,
  versionLabel,
  versions,
  currentVersion,
  onVersion,
  isFollowing,
  isTogglingFollow,
  handleToggleFollow,
  onFork,
  badge,
  titleAction,
  origin,
  children,
}: {
  name: string;
  orgDisplayName?: string | null;
  orgPath: string;
  collectionName?: string;
  collectionPath?: string;
  versionLabel: string;
  versions: Release[];
  currentVersion?: Release | null;
  onVersion: (id: string) => void;
  isFollowing: boolean | null;
  isTogglingFollow?: boolean;
  handleToggleFollow: () => void;
  onFork?: () => void;
  badge?: ReactNode;
  /** Drawn next to the title, e.g. the favorite star of a pricing. */
  titleAction?: ReactNode;
  origin?: ReactNode;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  return (
    <>
      {' '}
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-tp-steel">
        <button
          type="button"
          onClick={() => navigate(orgPath)}
          className="cursor-pointer hover:text-tp-ink"
        >
          {orgDisplayName || 'Organization'}
        </button>
        <span>/</span>
        {collectionPath && (
          <>
            <button
              type="button"
              onClick={() => navigate(collectionPath)}
              className="cursor-pointer hover:text-tp-ink"
            >
              {collectionName || 'Collection'}
            </button>
            <span>/</span>
          </>
        )}
        <span className="text-tp-ink break-all">{name}</span>
        {badge}
      </div>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 break-words">
          {titleAction ? (
            <div className="flex items-center gap-1.5">
              <h1 className="min-w-0 font-display text-2xl font-normal text-tp-ink">{name}</h1>
              {titleAction}
            </div>
          ) : (
            <h1 className="font-display text-2xl font-normal text-tp-ink">{name}</h1>
          )}
          {currentVersion && (
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-tp-steel">
              {versions.length > 1 ? (
                <SphereSelect
                  aria-label={versionLabel}
                  value={currentVersion.id}
                  onValueChange={choice => onVersion(choice)}
                  className="h-7 max-w-full cursor-pointer rounded-lg border border-tp-input-border bg-tp-input-bg px-2 text-xs font-medium text-tp-ink focus:border-tp-primary focus:outline-none"
                >
                  {versions.map(v => (
                    <option key={v.id} value={v.id}>
                      {v.version}
                    </option>
                  ))}
                </SphereSelect>
              ) : (
                <span className="rounded-lg border border-tp-input-border bg-tp-input-bg px-2 py-1 text-xs font-medium text-tp-ink">
                  {currentVersion.version}
                </span>
              )}
              <span>· Updated {formatDistanceToNow(parseISO(currentVersion.createdAt))} ago</span>
            </div>
          )}
          {origin}
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          {' '}
          {isFollowing !== null && (
            <button
              type="button"
              onClick={handleToggleFollow}
              disabled={isTogglingFollow}
              aria-pressed={isFollowing}
              title={
                isFollowing
                  ? 'Stop getting notified of new versions'
                  : 'Get notified when a new version is published'
              }
              className={`flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs transition-colors focus:border-tp-primary focus:outline-none disabled:cursor-wait disabled:opacity-60 ${
                isFollowing
                  ? 'border-tp-primary bg-tp-primary/10 text-tp-ink hover:bg-tp-primary/15'
                  : 'border-tp-input-border bg-tp-input-bg text-tp-ink hover:bg-tp-surface'
              }`}
            >
              <svg
                className="h-3.5 w-3.5"
                fill={isFollowing ? 'currentColor' : 'none'}
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0"
                />
              </svg>
              {isFollowing ? 'Following' : 'Follow'}
            </button>
          )}
          {onFork && currentVersion && (
            <button
              type="button"
              onClick={onFork}
              className="flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-tp-input-border bg-tp-input-bg px-3 text-xs text-tp-ink transition-colors hover:bg-tp-surface focus:border-tp-primary focus:outline-none"
            >
              <svg
                className="h-3.5 w-3.5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M8.25 6.75a2.25 2.25 0 100-4.5 2.25 2.25 0 000 4.5zm0 0v3.75m0 0a2.25 2.25 0 102.25 2.25M8.25 10.5a2.25 2.25 0 002.25 2.25m6-9v3.75m0 0a2.25 2.25 0 11-2.25 2.25m2.25-2.25a2.25 2.25 0 00-2.25 2.25m0 0v5.25a2.25 2.25 0 01-2.25 2.25h-1.5"
                />
              </svg>
              Fork
            </button>
          )}
          {children}
        </div>
      </div>
    </>
  );
}
