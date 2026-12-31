import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { FiAlertTriangle, FiCheck, FiChevronRight, FiMinus, FiX } from 'react-icons/fi';
import type { UploadChecklist } from '../../hooks/useUploadChecklist';
import type { Check, CheckGroup, CheckStatus } from '../../utils/upload-checks';
import type { ChecklistPhase } from '../../utils/upload-checklist-run';

const GROUP_TITLES: Record<CheckGroup, string> = {
  file: 'Checked in your browser',
  sphere: 'Checked by SPHERE',
};

const STATUS_TEXT: Record<CheckStatus, string> = {
  pending: 'Waiting',
  running: 'Checking…',
  passed: 'Passed',
  failed: 'Failed',
  warning: 'Needs attention',
  skipped: 'Not run',
};

const SETTLED: CheckStatus[] = ['passed', 'failed', 'warning', 'skipped'];

function StatusIcon({ status, size = 'sm' }: { status: CheckStatus; size?: 'sm' | 'lg' }) {
  const box = size === 'lg' ? 'h-9 w-9 rounded-lg' : 'h-5 w-5 rounded-full';
  const glyph = size === 'lg' ? 'h-[18px] w-[18px]' : 'h-3 w-3';
  switch (status) {
    case 'running':
      return (
        <span className={`flex shrink-0 items-center justify-center ${box}`} aria-hidden="true">
          <span
            className={`${size === 'lg' ? 'h-7 w-7 border-[3px]' : 'h-4 w-4 border-2'} rounded-full border-tp-primary/25 border-t-tp-primary motion-safe:animate-spin`}
          />
        </span>
      );
    case 'passed':
      return (
        <span className={`flex shrink-0 items-center justify-center bg-tp-severity-success text-tp-canvas ${box}`} aria-hidden="true">
          <FiCheck className={glyph} strokeWidth={3.5} />
        </span>
      );
    case 'failed':
      return (
        <span className={`flex shrink-0 items-center justify-center bg-tp-severity-error text-tp-canvas ${box}`} aria-hidden="true">
          <FiX className={glyph} strokeWidth={3.5} />
        </span>
      );
    case 'warning':
      return (
        <span className={`flex shrink-0 items-center justify-center bg-tp-severity-warning text-tp-canvas ${box}`} aria-hidden="true">
          <FiAlertTriangle className={glyph} strokeWidth={3} />
        </span>
      );
    case 'skipped':
      return (
        <span className={`flex shrink-0 items-center justify-center border border-dashed border-tp-hairline-strong text-tp-muted ${box}`} aria-hidden="true">
          <FiMinus className={glyph} strokeWidth={3} />
        </span>
      );
    default:
      return <span className={`shrink-0 border-2 border-tp-hairline-strong ${box}`} aria-hidden="true" />;
  }
}

const PHASE_ICON: Record<ChecklistPhase, CheckStatus> = {
  running: 'running',
  attention: 'warning',
  passed: 'passed',
  failed: 'failed',
  cancelled: 'skipped',
};

const PROGRESS_COLOR: Record<ChecklistPhase, string> = {
  running: 'bg-tp-primary',
  attention: 'bg-tp-severity-warning',
  passed: 'bg-tp-severity-success',
  failed: 'bg-tp-severity-error',
  cancelled: 'bg-tp-muted',
};

function CheckMessage({ check }: { check: Check }) {
  if (!check.message && !check.items?.length) return null;
  const inferred = check.id === 'enforceability' && check.status === 'passed';
  const tone = inferred
    ? 'border-tp-hairline bg-tp-canvas'
    : check.status === 'failed'
      ? 'border-tp-severity-error-border bg-tp-severity-error-bg'
      : 'border-tp-severity-warning-border bg-tp-severity-warning-bg';
  // A YAML error points at the line with a snippet that only lines up in monospace.
  const snippet = !!check.message && check.message.includes('\n');
  const items = check.items ?? [];
  const compact = inferred || items.length > 4 || items.some(item => (item.message?.length ?? 0) > 240);
  const itemKind = inferred ? 'rule' : check.id === 'pricings' ? 'file' : 'issue';
  const itemCount = `${items.length} ${itemKind}${items.length === 1 ? '' : 's'}`;
  const list = items.length > 0 && (
    <ul className="space-y-1">
      {items.map(item => (
        <li key={item.name} className="break-words">
          <span className="font-mono text-[11px] font-medium">{item.name}</span>
          {item.message &&
            (item.message.includes('\n') ? (
              <span className="mt-0.5 block whitespace-pre-wrap font-mono text-[11px] leading-[1.45] text-tp-slate">
                {item.message}
              </span>
            ) : (
              <span className="text-tp-slate">: {item.message}</span>
            ))}
        </li>
      ))}
    </ul>
  );
  return (
    <div className={`mt-1.5 rounded-md border px-3 py-2 text-xs leading-5 text-tp-ink ${tone}`}>
      {check.message && (
        <p className={`whitespace-pre-wrap break-words ${snippet ? 'font-mono text-[11px] leading-[1.45]' : ''}`}>
          {check.message}
        </p>
      )}
      {compact ? (
        <details className={`group ${check.message ? 'mt-1' : ''}`}>
          <summary className="flex min-h-7 cursor-pointer list-none items-center gap-1.5 rounded-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tp-primary [&::-webkit-details-marker]:hidden">
            <FiChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-90" />
            <span>{inferred ? 'Inferred by SPACE 1.10+' : 'Details'}</span>
            <span className="ml-auto text-tp-slate">{itemCount}</span>
          </summary>
          <div className="mt-1 border-t border-tp-hairline pt-2">{list}</div>
        </details>
      ) : list && <div className={check.message ? 'mt-1.5' : undefined}>{list}</div>}
    </div>
  );
}

