import { useMemo } from 'react';
import { FiAlertTriangle, FiCheck, FiCornerUpLeft, FiEye, FiX } from 'react-icons/fi';
import { lineChanges, type EditorOrbitMessage, type EditorProposalStatus } from '../../services/orbit-editor';

interface Props {
  message: EditorOrbitMessage;
  onReview: () => void;
  onAccept: () => void;
  onReject: () => void;
  onUndo: () => void;
  canUndo: boolean;
}

const OUTCOMES: Record<Exclude<EditorProposalStatus, 'pending'>, { label: string; className: string }> = {
  accepted: { label: 'Applied to the editor', className: 'text-tp-severity-success' },
  undone: { label: 'Applied, then undone', className: 'text-tp-steel' },
  rejected: { label: 'Rejected', className: 'text-tp-steel' },
  stale: { label: 'Not applied: the pricing changed before you reviewed it', className: 'text-tp-steel' },
  skipped: { label: 'Not applied', className: 'text-tp-steel' },
};

/** What ORBIT proposed in a message, and what became of it. */
export default function OrbitProposalCard({ message, onReview, onAccept, onReject, onUndo, canUndo }: Props) {
  const proposal = message.proposal;
  const counts = useMemo(() => (proposal ? lineChanges(proposal.base, proposal.yaml) : null), [proposal]);

  if (!proposal || !counts) {
    return message.notice ? <Notice text={message.notice} /> : null;
  }

  const outcome = proposal.status === 'pending' ? null : OUTCOMES[proposal.status];

  return (
    <div data-proposal-status={proposal.status} className="mt-2 w-full min-w-[15rem] rounded-xl border border-tp-hairline bg-tp-canvas px-3 py-2.5 text-[12px] text-tp-ink shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">Proposed change</span>
        <span className="font-mono text-[11px]">
          <span className="text-tp-severity-success">+{counts.added}</span>{' '}
          <span className="text-tp-severity-error">−{counts.removed}</span>
        </span>
      </div>

      {message.notice ? <Notice text={message.notice} /> : null}

      {proposal.status === 'pending' ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={onReview}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-tp-hairline-strong px-2.5 py-1 font-medium text-tp-ink transition-colors hover:bg-tp-hairline-soft"
          >
            <FiEye className="h-3.5 w-3.5" />
            Review
          </button>
          <button
            type="button"
            onClick={onReject}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-tp-hairline-strong px-2.5 py-1 font-medium text-tp-ink transition-colors hover:bg-tp-hairline-soft"
          >
            <FiX className="h-3.5 w-3.5" />
            Reject
          </button>
          <button
            type="button"
            onClick={onAccept}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-tp-primary px-2.5 py-1 font-semibold text-tp-on-primary transition-colors hover:bg-tp-primary-deep"
          >
            <FiCheck className="h-3.5 w-3.5" />
            Accept
          </button>
        </div>
      ) : (
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <span className={outcome!.className}>{outcome!.label}</span>
          {canUndo ? (
            <button
              type="button"
              onClick={onUndo}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 font-medium text-tp-steel transition-colors hover:bg-tp-hairline-soft hover:text-tp-ink"
            >
              <FiCornerUpLeft className="h-3.5 w-3.5" />
              Undo
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}

function Notice({ text }: { text: string }) {
  return (
    <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-tp-severity-warning-border bg-tp-severity-warning-bg px-2 py-1.5 text-[11px] leading-snug text-tp-ink-tint">
      <FiAlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-tp-severity-warning" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
    </p>
  );
}
