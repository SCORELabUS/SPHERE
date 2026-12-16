import { useCallback, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { formatDistanceToNow, parseISO } from 'date-fns';
import Iconify from '../../../core/components/iconify';
import MarkdownView from '../../../core/components/markdown-view';
import MarkdownUpload from '../../../core/components/markdown-upload';
import MarkdownComposer from '../../../core/components/markdown-composer';
import BetaBadge from '../../../beta/components/beta-badge';
import customConfirm from '../../../core/utils/custom-confirm';
import { transitionDefault } from '../../../core/utils/motion-variants';
import { formatBytes, type MarkdownFile } from '../../../core/utils/markdown-file';
import { usePricingDatasheetApi, type PricingDatasheet } from '../../api/datasheetApi';

interface Props {
  organizationId: string;
  slug: string;
  collectionSlug?: string | null;
}

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; datasheet: PricingDatasheet | null; canEdit: boolean };

/** Saves the text as a file named like the uploaded one. */
function download(datasheet: PricingDatasheet) {
  const url = URL.createObjectURL(new Blob([datasheet.content], { type: 'text/markdown;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = datasheet.fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

const actionButton =
  'flex cursor-pointer items-center gap-1.5 rounded-lg border border-tp-hairline-strong px-3 py-1.5 text-xs font-medium text-tp-ink transition-colors hover:bg-tp-surface disabled:cursor-not-allowed disabled:opacity-50';

const DATASHEET_PLACEHOLDER = `# Capacity

| Users | Requests per second | p95 latency |
| ---: | ---: | ---: |
| 100 | 50 | 120 ms |
| 1 000 | 400 | 180 ms |

## Limits

- At most 10 requests per second per API key.`;

/**
 * The Datasheet tab of an API product (beta): a Markdown document about the
 * API behind the pricing, such as its capacity curves. One per pricing, kept
 * across its versions. Who may edit the pricing uploads it or writes it here,
 * and it shows rendered at once; whoever may read the pricing reads it.
 */
export default function PricingDatasheetTab({ organizationId, slug, collectionSlug }: Props) {
  const { getDatasheet, saveDatasheet, removeDatasheet } = usePricingDatasheetApi();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  /** Writing a new datasheet, or editing the text of the one shown. */
  const [composing, setComposing] = useState(false);

  const load = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const view = await getDatasheet(organizationId, slug, collectionSlug);
      setState({ status: 'ready', datasheet: view.datasheet, canEdit: view.canEdit });
    } catch (err) {
      setState({ status: 'error', message: (err as Error).message });
    }
  }, [getDatasheet, organizationId, slug, collectionSlug]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Shows the file at once, and puts the previous one back if the upload fails. */
  const upload = async (file: MarkdownFile) => {
    if (state.status !== 'ready') return;
    const previous = state.datasheet;
    const now = new Date().toISOString();
    setActionError(null);
    setSaving(true);
    setState({
      ...state,
      datasheet: { ...file, createdAt: previous?.createdAt ?? now, updatedAt: now },
    });
    try {
      const view = await saveDatasheet(organizationId, slug, file, collectionSlug);
      setState({ status: 'ready', datasheet: view.datasheet, canEdit: view.canEdit });
    } catch (err) {
      setState({ ...state, datasheet: previous });
      throw err;
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (state.status !== 'ready' || !state.datasheet) return;
    try {
      await customConfirm('Remove the datasheet of this pricing? Its versions stay as they are.', {
        danger: true,
      });
    } catch {
      return;
    }
    setActionError(null);
    setSaving(true);
    try {
      await removeDatasheet(organizationId, slug, collectionSlug);
      setState({ ...state, datasheet: null });
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const datasheet = state.status === 'ready' ? state.datasheet : null;
  const canEdit = state.status === 'ready' && state.canEdit;

  return (
    <motion.div
      key="datasheet"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={transitionDefault}
    >
      <section
        aria-label="Datasheet"
        aria-busy={state.status === 'loading' || saving}
        className="min-w-0 rounded-xl border border-tp-hairline bg-tp-canvas"
      >
        <div className="flex flex-col gap-3 border-b border-tp-hairline px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 font-display text-lg text-tp-ink">
              Datasheet <BetaBadge />
            </h2>
            <p className="text-xs text-tp-steel">
              How this API product behaves: capacity curves, throughput, latency, limits...
            </p>
          </div>
          {datasheet && !composing && (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => download(datasheet)} className={actionButton}>
                <Iconify icon="mdi:download" width={15} />
                Download
              </button>
              {canEdit && (
                <>
                  <button
                    type="button"
                    onClick={() => setComposing(true)}
                    disabled={saving}
                    className={actionButton}
                  >
                    <Iconify icon="mdi:pencil-outline" width={15} />
                    Edit
                  </button>
                  <MarkdownUpload
                    variant="button"
                    label="Replace"
                    disabled={saving}
                    onFile={upload}
                  />
                  <button
                    type="button"
                    onClick={remove}
                    disabled={saving}
                    className={`${actionButton} hover:!border-tp-severity-error/40 hover:!bg-tp-severity-error-bg hover:!text-tp-severity-error`}
                  >
                    <Iconify icon="mdi:trash-can-outline" width={15} />
                    Remove
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <div className="px-4 py-5 sm:px-6">
          {actionError && (
            <p role="alert" className="mb-4 rounded-lg border border-tp-severity-error/30 bg-tp-severity-error-bg px-3 py-2 text-xs text-tp-severity-error">
              {actionError}
            </p>
          )}
          {state.status === 'loading' ? (
            <p className="flex items-center gap-2 py-6 text-sm text-tp-steel">
              <Iconify icon="mdi:loading" width={16} className="animate-spin" /> Loading the datasheet...
            </p>
          ) : state.status === 'error' ? (
            <div className="flex flex-col items-start gap-2 py-6 text-sm text-tp-severity-error">
              {state.message}
              <button
                type="button"
                onClick={() => void load()}
                className="cursor-pointer text-xs font-medium text-tp-primary hover:underline"
              >
                Try again
              </button>
            </div>
          ) : composing && canEdit ? (
            <MarkdownComposer
              initialContent={datasheet?.content ?? ''}
              fileName={datasheet?.fileName}
              fallbackName="datasheet"
              label="Text of the datasheet"
              placeholder={DATASHEET_PLACEHOLDER}
              submitLabel={datasheet ? 'Save the datasheet' : 'Publish the datasheet'}
              rows={20}
              semanticTables
              onCancel={() => setComposing(false)}
              onSubmit={async file => {
                await upload(file);
                setComposing(false);
              }}
            />
          ) : datasheet ? (
            <>
              <p className="mb-5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-tp-steel">
                <Iconify icon="mdi:language-markdown-outline" width={15} />
                <span className="font-mono">{datasheet.fileName}</span>
                <span>· {formatBytes(datasheet.size)}</span>
                <span>
                  ·{' '}
                  {saving
                    ? 'Saving...'
                    : `Updated ${formatDistanceToNow(parseISO(datasheet.updatedAt))} ago`}
                </span>
              </p>
              <MarkdownView content={datasheet.content} className="max-w-3xl" semanticTables />
            </>
          ) : canEdit ? (
            // max-w-[36rem], not max-w-xl: the theme's --spacing-xl (24px) would win.
            <div className="mx-auto grid w-full max-w-[36rem] gap-3 py-4">
              <MarkdownUpload
                onFile={upload}
                disabled={saving}
                label="Drop the datasheet here, or click to pick a Markdown file"
              />
              <button
                type="button"
                onClick={() => setComposing(true)}
                disabled={saving}
                className="flex cursor-pointer items-center justify-center gap-1.5 justify-self-center rounded-lg px-3 py-1.5 text-xs font-medium text-tp-primary transition-colors hover:bg-tp-primary/10 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Iconify icon="mdi:pencil-outline" width={15} />
                Or write it here
              </button>
              <p className="text-center text-xs text-tp-steel">
                It is shown here as soon as it is saved, to everyone who can see this pricing, and
                stays across its versions.
              </p>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <Iconify icon="mdi:file-document-outline" width={32} className="text-tp-stone" />
              <p className="text-sm font-medium text-tp-ink">No datasheet yet</p>
              <p className="max-w-[24rem] text-xs text-tp-steel">
                Who can edit this pricing has not uploaded its datasheet.
              </p>
            </div>
          )}
        </div>
      </section>
    </motion.div>
  );
}