function CheckProgress({ label, done, total }: { label: string; done: number; total: number }) {
  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return (
    <div
      className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-tp-hairline-soft"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
    >
      <div className="h-full rounded-full bg-tp-primary transition-[width] duration-500 ease-out" style={{ width: `${percent}%` }} />
    </div>
  );
}

function CheckRow({ check }: { check: Check }) {
  const quiet = check.status === 'pending' || check.status === 'skipped';
  const progress = check.status === 'running' ? check.progress : undefined;
  const aside = progress
    ? `${progress.done} of ${progress.total}`
    : check.status === 'passed' ? check.detail : check.status === 'pending' ? undefined : STATUS_TEXT[check.status];
  return (
    <li className="flex gap-3 py-1.5" data-check={check.id} data-status={check.status} tabIndex={check.status === 'failed' ? -1 : undefined}>
      <span className="pt-px">
        <StatusIcon status={check.status} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline justify-between gap-3">
          <span className={`text-sm font-medium ${quiet ? 'text-tp-stone' : 'text-tp-ink'}`}>
            <span className="sr-only">{STATUS_TEXT[check.status]}: </span>
            {check.label}
          </span>
          {aside && (
            <span
              className={`min-w-0 shrink truncate text-right text-xs ${
                check.status === 'failed'
                  ? 'font-medium text-tp-severity-error'
                  : check.status === 'warning'
                    ? 'font-medium text-tp-ink'
                    : 'text-tp-steel'
              }`}
              aria-hidden="true"
            >
              {aside}
            </span>
          )}
        </div>
        {progress && <CheckProgress label={check.label} done={progress.done} total={progress.total} />}
        <CheckMessage check={check} />
      </div>
    </li>
  );
}

const primaryButton =
  'cursor-pointer rounded-lg bg-tp-primary px-4 py-2 text-sm font-medium text-tp-on-primary transition-colors hover:bg-tp-primary-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tp-primary';
const secondaryButton =
  'cursor-pointer rounded-lg border border-tp-hairline-strong bg-tp-canvas px-4 py-2 text-sm font-medium text-tp-ink transition-colors hover:bg-tp-cream-light focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tp-primary';

interface UploadChecklistModalProps {
  checklist: UploadChecklist;
}

/**
 * The checks of an upload as they run: what the browser checks in the file,
 * then what SPHERE answers. It stays open while checks run and explains every
 * failure; once it is over, leaving it continues the flow.
 */
