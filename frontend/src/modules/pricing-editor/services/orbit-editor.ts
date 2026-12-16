/**
 * ORBIT in the pricing editor: what the editor sends with each message and how
 * it keeps track of ORBIT's proposals. Pure functions, so they can be tested
 * without the editor.
 *
 * Each message costs one call to the language model, and ORBIT is shared with
 * HARVEY, so the editor sends only what the answer needs: the document as it is
 * now, a few lint problems and the last exchanges as text. Earlier documents and
 * proposals are never sent again; the history only says what became of them.
 */

import type {
  OrbitEditorHistoryMessage,
  OrbitEditorProblem,
  OrbitPricingReview,
  OrbitPricingStrategy,
  OrbitReviewStatus,
  OrbitSuggestionBasis,
} from '../../orbit/types/orbit';
import type { LintDiagnostic } from './pricing2yaml/linter/types';

/** The server's limits (`OrbitEditorService`), checked here first to explain them. */
export const MAX_EDITOR_DOCUMENT_BYTES = 64 * 1024;
export const MAX_EDITOR_MESSAGE_CHARS = 4000;
export const MAX_EDITOR_PROBLEMS = 10;
export const MAX_EDITOR_HISTORY = 6;
export const MAX_SUGGESTION_DESCRIPTION_CHARS = 4000;
export const MAX_SUGGESTION_COSTS_CHARS = 500;

/**
 * - `pending`: waiting for the user to accept or reject it.
 * - `accepted`: it is in the editor.
 * - `undone`: it was accepted, then put back as it was.
 * - `rejected`: the user turned it down.
 * - `stale`: the document changed before it was reviewed, so it no longer applies.
 * - `skipped`: the user sent another message instead of reviewing it.
 */
export type EditorProposalStatus = 'pending' | 'accepted' | 'undone' | 'rejected' | 'stale' | 'skipped';

export interface EditorOrbitProposal {
  /** The whole document as ORBIT would leave it. */
  yaml: string;
  /** The document it was made from: it only applies while the editor still holds it. */
  base: string;
  changes: number;
  status: EditorProposalStatus;
}

export interface EditorOrbitMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  proposal?: EditorOrbitProposal;
  /** Something to know about the answer, such as problems its proposal leaves. */
  notice?: string | null;
  /** A suggested pricing: SPHERE's review of the pricing before it (null from scratch) and of the proposal. */
  review?: { before: OrbitPricingReview | null; after: OrbitPricingReview | null };
}

/** What the user asks for in Suggest a pricing. */
export interface EditorSuggestionInput {
  basis: OrbitSuggestionBasis;
  description: string;
  strategy: OrbitPricingStrategy | null;
  costs: string;
}

export const PRICING_STRATEGIES: Array<{ value: OrbitPricingStrategy; label: string; hint: string }> = [
  { value: 'demand-driven', label: 'Demand-driven', hint: 'From the value customers perceive' },
  { value: 'penetration', label: 'Penetration', hint: 'Low prices to win price-sensitive customers' },
  { value: 'skimming', label: 'Skimming', hint: 'High prices first, lowered later' },
];

/**
 * The request as it shows in the conversation, and as later messages send it
 * back in their history, so ORBIT knows what the product is when asked to
 * adjust its suggestion.
 */
export function suggestionMessage(input: EditorSuggestionInput): string {
  const strategy = PRICING_STRATEGIES.find(item => item.value === input.strategy);
  const lines = [
    input.basis === 'scratch' ? 'Suggest a pricing for my product from scratch.' : 'Suggest how to change this pricing for my product.',
    '',
    input.description.trim(),
  ];
  if (strategy) lines.push('', `Pricing strategy: ${strategy.label.toLowerCase()}.`);
  if (input.costs.trim()) lines.push('', `Operating costs: ${input.costs.trim()}`);
  return lines.join('\n');
}

/** Why a suggestion cannot be asked for yet, or null when it can (the server checks the same). */
export function suggestionInputProblem(input: EditorSuggestionInput): string | null {
  const description = input.description.trim();
  if (!description) return 'Describe your product first.';
  if (description.length > MAX_SUGGESTION_DESCRIPTION_CHARS) {
    return `The description is at most ${MAX_SUGGESTION_DESCRIPTION_CHARS} characters.`;
  }
  if (input.costs.trim().length > MAX_SUGGESTION_COSTS_CHARS) return `The costs are at most ${MAX_SUGGESTION_COSTS_CHARS} characters.`;
  return null;
}

const STATUS_RANK: Record<OrbitReviewStatus, number> = { fail: 0, warn: 1, tip: 2, pass: 3, skip: 4 };

export interface ReviewRow {
  id: string;
  title: string;
  status: OrbitReviewStatus;
  /** The status the pricing in the editor had, when it differs from the proposal's. */
  before: OrbitReviewStatus | null;
  findings: string[];
}

