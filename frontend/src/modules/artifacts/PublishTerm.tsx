import { useState, useEffect, useRef } from 'react';
import { FiArrowUpRight, FiFileText } from 'react-icons/fi';
import { toDatetimeLocalValue } from '../pricing-editor/utils/publish-metadata';
import customConfirm from '../core/utils/custom-confirm';
import {
  PublishDialog,
  VersionDetails,
  VisibilityPicker,
  versionChoices,
  type Visibility,
} from './Publication';
import type { Term, Version } from './api';

export default function PublishTerm({
  term,
  source,
  content,
  onClose,
  onPublish,
}: {
  term: Term;
  source: Version;
  content: string;
  onClose: () => void;
  onPublish: (input: Record<string, unknown>) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState<Visibility>(source.private ? 'Private' : 'Public');
  const [date, setDate] = useState(() => toDatetimeLocalValue(new Date()));
  const [edited, setEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const section = useRef<HTMLDivElement>(null);
  const latest = term.versions[0];
  const version = name.trim();
  const versionError = term.versions.some(v => v.version === version)
    ? `Version "${version}" already exists in ${term.name}.`
    : version && (!/^[\w.-]{1,64}$/.test(version) || /^\.+$/.test(version))
      ? 'Use up to 64 letters, numbers, dots, underscores or hyphens.'
      : '';
  const release = edited ? new Date(date) : null;
  const dateError =
    release &&
    (!Number.isFinite(+release) || +release > Date.now() || toDatetimeLocalValue(release) !== date)
      ? 'Choose a valid local date and time up to now.'
      : '';
  const older = release && +release < Date.parse(latest.createdAt);
  const disabled = busy || !version || !!versionError || !!dateError;

  useEffect(() => {
    const last = document.activeElement;
    section.current?.querySelector('input')?.focus();
    return () => {
      if (last instanceof HTMLElement) last.focus();
    };
  }, []);
  const close = () => {
    if (!busy) onClose();
  };
  async function publish() {
    if (disabled) return;
    setBusy(true);
    setError('');
    try {
      if (older) {
        try {
          await customConfirm(
            `This release predates ${latest.version} (${new Date(latest.createdAt).toLocaleString()}). Version ${latest.version} will remain the latest. Publish anyway?`,
            { confirmLabel: 'Publish anyway', cancelLabel: 'Go back' }
          );
        } catch {
          return;
        }
      }
      await onPublish({
        version,
        private: visibility === 'Private',
        content,
        ...(release ? { createdAt: release.toISOString() } : {}),
      });
    } catch (e) {
      setError((e as Error).message || 'Could not publish the version.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <PublishDialog name={term.name} version={'from ' + source.version} onClose={close}>
      <div
        ref={section}
        className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6 sm:py-5"
        onKeyDown={e => {
          if (e.key === 'Escape') close();
        }}
      >
        <div className="space-y-5">
          <div className="flex items-center gap-3 rounded-xl border border-tp-hairline px-4 py-3">
            <FiFileText className="shrink-0 text-tp-primary" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-tp-ink">{term.name}</p>
              <p className="break-words text-xs text-tp-steel">
                {[term.organizationName, term.collection?.name, 'Latest version ' + latest.version]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          </div>
          <VisibilityPicker
            value={visibility}
            onChange={setVisibility}
            choices={versionChoices(term.unlisted)}
          />
          <VersionDetails
            versionName={name}
            onVersionNameChange={setName}
            versionDetected={false}
            baseVersion={source.version}
            versionError={versionError}
            releaseAt={date}
            onReleaseAtChange={value => {
              setDate(value);
              setEdited(true);
            }}
            releaseAtEdited={edited}
            releaseError={dateError}
          />
          {older && (
            <p className="text-xs text-amber-700">
              This release will appear before {latest.version} in the history.
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700"
            >
              {error}
            </p>
          )}
        </div>
      </div>
      <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-tp-hairline bg-tp-surface px-5 py-3 sm:px-6">
        <button
          type="button"
          onClick={close}
          disabled={busy}
          className="cursor-pointer rounded-lg px-4 py-2 text-sm font-medium text-tp-slate hover:bg-tp-canvas"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={publish}
          disabled={disabled}
          className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-tp-primary px-4 py-2 text-sm font-semibold text-tp-on-primary hover:bg-tp-primary-hover disabled:cursor-not-allowed disabled:opacity-45"
        >
          {busy ? 'Publishing…' : 'Publish version'}
          <FiArrowUpRight />
        </button>
      </footer>
    </PublishDialog>
  );
}