export default function UploadChecklistModal({ checklist }: UploadChecklistModalProps) {
  const { state, close, answer } = checklist;
  const dialogRef = useRef<HTMLDivElement>(null);
  const isOpen = !!state;

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;
    dialogRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, close]);

  useEffect(() => {
    if (state?.phase !== 'failed') return;
    const failed = dialogRef.current?.querySelector<HTMLElement>('[data-status="failed"]');
    failed?.scrollIntoView({ block: 'start' });
    failed?.focus({ preventScroll: true });
  }, [state?.phase]);

  if (!state) return null;

  const total = state.checks.length;
  const settled = state.checks.filter(check => SETTLED.includes(check.status)).length;
  const running = state.phase === 'running';
  // The rest goes on in SPHERE: the checklist can be left meanwhile.
  const background = running ? state.background : undefined;
  const groups = (['file', 'sphere'] as CheckGroup[])
    .map(group => ({ group, checks: state.checks.filter(check => check.group === group) }))
    .filter(entry => entry.checks.length > 0);
  const failed = state.checks.filter(check => check.status === 'failed').length;
  const progressText = running
    ? `${settled} of ${total} checks`
    : state.phase === 'attention'
      ? 'Waiting for your answer'
      : failed
        ? `${failed} ${failed === 1 ? 'check' : 'checks'} failed`
        : `${state.checks.filter(check => check.status === 'passed').length} of ${total} checks passed`;

  const question = state.phase === 'attention' ? state.question : undefined;
  const footerText = question
    ? question.text
    : background
      ? background.note
      : running
        ? `Checking${state.subject ? ` ${state.subject}` : ''}…`
        : state.summary;
  const actions: ReactNode = question ? (
    <div className="flex shrink-0 flex-wrap justify-end gap-2">
      <button
        type="button"
        onClick={() => answer(false)}
        className={`${secondaryButton} ${question.cancelIsDestructive ? 'text-tp-severity-error' : ''}`}
      >
        {question.cancelLabel}
      </button>
      <button type="button" onClick={() => answer(true)} className={primaryButton} autoFocus>
        {question.confirmLabel}
      </button>
    </div>
  ) : background ? (
    <div className="flex shrink-0 justify-end">
      <button type="button" onClick={close} className={secondaryButton} autoFocus>
        {background.label}
      </button>
    </div>
  ) : running ? null : (
    <div className="flex shrink-0 justify-end">
      <button type="button" onClick={close} className={state.done ? primaryButton : secondaryButton} autoFocus>
        {state.done?.label ?? 'Close'}
      </button>
    </div>
  );

  const modal = (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
      className={`fixed inset-0 z-200 flex items-start justify-center overflow-y-auto bg-black/60 p-3 pt-[8dvh] backdrop-blur-sm sm:p-4 sm:pt-[10dvh] ${running && !background ? 'cursor-wait' : 'cursor-pointer'}`}
      // React events cross portals: a click here must not also reach the modal it was opened from.
      onClick={event => {
        event.stopPropagation();
        close();
      }}
      role="presentation"
    >
      <motion.div
        ref={dialogRef}
        initial={{ opacity: 0, scale: 0.97, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.18, ease: 'easeOut' }}
        onClick={event => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="upload-checklist-title"
        aria-describedby="upload-checklist-summary"
        aria-busy={running}
        tabIndex={-1}
        className="flex max-h-[84dvh] w-full max-w-[34rem] cursor-auto flex-col overflow-hidden rounded-xl border border-tp-hairline bg-tp-canvas shadow-elevation-4 outline-none"
      >
        <header className="flex shrink-0 items-start gap-3 px-5 pb-3.5 pt-4 sm:px-6">
          <StatusIcon status={PHASE_ICON[state.phase]} size="lg" />
          <div className="min-w-0 flex-1">
            <h2 id="upload-checklist-title" className="font-display text-lg font-semibold leading-tight text-tp-ink">
              {state.title}
            </h2>
            <p className="mt-0.5 truncate text-xs text-tp-steel">
              {state.subject && <span className="font-medium text-tp-slate">{state.subject} · </span>}
              {progressText}
            </p>
          </div>
          {(!running || background) && (
            <button
              type="button"
              onClick={close}
              aria-label={background ? background.label : state.phase === 'attention' ? 'Cancel' : 'Close'}
              className="-mr-2 -mt-1 cursor-pointer rounded-lg p-2 text-tp-steel transition-colors hover:bg-tp-surface hover:text-tp-ink"
            >
              <FiX className="h-5 w-5" />
            </button>
          )}
        </header>
        <div
          className="h-1 shrink-0 bg-tp-hairline-soft"
          role="progressbar"
          aria-label="Checks completed"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={settled}
        >
          <div
            className={`h-full transition-[width] duration-200 ease-out ${PROGRESS_COLOR[state.phase]}`}
            style={{ width: `${total ? (settled / total) * 100 : 0}%` }}
          />
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 sm:px-6">
          {groups.map(({ group, checks }) => (
            <section key={group} aria-labelledby={`upload-checklist-${group}`}>
              <h3
                id={`upload-checklist-${group}`}
                className="mb-1 text-[11px] font-semibold uppercase tracking-[1px] text-tp-stone"
              >
                {GROUP_TITLES[group]}
              </h3>
              <ol>
                {checks.map(check => (
                  <CheckRow key={check.id} check={check} />
                ))}
              </ol>
            </section>
          ))}
        </div>
        <footer className="flex shrink-0 flex-col gap-3 border-t border-tp-hairline bg-tp-surface px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p
            id="upload-checklist-summary"
            role="status"
            aria-live="polite"
            className={`text-sm ${running ? 'text-tp-steel' : 'text-tp-ink'}`}
          >
            {footerText}
          </p>
          {actions}
        </footer>
      </motion.div>
    </motion.div>
  );

  // Rendered at the end of the page, so a transformed parent (another modal) cannot clip it.
  return typeof document === 'undefined' ? modal : createPortal(modal, document.body);
}
