import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { FiGitPullRequest, FiX } from 'react-icons/fi';
import PricingMergeResolver from '../../../core/components/pricing-merge-resolver';
import ProposalFields from '../../../core/components/proposal-fields';
import ProposalSummary from '../../../core/components/proposal-summary';
import { useMergeResolver } from '../../../core/hooks/useMergeResolver';
import { usePricingVersionReader } from '../../../core/hooks/usePricingVersionReader';
import { useRouter } from '../../../core/hooks/useRouter';
import customAlert from '../../../core/utils/custom-alert';
import {
  proposalFieldsError,
  pullRequestMessage,
  pullRequestWarningMessage,
} from '../../../core/utils/pull-request-state';
import { PullRequestApiError, usePricingPullRequestsApi } from '../../../pricing/api/pricingPullRequestsApi';
import { usePricingsApi } from '../../../pricing/api/pricingsApi';
import { summarizeProposal } from '../../../pricing/utils/proposal-summary';
import type {
  ConflictResolutions,
  PullRequestList,
  PullRequestVersionRef,
} from '../../../pricing/types/pull-requests';

/** The pricing the editor's text is proposed to. */
export interface ProposalTarget {
  organizationId: string;
  slug: string;
  collectionSlug: string | null;
  name: string;
  pricingId?: string;
}

/** The version of that pricing the editor was opened on: its text was written against it. */
export interface ProposalBase extends PullRequestVersionRef {
  yaml: string;
}

/** The pricing page, on the Pull requests tab, with one of them open. */
function pullRequestPath(target: ProposalTarget, id: string): string {
  const query = new URLSearchParams({ tab: 'pull-requests', pr: id });
  if (target.collectionSlug) query.set('collection', target.collectionSlug);
  return `/pricings/${target.organizationId}/${target.slug}?${query.toString()}`;
}

function messageOf(caught: unknown): string {
  return caught instanceof PullRequestApiError
    ? pullRequestMessage(caught.status === 404 ? 'NOT_FOUND' : caught.code, {
        message: caught.message,
        latest: caught.latest,
        number: caught.number,
      })
    : pullRequestMessage(null);
}

type OpenPullRequest = (on: PullRequestVersionRef, proposedYaml: string) => Promise<void>;

function Footer({
  blockReason,
  isSubmitting,
  onCancel,
  onSubmit,
}: {
  blockReason: string | null;
  isSubmitting: boolean;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t border-tp-hairline pt-4">
      {blockReason && (
        <p id="propose-changes-block-reason" className="mr-auto text-xs text-tp-steel">
          {blockReason}
        </p>
      )}
      <button
        type="button"
        onClick={onCancel}
        className="cursor-pointer rounded-lg border border-tp-hairline-strong bg-tp-canvas px-4 py-2 text-xs font-medium text-tp-ink transition-colors hover:bg-tp-surface"
      >
        Cancel
      </button>
      <button
        type="button"
        disabled={Boolean(blockReason) || isSubmitting}
        aria-describedby={blockReason ? 'propose-changes-block-reason' : undefined}
        onClick={onSubmit}
        className="cursor-pointer rounded-lg bg-tp-primary px-4 py-2 text-xs font-semibold text-tp-on-primary transition-colors hover:bg-tp-primary-deep disabled:cursor-default disabled:opacity-50"
      >
        {isSubmitting ? 'Opening…' : 'Open pull request'}
      </button>
    </div>
  );
}

function ErrorNote({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="shrink-0 rounded-lg border border-tp-severity-error-border bg-tp-severity-error-bg px-3 py-2 text-sm text-tp-ink">
      {error}
    </p>
  );
}

/**
 * The editor's text proposed on the latest public version, as written: what it
 * changes against that version, a title and a description. When a newer public
 * version is published meanwhile, `onBehind` moves the proposal onto it.
 */
