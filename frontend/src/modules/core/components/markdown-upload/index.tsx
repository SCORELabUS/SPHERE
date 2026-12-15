import { useRef, useState, type DragEvent } from 'react';
import Iconify from '../iconify';
import {
  formatBytes,
  MARKDOWN_ACCEPT,
  MARKDOWN_MAX_BYTES,
  readMarkdownFile,
  type MarkdownFile,
} from '../../utils/markdown-file';

interface Props {
  /**
   * Called with the file once read and checked (a .md or .markdown name and
   * at most 256 KB of text). An error it throws is shown under the control.
   */
  onFile: (file: MarkdownFile) => void | Promise<void>;
  /** A drop zone (empty states) or a compact button (to replace or add one more). */
  variant?: 'zone' | 'button';
  label?: string;
  /** A line under the label of the zone. */
  hint?: string;
  disabled?: boolean;
}

/**
 * Picks a Markdown file, by click or by dropping it, reads it in the browser
 * and checks it before handing it over, so nothing is sent that the API would
 * refuse. Rendering is left to `MarkdownView`.
 */
export default function MarkdownUpload({ onFile, variant = 'zone', label, hint, disabled = false }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const off = disabled || busy;

  const take = async (file: File | undefined) => {
    if (!file || off) return;
    setError(null);
    setBusy(true);
    try {
      await onFile(await readMarkdownFile(file));
    } catch (err) {
      setError((err as Error).message || 'The file could not be uploaded.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const onDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    void take(event.dataTransfer.files?.[0]);
  };
  const dragProps = {
    onDragOver: (event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      if (!off) setDragging(true);
    },
    onDragLeave: () => setDragging(false),
    onDrop,
  };

  const input = (
    <input
      ref={inputRef}
      type="file"
      accept={MARKDOWN_ACCEPT}
      className="hidden"
      tabIndex={-1}
      aria-hidden="true"
      onChange={event => void take(event.target.files?.[0])}
    />
  );
  const errorLine = error && (
    <p role="alert" className="text-xs text-tp-severity-error">
      {error}
    </p>
  );

  if (variant === 'button') {
    return (
      <div className="grid justify-items-start gap-1">
        {input}
        <button
          type="button"
          disabled={off}
          onClick={() => inputRef.current?.click()}
          {...dragProps}
          className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
            dragging
              ? 'border-tp-primary bg-tp-primary/10 text-tp-primary'
              : 'border-tp-hairline-strong text-tp-ink hover:bg-tp-surface'
          }`}
        >
          <Iconify icon={busy ? 'mdi:loading' : 'mdi:file-upload-outline'} width={15} className={busy ? 'animate-spin' : ''} />
          {label ?? 'Upload a Markdown file'}
        </button>
        {errorLine}
      </div>
    );
  }

  return (
    <div className="grid gap-1.5">
      {input}
      <button
        type="button"
        disabled={off}
        onClick={() => inputRef.current?.click()}
        {...dragProps}
        className={`flex w-full cursor-pointer flex-col items-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
          dragging
            ? 'border-tp-primary bg-tp-primary/5'
            : 'border-tp-hairline-strong bg-tp-canvas hover:border-tp-primary/50 hover:bg-tp-surface'
        }`}
      >
        <Iconify
          icon={busy ? 'mdi:loading' : 'mdi:language-markdown-outline'}
          width={28}
          className={`text-tp-steel ${busy ? 'animate-spin' : ''}`}
        />
        <span className="text-sm font-medium text-tp-ink">
          {busy ? 'Uploading...' : (label ?? 'Drop a Markdown file here, or click to pick one')}
        </span>
        <span className="text-xs text-tp-steel">{hint ?? `.md or .markdown, up to ${formatBytes(MARKDOWN_MAX_BYTES)}`}</span>
      </button>
      {errorLine}
    </div>
  );
}
