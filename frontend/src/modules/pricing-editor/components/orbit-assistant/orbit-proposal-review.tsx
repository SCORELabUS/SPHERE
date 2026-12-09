import { DiffEditor, type Monaco } from '@monaco-editor/react';
import type monaco from 'monaco-editor';
import { useEffect, useMemo, useRef } from 'react';
import { FiAlertTriangle, FiCheck, FiX } from 'react-icons/fi';
import { useMode } from '../../../core/hooks/useTheme';
import GithubDarkTheme from '../../../core/theme/editor-themes/GitHub-Dark.json';
import TextmateTheme from '../../../core/theme/editor-themes/Textmate.json';
import OrbitLogo from '../../../orbit/components/orbit-logo';
import { useEditorOrbit } from '../../hooks/useEditorOrbit';
import { lineChanges } from '../../services/orbit-editor';

const DIFF_OPTIONS: monaco.editor.IDiffEditorConstructionOptions = {
  readOnly: true,
  originalEditable: false,
  renderSideBySide: true,
  useInlineViewWhenSpaceIsLimited: true,
  minimap: { enabled: false },
  fontSize: 14,
  scrollBeyondLastLine: false,
  automaticLayout: true,
  // A pricing is long and a change is usually a few lines: only those show.
  hideUnchangedRegions: { enabled: true, contextLineCount: 3, minimumLineCount: 4, revealLineCount: 10 },
};

function defineThemes(instance: Monaco) {
  instance.editor.defineTheme('github-dark', GithubDarkTheme as monaco.editor.IStandaloneThemeData);
  instance.editor.defineTheme('textmate', TextmateTheme as monaco.editor.IStandaloneThemeData);
}

/**
 * ORBIT's pending proposal as a diff over the editor: the pricing as it is
 * against the pricing as ORBIT would leave it (side by side when there is room).
 * Accepting puts it in the editor (Ctrl+Z there undoes it); nothing is saved or
 * published.
 */
export default function OrbitProposalReview() {
  const orbit = useEditorOrbit();
  const { mode } = useMode();
  const pending = orbit.reviewOpen ? orbit.pending : null;
  const counts = useMemo(() => (pending ? lineChanges(pending.proposal.base, pending.proposal.yaml) : null), [pending]);
  const { setReviewOpen } = orbit;

  useEffect(() => {
    if (!pending) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) setReviewOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pending, setReviewOpen]);

  if (!pending || !counts) return null;

  return (
    <section
      role="dialog"
      aria-label="Review ORBIT's proposed change"
      className="absolute inset-0 z-30 flex min-h-0 flex-col bg-tp-surface-code"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2 text-xs text-white/60">
          <OrbitLogo className="h-4 w-4 text-white" />
          <span className="font-semibold text-white">ORBIT's proposal</span>
          <span className="font-mono">
            <span className="text-emerald-300">+{counts.added}</span> <span className="text-red-300">−{counts.removed}</span>
          </span>
          <span className="hidden text-white/40 md:inline">Green: what ORBIT adds · Red: what it removes</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setReviewOpen(false)}
            className="cursor-pointer rounded-md px-2.5 py-1.5 text-xs font-medium text-white/60 transition-colors hover:bg-white/10 hover:text-white"
          >
            Later
          </button>
          <button
            type="button"
            onClick={orbit.reject}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-white/15 px-2.5 py-1.5 text-xs font-medium text-white/80 transition-colors hover:border-white/30 hover:bg-white/10 hover:text-white"
          >
            <FiX className="h-3.5 w-3.5" />
            Reject
          </button>
          <button
            type="button"
            onClick={orbit.accept}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-tp-primary px-3 py-1.5 text-xs font-semibold text-tp-on-primary shadow-sm transition-colors hover:bg-tp-primary-deep"
          >
            <FiCheck className="h-3.5 w-3.5" />
            Accept
          </button>
        </div>
      </header>

      {pending.notice ? (
        <p className="flex items-start gap-2 border-b border-amber-400/20 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
          <FiAlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{pending.notice}</span>
        </p>
      ) : null}

      <div className="min-h-0 flex-1">
        <ProposalDiff original={pending.proposal.base} modified={pending.proposal.yaml} theme={mode === 'light' ? 'textmate' : 'github-dark'} />
      </div>
    </section>
  );
}

/**
 * Monaco's diff, closed in the order Monaco expects. @monaco-editor/react disposes
 * the two documents before the diff that shows them, which newer Monaco reports
 * as an error ("TextModel got disposed before DiffEditorWidget model got reset").
 * This component's cleanup runs first (a parent's before its child's), so it
 * detaches the documents and disposes them itself; the library then only
 * disposes the diff.
 */
function ProposalDiff({ original, modified, theme }: { original: string; modified: string; theme: string }) {
  const diffRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);

  useEffect(
    () => () => {
      const diff = diffRef.current;
      const models = diff?.getModel();
      if (!diff || !models) return;
      diff.setModel(null);
      models.original.dispose();
      models.modified.dispose();
    },
    []
  );

  return (
    <DiffEditor
      height="100%"
      language="yaml"
      original={original}
      modified={modified}
      theme={theme}
      beforeMount={defineThemes}
      onMount={diff => {
        diffRef.current = diff;
      }}
      options={DIFF_OPTIONS}
    />
  );
}
