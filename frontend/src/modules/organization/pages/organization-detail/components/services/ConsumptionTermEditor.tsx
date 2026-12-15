import { useState } from 'react';
import Iconify from '../../../../../core/components/iconify';
import MarkdownComposer from '../../../../../core/components/markdown-composer';
import MarkdownUpload from '../../../../../core/components/markdown-upload';
import { formatBytes, type MarkdownFile } from '../../../../../core/utils/markdown-file';
import type { ServiceConsumptionTerm, ServiceNode } from '../../../../api/serviceTreeApi';
import { TERM_TITLE_LENGTH, termExtras, termLabel } from './consumptionTerms';
import { TermDocument, type DocumentLoader } from './ServiceConsumptionTerms';
import { inputClass } from './ServiceNodePanels';

const iconButton =
  'flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-tp-steel transition-colors hover:bg-tp-hairline-soft hover:text-tp-ink disabled:cursor-not-allowed disabled:opacity-30';

interface Props {
  node: ServiceNode;
  /** `field` names what was typed into, so typing on in it is one undo step. */
  onChange: (terms: ServiceConsumptionTerm[], field: string) => void;
  /** Uploads a Markdown file and returns a term for it (titled after its first heading). */
  onUpload: (file: MarkdownFile) => Promise<ServiceConsumptionTerm>;
  loadDocument: DocumentLoader;
}

/** What the composer is writing: a new term, or the text of the term at `index`. */
type Composing =
  | { index: null }
  | { index: number; documentId: string; content: string | null; error?: string };

const secondaryButton =
  'flex cursor-pointer items-center gap-1.5 rounded-lg border border-tp-hairline-strong px-3 py-1.5 text-xs font-medium text-tp-ink transition-colors hover:bg-tp-surface disabled:cursor-not-allowed disabled:opacity-50';

/**
 * The consumption terms of a service in the outline: Markdown files about how
 * its API is consumed, to upload or write here, name, preview, edit, replace,
 * reorder and remove. Files are uploaded at once (a written or edited text is
 * uploaded as a new file); the tree that names them is saved with Save.
 */