function DirectProposal({
  target,
  latest,
  latestYaml,
  yaml,
  fields,
  onOpen,
  onBehind,
  onCancel,
}: {
  target: ProposalTarget;
  latest: PullRequestVersionRef;
  /** The YAML of `latest`, or why it could not be read; undefined while it is read. */
  latestYaml: { yaml?: string; error?: string } | undefined;
  yaml: string;
  fields: { node: ReactNode; error: string | null };
  onOpen: OpenPullRequest;
  onBehind: (latest: PullRequestVersionRef) => void;
  onCancel: () => void;
}) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const summary = useMemo(
    () => (latestYaml?.yaml === undefined ? undefined : summarizeProposal(latestYaml.yaml, yaml)),
    [latestYaml, yaml]
  );

  let blockReason: string | null = null;
  if (latestYaml === undefined) blockReason = `Reading version ${latest.version}…`;
  else if (summary?.isEmpty) blockReason = `Nothing to propose: your text is the same as version ${latest.version}.`;
  else blockReason = fields.error;

  const submit = async () => {
    if (blockReason) return;
    setIsSubmitting(true);
    setError(null);
    try {
      await onOpen(latest, yaml);
    } catch (caught) {
      let message = messageOf(caught);
      if (caught instanceof PullRequestApiError && caught.code === 'BASE_NOT_LATEST' && caught.latest && caught.latest.id !== latest.id) {
        message += ` Review your changes against version ${caught.latest.version} and open it again.`;
        onBehind(caught.latest);
      }
      setError(message);
      setIsSubmitting(false);
    }
  };

  return (
    <>
      {latestYaml?.error !== undefined ? (
        <p className="text-xs text-tp-steel">
          Version {latest.version} of {target.name} could not be read to compare: {latestYaml.error}
        </p>
      ) : latestYaml?.yaml !== undefined ? (
        <ProposalSummary summary={summary ?? null} baseLabel={latest.version} />
      ) : null}
      {fields.node}
      <ErrorNote error={error} />
      <Footer blockReason={blockReason} isSubmitting={isSubmitting} onCancel={onCancel} onSubmit={() => void submit()} />
    </>
  );
}

/**
 * The editor's text, written on an older version (or one that is not public),
 * combined with the latest public version through the resolver: each conflict
 * is resolved by choosing a side, and the result is proposed on that version.
 * The text in the editor does not change.
 */
