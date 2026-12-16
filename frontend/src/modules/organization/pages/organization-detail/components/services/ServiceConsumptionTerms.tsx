import { useEffect, useState } from 'react';
import Iconify from '../../../../../core/components/iconify';
import MarkdownView from '../../../../../core/components/markdown-view';
import { formatBytes } from '../../../../../core/utils/markdown-file';
import type { ServiceConsumptionTerm } from '../../../../api/serviceTreeApi';
import { termExtras, termLabel } from './consumptionTerms';
import { attributeText } from './tree';

/** Reads the Markdown text of a term's file (cached by whoever passes it). */
export type DocumentLoader = (documentId: string) => Promise<string>;

type Loaded = { documentId: string; content: string } | { documentId: string; error: string } | null;

/** The Markdown of one file, loaded when it is shown. */
export function TermDocument({ documentId, loadDocument }: { documentId: string; loadDocument: DocumentLoader }) {
  const [loaded, setLoaded] = useState<Loaded>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    loadDocument(documentId)
      .then(content => active && setLoaded({ documentId, content }))
      .catch(err => active && setLoaded({ documentId, error: (err as Error).message }));
    return () => {
      active = false;
    };
  }, [documentId, loadDocument, attempt]);

  if (!loaded || loaded.documentId !== documentId) {
    return (
      <p className="flex items-center gap-2 py-4 text-sm text-tp-steel">
        <Iconify icon="mdi:loading" width={16} className="animate-spin" /> Loading the file...
      </p>
    );
  }
  if ('error' in loaded) {
    return (
      <div className="flex flex-wrap items-center gap-2 py-4 text-sm text-tp-severity-error">
        {loaded.error}
        <button
          type="button"
          onClick={() => setAttempt(current => current + 1)}
          className="cursor-pointer text-xs font-medium text-tp-primary hover:underline"
        >
          Try again
        </button>
      </div>
    );
  }
  return <MarkdownView content={loaded.content} semanticTables />;
}

interface Props {
  terms: ServiceConsumptionTerm[];
  /** The term picked (in the tree or here), by its place in the list; the first one when none is. */
  selected: number | null;
  onSelect: (index: number) => void;
  loadDocument: DocumentLoader;
}

/**
 * A service's consumption terms: how its API is consumed. The cards list the
 * terms; the one picked shows its Markdown file rendered below them.
 */
export default function ServiceConsumptionTerms({ terms, selected, onSelect, loadDocument }: Props) {
  if (!terms.length) {
    return (
      <p className="text-sm text-tp-steel">
        No consumption terms yet. They describe how the service&apos;s API is consumed: quotas,
        rate limits, capacity, fair use...
      </p>
    );
  }

  const shown = selected !== null && terms[selected] ? selected : 0;
  const term = terms[shown];

  return (
    <div className="grid gap-4">
      <ul className="grid gap-2 sm:grid-cols-2" aria-label="Consumption terms">
        {terms.map((item, index) => (
          <li key={index} className="min-w-0">
            <button
              type="button"
              onClick={() => onSelect(index)}
              aria-pressed={index === shown}
              className={`grid h-full w-full cursor-pointer gap-1 rounded-xl border p-3 text-left transition-colors ${
                index === shown
                  ? 'border-tp-primary/50 bg-tp-primary/5'
                  : 'border-tp-hairline hover:border-tp-primary/30 hover:bg-tp-surface'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2">
                <Iconify icon="mdi:language-markdown-outline" width={16} className="shrink-0 text-tp-steel" />
                <span className="min-w-0 break-words text-sm font-semibold text-tp-ink">
                  {termLabel(item)}
                </span>
              </span>
              {item.description && <span className="text-xs text-tp-steel">{item.description}</span>}
              <span className="truncate font-mono text-[11px] text-tp-steel">
                {item.fileName}
                {item.type === 'ARTIFACT' ? ' · Latest version' : ' · ' + formatBytes(item.size)}
              </span>
            </button>
          </li>
        ))}
      </ul>

      <article
        aria-label={termLabel(term)}
        className="min-w-0 rounded-xl border border-tp-hairline bg-tp-canvas p-4 sm:p-5"
      >
        <header className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-tp-hairline pb-3">
          <h4 className="min-w-0 break-words font-display text-lg text-tp-ink">{termLabel(term)}</h4>
          <span className="font-mono text-[11px] text-tp-steel">{term.fileName}</span>
          {termExtras(term).map(([key, value]) => (
            <span key={key} className="w-full text-xs text-tp-steel">
              <span className="font-mono">{key}</span>: {attributeText(value)}
            </span>
          ))}
        </header>
        {term.type === 'ARTIFACT' ? (
          <a className="text-sm text-tp-primary underline" href={'/ct/' + term.documentId}>
            Open consumption term →
          </a>
        ) : (
          <TermDocument documentId={term.documentId} loadDocument={loadDocument} />
        )}
      </article>
    </div>
  );
}
