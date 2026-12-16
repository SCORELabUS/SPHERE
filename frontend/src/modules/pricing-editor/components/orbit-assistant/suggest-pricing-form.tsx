import { useId, useState, type FormEvent } from 'react';
import { MdAutoAwesome } from 'react-icons/md';
import BetaBadge from '../../../beta/components/beta-badge';
import type { OrbitPricingStrategy, OrbitSuggestionBasis } from '../../../orbit/types/orbit';
import { useEditorOrbit } from '../../hooks/useEditorOrbit';
import {
  MAX_SUGGESTION_COSTS_CHARS,
  MAX_SUGGESTION_DESCRIPTION_CHARS,
  PRICING_STRATEGIES,
  suggestionInputProblem,
  type EditorSuggestionInput,
} from '../../services/orbit-editor';

const FIELD =
  'w-full rounded-md border border-tp-hairline-strong bg-tp-canvas px-2.5 py-2 text-[12px] text-tp-ink outline-none transition-colors placeholder:text-tp-muted focus:border-tp-primary focus:ring-2 focus:ring-tp-primary/10';

const BASES: Array<{ value: OrbitSuggestionBasis; label: string; hint: string }> = [
  { value: 'document', label: 'The pricing in the editor', hint: 'ORBIT reviews it and proposes what to change.' },
  { value: 'scratch', label: 'From scratch', hint: 'A new pricing from your description, in place of the one in the editor.' },
];

interface Props {
  /** What the user had typed, kept while the form is closed and reopened. */
  draft: EditorSuggestionInput;
  /** Takes an update of the draft, so changes made one after the other never undo each other. */
  onDraftChange: (update: (draft: EditorSuggestionInput) => EditorSuggestionInput) => void;
  onSubmit: (input: EditorSuggestionInput) => void;
  onClose: () => void;
}

/**
 * Suggest a pricing: the user describes the product (what it has and lacks, who
 * it is for) and ORBIT proposes a pricing for it, or what to change in the one
 * in the editor, by the SaaS pricing design method SPHERE checks it against.
 */
export default function SuggestPricingForm({ draft, onDraftChange, onSubmit, onClose }: Props) {
  const orbit = useEditorOrbit();
  const id = useId();
  const [touched, setTouched] = useState(false);
  const blocked = orbit.suggestionBlockedReason(draft.basis);
  const problem = suggestionInputProblem(draft);
  const set = (change: Partial<EditorSuggestionInput>) => onDraftChange(current => ({ ...current, ...change }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (problem || blocked || orbit.sending) return;
    onSubmit(draft);
  };

  return (
    <form onSubmit={submit} aria-label="Suggest a pricing" className="flex flex-col gap-3.5" noValidate>
      <div>
        <h3 className="flex items-center gap-2 font-display text-base font-normal text-tp-ink">
          <MdAutoAwesome className="h-4 w-4 text-tp-primary" aria-hidden />
          Suggest a pricing
          <BetaBadge />
        </h3>
        <p className="mt-1 text-[12px] leading-relaxed text-tp-steel">
          Describe your product and ORBIT suggests plans, features, usage limits, add-ons and prices for it. You review them as a diff before anything changes.
        </p>
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-[12px] font-medium text-tp-ink">Your product</span>
        <textarea
          name="description"
          value={draft.description}
          onChange={event => set({ description: event.target.value })}
          rows={6}
          maxLength={MAX_SUGGESTION_DESCRIPTION_CHARS}
          placeholder="What it does and for whom; what it offers and what it does not (e.g. no mobile app); how customers use it…"
          aria-invalid={touched && !!problem}
          className={`${FIELD} resize-y leading-relaxed`}
        />
        <span className="flex justify-between gap-2 text-[10px] text-tp-muted">
          <span className={touched && problem ? 'text-tp-severity-error' : ''}>{touched && problem ? problem : 'The more you say, the better it fits.'}</span>
          <span>
            {draft.description.length}/{MAX_SUGGESTION_DESCRIPTION_CHARS}
          </span>
        </span>
      </label>

      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-[12px] font-medium text-tp-ink">Start from</legend>
        {BASES.map(basis => {
          const reason = orbit.suggestionBlockedReason(basis.value);
          const unavailable = basis.value === 'document' && reason !== null;
          return (
            <label
              key={basis.value}
              className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 transition-colors ${
                draft.basis === basis.value ? 'border-tp-primary/50 bg-tp-surface' : 'border-tp-hairline'
              } ${unavailable ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-tp-surface'}`}
            >
              <input
                type="radio"
                name={`${id}-basis`}
                value={basis.value}
                checked={draft.basis === basis.value}
                disabled={unavailable}
                onChange={() => set({ basis: basis.value })}
                className="mt-0.5 cursor-pointer accent-tp-primary disabled:cursor-not-allowed"
              />
              <span className="min-w-0">
                <span className="block text-[12px] text-tp-ink">{basis.label}</span>
                <span className="block text-[11px] leading-snug text-tp-steel">{unavailable ? reason : basis.hint}</span>
              </span>
            </label>
          );
        })}
      </fieldset>

      <label className="flex flex-col gap-1">
        <span className="text-[12px] font-medium text-tp-ink">Pricing strategy</span>
        <select
          name="strategy"
          value={draft.strategy ?? ''}
          onChange={event => set({ strategy: (event.target.value || null) as OrbitPricingStrategy | null })}
          className={`${FIELD} cursor-pointer`}
        >
          <option value="">Let ORBIT choose</option>
          {PRICING_STRATEGIES.map(strategy => (
            <option key={strategy.value} value={strategy.value}>
              {strategy.label}: {strategy.hint.toLowerCase()}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-[12px] font-medium text-tp-ink">
          Cost of serving your heaviest customer <span className="font-normal text-tp-muted">(optional)</span>
        </span>
        <input
          name="costs"
          value={draft.costs}
          onChange={event => set({ costs: event.target.value })}
          maxLength={MAX_SUGGESTION_COSTS_CHARS}
          placeholder="e.g. 40 €/month of cloud for a team that uses everything"
          className={FIELD}
        />
        <span className="text-[10px] leading-snug text-tp-muted">Every plan should cover it. Without it, ORBIT assumes one and says so.</span>
      </label>

      {draft.basis === 'scratch' && orbit.suggestionBlockedReason('document') === null ? (
        <p className="rounded-lg border border-tp-severity-warning-border bg-tp-severity-warning-bg px-2.5 py-1.5 text-[11px] leading-snug text-tp-ink-tint">
          Accepting a pricing from scratch replaces the one in the editor. You can undo it afterwards.
        </p>
      ) : null}

      {blocked ? <p className="text-[11px] text-tp-steel">{blocked}</p> : null}

      <div className="flex items-center justify-end gap-1.5">
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer rounded-lg border border-tp-hairline-strong px-3 py-1.5 text-[12px] font-medium text-tp-ink transition-colors hover:bg-tp-hairline-soft"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={orbit.sending || blocked !== null}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-tp-primary px-3 py-1.5 text-[12px] font-semibold text-tp-on-primary transition-colors hover:bg-tp-primary-deep disabled:cursor-not-allowed disabled:opacity-50"
        >
          <MdAutoAwesome className="h-3.5 w-3.5" aria-hidden />
          {orbit.sending ? 'Suggesting…' : 'Suggest'}
        </button>
      </div>

      <p className="text-[10px] leading-snug text-tp-muted">
        Follows the SaaS pricing design method of García-Fernández et al. (WESOACS 2024), and SPHERE checks the result against it. Counts as one ORBIT message.
      </p>
    </form>
  );
}