function CombinedProposal({
  target,
  pricingId,
  base,
  yaml,
  fields,
  onOpen,
  onCancel,
}: {
  target: ProposalTarget;
  pricingId: string;
  base: PullRequestVersionRef;
  yaml: string;
  fields: { node: ReactNode; error: string | null };
  onOpen: OpenPullRequest;
  onCancel: () => void;
}) {
  const { previewProposal } = usePricingPullRequestsApi();
  const readVersion = usePricingVersionReader();
  const resolver = useMergeResolver(
    useCallback(
      (resolutions: ConflictResolutions) =>
        previewProposal({ kind: 'text', pricingId, baseVersionId: base.id, proposedYaml: yaml }, resolutions),
      [previewProposal, pricingId, base.id, yaml]
    )
  );
  const loadLatestYaml = useCallback(
    (version: PullRequestVersionRef) => readVersion({ ...target, pricingId }, version),
    [readVersion, target, pricingId]
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { preview } = resolver;

  let blockReason = resolver.blockReason;
  if (!blockReason && preview?.outcome === 'no-changes') {
    blockReason = `Nothing to propose: version ${preview.target.version} already has these changes.`;
  }
  if (!blockReason) blockReason = fields.error;

  const submit = async () => {
    if (!preview || blockReason || !resolver.submission()) return;
    setIsSubmitting(true);
    setError(null);
    try {
      await onOpen(preview.target, resolver.resultYaml);
    } catch (caught) {
      setError(resolver.submissionFailed(caught));
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <div className="h-[30rem] min-h-0 sm:h-auto sm:min-h-[16rem] sm:flex-1">
        <PricingMergeResolver resolver={resolver} loadLatestYaml={loadLatestYaml} purpose="propose" fill />
      </div>
      <div className="shrink-0">{fields.node}</div>
      <ErrorNote error={error} />
      <Footer blockReason={blockReason} isSubmitting={isSubmitting} onCancel={onCancel} onSubmit={() => void submit()} />
    </>
  );
}

/**
 * "Propose changes" from the editor, for who may read a pricing but not publish
 * versions of it: the editor's text becomes a pull request on the latest public
 * version, which the pricing's maintainers review and merge. A text written on
 * that version is proposed as it is; one written on an older version of the
 * pricing is first combined with the latest public one, resolving conflicts.
 * The visibility and label of the version are the maintainer's choice.
 */
export default function ProposeChangesModal({
  target,
  base,
  yaml,
  onClose,
}: {
  target: ProposalTarget;
  /** The version the editor was opened on, when it is a version of `target`. */
  base: ProposalBase | null;
  yaml: string;
  onClose: () => void;
}) {
  const { listPullRequests, createPullRequest } = usePricingPullRequestsApi();
  const { getPricingBySlug } = usePricingsApi();
  const readVersion = usePricingVersionReader();
  const router = useRouter();
  const [pricingId, setPricingId] = useState<string | null>(null);
  const [proposals, setProposals] = useState<PullRequestList['proposals'] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // The latest public version, the one every pull request starts from.
  const [latest, setLatest] = useState<PullRequestVersionRef | null>(null);
  const [latestYaml, setLatestYaml] = useState<{ yaml?: string; error?: string } | undefined>(undefined);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');

  useEffect(() => {
    let active = true;
    (async () => {
      const id =
        target.pricingId ??
        (await getPricingBySlug(target.slug, target.organizationId, target.collectionSlug)).pricingId;
      const list = await listPullRequests(id, { status: 'open' });
      if (!active) return;
      setPricingId(id);
      setProposals(list.proposals);
      setLatest(list.proposals.latest);
    })().catch(() => {
      if (active) setLoadError('Pull requests are not available for this pricing right now.');
    });
    return () => {
      active = false;
    };
  }, [target, getPricingBySlug, listPullRequests]);

  // A text written on another version is combined with the latest public one.
  const combine = Boolean(base && latest && base.id !== latest.id);

  // What a text proposed as it is changes: against the latest public version.
  useEffect(() => {
    setLatestYaml(undefined);
    if (!latest || !pricingId || combine) return;
    if (base && base.id === latest.id) {
      setLatestYaml({ yaml: base.yaml });
      return;
    }
    let active = true;
    readVersion({ ...target, pricingId }, latest)
      .then(text => {
        if (active) setLatestYaml({ yaml: text });
      })
      .catch((caught: unknown) => {
        if (active) setLatestYaml({ error: caught instanceof Error ? caught.message : 'it could not be read.' });
      });
    return () => {
      active = false;
    };
  }, [latest, pricingId, combine, base, target, readVersion]);

  const open: OpenPullRequest = async (on, proposedYaml) => {
    if (!pricingId) return;
    const created = await createPullRequest({
      title: title.trim(),
      ...(description.trim() ? { description } : {}),
      source: { kind: 'text', pricingId, baseVersionId: on.id, proposedYaml },
    });
    const notices = created.warnings.map(pullRequestWarningMessage).join(' ');
    customAlert(`Pull request #${created.number} opened on ${target.name}.${notices ? ` ${notices}` : ''}`, 'success');
    onClose();
    router.push(pullRequestPath(target, created.id));
  };

  const fields = {
    node: (
      <ProposalFields title={title} description={description} onTitleChange={setTitle} onDescriptionChange={setDescription} />
    ),
    error: proposalFieldsError(title, description),
  };

  let status: string | null = null;
  if (loadError) status = loadError;
  else if (!proposals) status = 'Checking whether you can propose changes…';
  else if (!proposals.canOpen) status = pullRequestMessage(proposals.reason);
  else if (!latest) status = pullRequestMessage('NO_PUBLIC_VERSION');

  const intro = !latest
    ? `Your changes, proposed to ${target.name}. Its maintainers review them and decide whether to publish them.`
    : combine && base
      ? `You edited version ${base.version}. Pull requests start from the latest public version, ${latest.version}: your changes are combined with it here, and you choose a side for each conflict.`
      : `Based on version ${latest.version}, the latest public version. Its maintainers review your changes and decide whether to publish them.`;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      // A click outside does not close it: the title, the description and any choices
      // would go with it. Close and Cancel do.
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-3 pt-[6dvh] backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="propose-changes-title"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        transition={{ duration: 0.2, ease: 'easeOut' }}
        className={`flex w-full cursor-default flex-col gap-4 rounded-2xl border border-tp-hairline bg-tp-canvas p-5 shadow-elevation-4 sm:p-6 ${
          combine && !status ? 'max-w-[64rem] sm:h-[min(88dvh,60rem)]' : 'max-w-[42rem]'
        }`}
        onClick={event => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-tp-primary text-tp-on-primary shadow-sm">
              <FiGitPullRequest aria-hidden="true" className="h-[18px] w-[18px]" />
            </span>
            <div className="min-w-0">
              <h2 id="propose-changes-title" className="break-words font-display text-lg font-semibold leading-tight text-tp-ink">
                Propose changes to {target.name}
              </h2>
              <p className="mt-0.5 text-xs text-tp-steel">{intro}</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="cursor-pointer rounded-lg p-2 text-tp-steel transition-colors hover:bg-tp-surface hover:text-tp-ink"
          >
            <FiX aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>

        {status || !latest || !pricingId ? (
          <>
            <p className="rounded-lg border border-tp-hairline bg-tp-surface px-3 py-2 text-sm text-tp-slate">{status}</p>
            <div className="flex justify-end border-t border-tp-hairline pt-4">
              <button
                type="button"
                onClick={onClose}
                className="cursor-pointer rounded-lg border border-tp-hairline-strong bg-tp-canvas px-4 py-2 text-xs font-medium text-tp-ink transition-colors hover:bg-tp-surface"
              >
                Close
              </button>
            </div>
          </>
        ) : combine && base ? (
          <CombinedProposal
            target={target}
            pricingId={pricingId}
            base={base}
            yaml={yaml}
            fields={fields}
            onOpen={open}
            onCancel={onClose}
          />
        ) : (
          <DirectProposal
            target={target}
            latest={latest}
            latestYaml={latestYaml}
            yaml={yaml}
            fields={fields}
            onOpen={open}
            onBehind={setLatest}
            onCancel={onClose}
          />
        )}
      </motion.div>
    </motion.div>
  );
}