/** The proposal's checks to show, with what each was before the suggestion; checks that do not apply are left out. */
export function reviewRows(review: { before: OrbitPricingReview | null; after: OrbitPricingReview | null }): ReviewRow[] {
  if (!review.after) return [];
  const earlier = new Map((review.before?.checks ?? []).map(check => [check.id, check.status]));
  return review.after.checks
    .filter(check => check.status !== 'skip')
    .map(check => {
      const before = earlier.get(check.id) ?? null;
      return {
        id: check.id,
        title: check.title,
        status: check.status,
        before: before && before !== check.status && before !== 'skip' ? before : null,
        findings: check.findings.map(finding => finding.message),
      };
    });
}

/** How many checks the proposal passes, and how many leave a warning, a tip or a failure, worst first. */
export function reviewCounts(rows: readonly ReviewRow[]): Array<{ status: OrbitReviewStatus; count: number }> {
  const counts = new Map<OrbitReviewStatus, number>();
  for (const row of rows) counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
  return [...counts.entries()]
    .sort(([a], [b]) => STATUS_RANK[a] - STATUS_RANK[b])
    .map(([status, count]) => ({ status, count }));
}

const SEVERITY_ORDER: Record<OrbitEditorProblem['severity'], number> = { error: 0, warning: 1, info: 2 };

/** The linter's problems that go with a message: errors first, then by line, at most ten. */
export function problemsFrom(diagnostics: readonly LintDiagnostic[]): OrbitEditorProblem[] {
  return [...diagnostics]
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.startLineNumber - b.startLineNumber)
    .slice(0, MAX_EDITOR_PROBLEMS)
    .map(diagnostic => ({ line: diagnostic.startLineNumber, severity: diagnostic.severity, message: diagnostic.message }));
}

const OUTCOMES: Record<EditorProposalStatus, string> = {
  pending: 'The user has not applied this change.',
  skipped: 'The user has not applied this change.',
  stale: 'The user has not applied this change.',
  rejected: 'The user rejected this change.',
  accepted: 'The user applied this change.',
  undone: 'The user applied this change, then undid it.',
};

/**
 * The last exchanges, as the model reads them: what each side said and, for a
 * proposal, whether the user applied it. The document it sees is always the
 * current one, so it needs nothing else to know where things stand.
 */
export function historyFrom(messages: readonly EditorOrbitMessage[]): OrbitEditorHistoryMessage[] {
  return messages.slice(-MAX_EDITOR_HISTORY).map(message => ({
    role: message.role,
    content: message.proposal ? `${message.content}\n\n(${OUTCOMES[message.proposal.status]})` : message.content,
  }));
}

/** Why the document cannot go to ORBIT, or null when it can. */
export function documentTooLarge(yaml: string): string | null {
  const bytes = new TextEncoder().encode(yaml).length;
  if (bytes <= MAX_EDITOR_DOCUMENT_BYTES) return null;
  return `This pricing is ${Math.ceil(bytes / 1024)} KB; ORBIT works on pricings of up to ${MAX_EDITOR_DOCUMENT_BYTES / 1024} KB.`;
}

/**
 * What accepting does to the editor: it takes the proposal only while the editor
 * still holds the document ORBIT read, so a change made meanwhile is never lost.
 */
export function acceptProposal(current: string, proposal: EditorOrbitProposal): { status: 'accepted' | 'stale'; value: string } {
  return current === proposal.base ? { status: 'accepted', value: proposal.yaml } : { status: 'stale', value: current };
}

/** Undoing puts the document back only while it is still exactly the proposal. */
export function canUndoProposal(current: string, proposal: EditorOrbitProposal): boolean {
  return proposal.status === 'accepted' && current === proposal.yaml && proposal.base !== proposal.yaml;
}

/** Lines added and removed from one text to the other, for the proposal's summary. */
export function lineChanges(before: string, after: string): { added: number; removed: number } {
  const a = before.replace(/\r\n/g, '\n').split('\n');
  const b = after.replace(/\r\n/g, '\n').split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const left = a.slice(start, endA);
  const right = b.slice(start, endB);
  if (left.length === 0 || right.length === 0) return { added: right.length, removed: left.length };
  // Too large a middle to compare line by line: count it all as changed.
  if (left.length * right.length > 4_000_000) return { added: right.length, removed: left.length };

  // Longest common subsequence of the lines in between, one row at a time.
  let previous = new Array<number>(right.length + 1).fill(0);
  for (let i = 1; i <= left.length; i++) {
    const row = new Array<number>(right.length + 1).fill(0);
    for (let j = 1; j <= right.length; j++) {
      row[j] = left[i - 1] === right[j - 1] ? previous[j - 1] + 1 : Math.max(previous[j], row[j - 1]);
    }
    previous = row;
  }
  const common = previous[right.length];
  return { added: right.length - common, removed: left.length - common };
}