export default function ConsumptionTermEditor({ node, onChange, onUpload, loadDocument }: Props) {
  const list = node.consumptionTerms;
  const [preview, setPreview] = useState<string | null>(null);
  const [composing, setComposing] = useState<Composing | null>(null);

  const editText = (index: number) => {
    const { documentId } = list[index];
    setComposing({ index, documentId, content: null });
    loadDocument(documentId).then(
      content =>
        setComposing(current =>
          current?.index === index && current.documentId === documentId ? { ...current, content } : current
        ),
      () =>
        setComposing(current =>
          current?.index === index && current.documentId === documentId
            ? { ...current, error: 'The text could not be loaded.' }
            : current
        )
    );
  };

  const change = (index: number, changes: Partial<ServiceConsumptionTerm>, field: string) =>
    onChange(
      list.map((term, at) => (at === index ? { ...term, ...changes } : term)),
      `term:${index}:${field}`
    );

  const move = (index: number, direction: -1 | 1) => {
    setComposing(current => (current?.index === null ? current : null));
    const next = [...list];
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    onChange(next, 'consumptionTerms');
  };

  const add = async (file: MarkdownFile) => {
    const term = await onUpload(file);
    onChange([...list, term], 'consumptionTerms');
    setPreview(term.documentId);
  };

  const replaceFile = async (index: number, file: MarkdownFile) => {
    const uploaded = await onUpload(file);
    const { documentId, fileName, size } = uploaded;
    change(index, { documentId, fileName, size }, 'file');
    setPreview(documentId);
  };

  return (
    <div className="grid gap-2">
      {list.length === 0 && (
        <p className="text-xs text-tp-steel">
          No consumption terms yet: Markdown files about how the service&apos;s API is consumed
          (quotas, rate limits, capacity, fair use...).
        </p>
      )}
      {list.map((term, index) => {
        const extras = termExtras(term);
        const named = term.title.trim().length > 0;
        const previewing = preview === term.documentId;
        const edited =
          composing && composing.index === index && composing.documentId === term.documentId
            ? composing
            : null;
        const editing = edited !== null;
        return (
          <div
            key={`${term.documentId}:${index}`}
            className="grid gap-1.5 rounded-xl border border-tp-hairline bg-tp-canvas p-2.5"
          >
            <div className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
              <Iconify
                icon="mdi:language-markdown-outline"
                width={16}
                className="shrink-0 text-tp-steel"
              />
              <input
                value={term.title}
                maxLength={TERM_TITLE_LENGTH}
                placeholder="Title, e.g. Rate limits"
                aria-label="Consumption term title"
                aria-invalid={!named}
                onChange={e => change(index, { title: e.target.value }, 'title')}
                className={`${inputClass} min-w-[10rem] flex-1 py-1.5 text-xs ${named ? '' : 'border-tp-severity-error/60'}`}
              />
              <button
                type="button"
                onClick={() => setPreview(previewing ? null : term.documentId)}
                aria-pressed={previewing}
                aria-label={previewing ? 'Hide the preview' : 'Preview the file'}
                title={previewing ? 'Hide the preview' : 'Preview the file'}
                className={`${iconButton} ${previewing ? '!text-tp-primary' : ''}`}
              >
                <Iconify icon={previewing ? 'mdi:eye-off-outline' : 'mdi:eye-outline'} width={15} />
              </button>
              <button
                type="button"
                onClick={() => move(index, -1)}
                disabled={index === 0}
                aria-label="Move up"
                className={iconButton}
              >
                <Iconify icon="mdi:arrow-up" width={15} />
              </button>
              <button
                type="button"
                onClick={() => move(index, 1)}
                disabled={index === list.length - 1}
                aria-label="Move down"
                className={iconButton}
              >
                <Iconify icon="mdi:arrow-down" width={15} />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (editing) setComposing(null);
                  onChange(
                    list.filter((_, at) => at !== index),
                    'consumptionTerms'
                  );
                }}
                aria-label={`Remove ${termLabel(term)}`}
                className={`${iconButton} hover:!bg-tp-severity-error-bg hover:!text-tp-severity-error`}
              >
                <Iconify icon="mdi:trash-can-outline" width={15} />
              </button>
            </div>
            {!named && <p className="text-[11px] text-tp-severity-error">Give the term a title</p>}
            <input
              value={term.description}
              maxLength={1000}
              placeholder="What it covers (optional), e.g. Requests per minute of each plan"
              aria-label="Consumption term description"
              onChange={e => change(index, { description: e.target.value }, 'description')}
              className={`${inputClass} py-1.5 text-xs`}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 truncate font-mono text-[11px] text-tp-steel">
                {term.fileName} · {formatBytes(term.size)}
              </span>
              <div className="flex flex-wrap items-start gap-1.5">
                <button
                  type="button"
                  onClick={() => (editing ? setComposing(null) : editText(index))}
                  aria-expanded={editing}
                  className={`${secondaryButton} ${editing ? '!border-tp-primary/50 !text-tp-primary' : ''}`}
                >
                  <Iconify icon="mdi:pencil-outline" width={15} />
                  Edit the text
                </button>
                <MarkdownUpload
                  variant="button"
                  label="Replace the file"
                  onFile={file => replaceFile(index, file)}
                />
              </div>
            </div>
            {edited &&
              (edited.content !== null ? (
                <MarkdownComposer
                  key={edited.documentId}
                  initialContent={edited.content}
                  fileName={term.fileName}
                  label={`Text of ${termLabel(term)}`}
                  submitLabel="Save the text"
                  onCancel={() => setComposing(null)}
                  onSubmit={async file => {
                    await replaceFile(index, file);
                    setComposing(null);
                  }}
                />
              ) : (
                <p
                  role={edited.error ? 'alert' : 'status'}
                  className={`text-xs ${edited.error ? 'text-tp-severity-error' : 'text-tp-steel'}`}
                >
                  {edited.error ?? 'Loading the text...'}
                </p>
              ))}
            {extras.length > 0 && (
              <p className="text-[11px] text-tp-steel">
                Other fields:{' '}
                <span className="font-mono">{extras.map(([key]) => key).join(', ')}</span> (changed
                in JSON)
              </p>
            )}
            {previewing && (
              <div className="max-h-80 overflow-auto rounded-lg border border-tp-hairline bg-tp-canvas p-3">
                <TermDocument documentId={term.documentId} loadDocument={loadDocument} />
              </div>
            )}
          </div>
        );
      })}
      {composing?.index === null ? (
        <MarkdownComposer
          fallbackName="consumption-term"
          label="Text of the new consumption term"
          placeholder={NEW_TERM_PLACEHOLDER}
          submitLabel="Add the term"
          onCancel={() => setComposing(null)}
          onSubmit={async file => {
            await add(file);
            setComposing(null);
          }}
        />
      ) : list.length ? (
        <div className="flex flex-wrap items-start gap-1.5">
          <MarkdownUpload variant="button" label="Add a Markdown file" onFile={add} />
          <button type="button" onClick={() => setComposing({ index: null })} className={secondaryButton}>
            <Iconify icon="mdi:pencil-outline" width={15} />
            Write a new term
          </button>
        </div>
      ) : (
        <div className="grid gap-1.5">
          <MarkdownUpload onFile={add} />
          <button
            type="button"
            onClick={() => setComposing({ index: null })}
            className="flex cursor-pointer items-center justify-center gap-1.5 justify-self-center rounded-lg px-3 py-1.5 text-xs font-medium text-tp-primary transition-colors hover:bg-tp-primary/10"
          >
            <Iconify icon="mdi:pencil-outline" width={15} />
            Or write it here
          </button>
        </div>
      )}
    </div>
  );
}

const NEW_TERM_PLACEHOLDER = `# Rate limits

| Plan | Requests per minute |
| --- | ---: |
| BASIC | 60 |
| PRO | 600 |

Past the limit the API answers 429 with a Retry-After header.`;
