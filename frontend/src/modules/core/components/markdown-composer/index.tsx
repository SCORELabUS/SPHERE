import { useId, useState, type KeyboardEvent } from 'react';
import Iconify from '../iconify';
import MarkdownView from '../markdown-view';
import {
  formatBytes,
  MARKDOWN_MAX_BYTES,
  markdownFileName,
  readMarkdownText,
  type MarkdownFile,
} from '../../utils/markdown-file';

interface Props {
  /** The text to start from when editing a file; empty for a new one. */
  initialContent?: string;
  /** A complete imported file or a fork can be submitted as-is. */
  allowUnchanged?: boolean;
  /**
   * The file name to keep when editing a file. New text is named after its
   * first heading (`rate-limits.md`), or after `fallbackName`.
   */
  fileName?: string;
  fallbackName?: string;
  /**
   * Called with the text as a checked Markdown file (the same checks as an
   * upload). An error it throws is shown in the composer, which stays open.
   */
  onSubmit: (file: MarkdownFile) => void | Promise<void>;
  onCancel: () => void;
  submitLabel?: string;
  /** Names the text area for screen readers. */
  label?: string;
  placeholder?: string;
  /** Lines of the text area (and height of the preview); it can also be dragged taller. */
  rows?: number;
  semanticTables?: boolean;
}

const encoder = new TextEncoder();

const tabClass = (active: boolean) =>
  `cursor-pointer px-3 py-1 text-xs font-medium transition-colors first:rounded-l-md last:rounded-r-md ${
    active ? 'bg-tp-primary/10 text-tp-primary' : 'text-tp-steel hover:text-tp-ink'
  }`;

/**
 * Writes a Markdown file in SPHERE instead of uploading one: a text area with
 * a preview rendered by `MarkdownView` (so exactly as it will be shown), the
 * size against the 256 KB limit, and the same checks as `MarkdownUpload`. It
 * hands over `{ fileName, content, size }` like an upload, so whatever takes
 * uploaded files takes written ones too.
 */
export default function MarkdownComposer({
  initialContent = '',
  allowUnchanged = false,
  fileName,
  fallbackName = 'untitled',
  onSubmit,
  onCancel,
  submitLabel = 'Create',
  label = 'Markdown text',
  placeholder = '# Title\n\nWrite in Markdown: **bold**, - lists, | tables |, [links](https://example.com)...',
  rows = 12,
  semanticTables = false,
}: Props) {
  const id = useId();
  const [content, setContent] = useState(initialContent);
  const [previewing, setPreviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const name = fileName ?? markdownFileName(content, fallbackName);
  const size = encoder.encode(content.replace(/^\uFEFF/, '')).length;
  const tooLarge = size > MARKDOWN_MAX_BYTES;
  const empty = !content.trim();
  const changed = allowUnchanged || content !== initialContent;

  const submit = async () => {
    if (busy || empty || !changed) return;
    const file = readMarkdownText(name, content);
    if ('error' in file) {
      setError(file.error.replace('The file', 'The text'));
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await onSubmit(file);
    } catch (err) {
      setError((err as Error).message || 'The text could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void submit();
    } else if (event.key === 'Escape' && !changed) {
      event.preventDefault();
      onCancel();
    }
  };

  return (
    // One column that may be narrower than a previewed table, which scrolls inside instead.
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 rounded-xl border border-tp-hairline bg-tp-canvas p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Markdown editor" className="flex rounded-md border border-tp-hairline">
          <button
            type="button"
            role="tab"
            aria-selected={!previewing}
            aria-controls={`${id}-panel`}
            onClick={() => setPreviewing(false)}
            className={tabClass(!previewing)}
          >
            Write
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={previewing}
            aria-controls={`${id}-panel`}
            onClick={() => setPreviewing(true)}
            className={`${tabClass(previewing)} border-l border-tp-hairline`}
          >
            Preview
          </button>
        </div>
        <span
          className={`min-w-0 truncate font-mono text-[11px] ${tooLarge ? 'text-tp-severity-error' : 'text-tp-steel'}`}
        >
          {name} · {formatBytes(size)} of {formatBytes(MARKDOWN_MAX_BYTES)}
        </span>
      </div>

      <div id={`${id}-panel`} role="tabpanel">
        {previewing ? (
          <div
            // About as tall as the text area, so switching does not make the page jump.
            style={{ minHeight: `${rows * 1.25}rem` }}
            className="max-h-[70vh] min-h-48 overflow-auto rounded-lg border border-tp-hairline bg-tp-canvas p-3"
          >
            {empty ? (
              <p className="text-sm text-tp-steel">Nothing to preview yet.</p>
            ) : (
              <MarkdownView content={content} semanticTables={semanticTables} />
            )}
          </div>
        ) : (
          <textarea
            value={content}
            onChange={event => {
              setContent(event.target.value);
              setError(null);
            }}
            onKeyDown={onKeyDown}
            aria-label={label}
            placeholder={placeholder}
            spellCheck
            autoFocus
            rows={rows}
            className="block min-h-48 w-full resize-y rounded-lg border border-tp-input-border bg-tp-input-bg px-3 py-2 font-mono text-xs leading-relaxed text-tp-ink transition-colors placeholder:text-tp-steel focus:border-tp-primary focus:outline-none"
          />
        )}
      </div>

      {error && (
        <p role="alert" className="text-xs text-tp-severity-error">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="hidden text-[11px] text-tp-steel sm:inline">
          Ctrl+Enter to {submitLabel.toLowerCase()}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="cursor-pointer rounded-lg border border-tp-hairline-strong px-3 py-1.5 text-xs font-medium text-tp-ink transition-colors hover:bg-tp-surface disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy || empty || tooLarge || !changed}
            className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-tp-primary px-3 py-1.5 text-xs font-semibold text-tp-on-primary transition-colors hover:bg-tp-primary-deep disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy && <Iconify icon="mdi:loading" width={14} className="animate-spin" />}
            {submitLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
