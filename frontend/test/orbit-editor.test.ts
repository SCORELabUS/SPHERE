import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  MAX_EDITOR_DOCUMENT_BYTES,
  MAX_EDITOR_HISTORY,
  MAX_EDITOR_PROBLEMS,
  MAX_SUGGESTION_COSTS_CHARS,
  MAX_SUGGESTION_DESCRIPTION_CHARS,
  acceptProposal,
  canUndoProposal,
  documentTooLarge,
  historyFrom,
  lineChanges,
  problemsFrom,
  reviewCounts,
  reviewRows,
  suggestionInputProblem,
  suggestionMessage,
  type EditorOrbitMessage,
  type EditorOrbitProposal,
  type EditorSuggestionInput,
} from '../src/modules/pricing-editor/services/orbit-editor.ts';
import type { OrbitPricingReview } from '../src/modules/orbit/types/orbit.ts';
import type { LintDiagnostic } from '../src/modules/pricing-editor/services/pricing2yaml/linter/types.ts';

const diagnostic = (line: number, severity: LintDiagnostic['severity'], message: string): LintDiagnostic => ({
  startLineNumber: line,
  startColumn: 1,
  endLineNumber: line,
  endColumn: 5,
  severity,
  code: 'invalid-type',
  message,
  path: 'plans.PRO.price',
});

const proposal = (status: EditorOrbitProposal['status'], base = 'a: 1\n', yaml = 'a: 2\n'): EditorOrbitProposal => ({
  yaml,
  base,
  changes: 1,
  status,
});

test('problems go errors first, then by line, at most ten, with only what ORBIT reads', () => {
  const problems = problemsFrom([
    diagnostic(9, 'warning', 'unused feature'),
    diagnostic(30, 'error', 'price must be a number'),
    diagnostic(4, 'info', 'consider a description'),
    diagnostic(12, 'error', 'unknown plan'),
  ]);
  assert.deepEqual(problems, [
    { line: 12, severity: 'error', message: 'unknown plan' },
    { line: 30, severity: 'error', message: 'price must be a number' },
    { line: 9, severity: 'warning', message: 'unused feature' },
    { line: 4, severity: 'info', message: 'consider a description' },
  ]);

  const many = Array.from({ length: 25 }, (_, index) => diagnostic(index + 1, 'warning', `w${index}`));
  assert.equal(problemsFrom(many).length, MAX_EDITOR_PROBLEMS);
});

test('the history says what became of each proposal, and keeps only the last exchanges', () => {
  const messages: EditorOrbitMessage[] = [
    { id: '1', role: 'user', content: 'Add a PRO plan' },
    { id: '2', role: 'assistant', content: 'Added PRO.', proposal: proposal('accepted') },
    { id: '3', role: 'user', content: 'Raise it to 20' },
    { id: '4', role: 'assistant', content: 'Raised.', proposal: proposal('rejected') },
    { id: '5', role: 'user', content: 'Remove BASIC' },
    { id: '6', role: 'assistant', content: 'Removed.', proposal: proposal('skipped') },
    { id: '7', role: 'user', content: 'Why?' },
    { id: '8', role: 'assistant', content: 'Because.', notice: 'A notice is not history' },
  ];
  const history = historyFrom(messages);
  assert.equal(history.length, MAX_EDITOR_HISTORY);
  assert.deepEqual(history, [
    { role: 'user', content: 'Raise it to 20' },
    { role: 'assistant', content: 'Raised.\n\n(The user rejected this change.)' },
    { role: 'user', content: 'Remove BASIC' },
    { role: 'assistant', content: 'Removed.\n\n(The user has not applied this change.)' },
    { role: 'user', content: 'Why?' },
    { role: 'assistant', content: 'Because.' },
  ]);
  assert.equal(historyFrom(messages.slice(0, 2))[1].content, 'Added PRO.\n\n(The user applied this change.)');
  // No document, YAML or patch ever goes back: only what was said.
  assert.ok(history.every(message => Object.keys(message).join() === 'role,content'));
});

test('a document over 64 KB is explained before it is sent', () => {
  assert.equal(documentTooLarge('saasName: X\n'), null);
  assert.equal(documentTooLarge('a'.repeat(MAX_EDITOR_DOCUMENT_BYTES)), null);
  // Bytes, not characters: "€" takes three.
  assert.match(documentTooLarge('€'.repeat(30_000)) ?? '', /88 KB.*up to 64 KB/);
});

test('a proposal is accepted only on the document it was made from', () => {
  const pending = proposal('pending', 'a: 1\n', 'a: 2\n');
  assert.deepEqual(acceptProposal('a: 1\n', pending), { status: 'accepted', value: 'a: 2\n' });
  assert.deepEqual(acceptProposal('a: 1\nb: 3\n', pending), { status: 'stale', value: 'a: 1\nb: 3\n' });
});

test('undo puts the document back only while the editor still holds the proposal', () => {
  assert.equal(canUndoProposal('a: 2\n', proposal('accepted')), true);
  assert.equal(canUndoProposal('a: 2\nb: 1\n', proposal('accepted')), false);
  assert.equal(canUndoProposal('a: 2\n', proposal('rejected')), false);
  assert.equal(canUndoProposal('a: 2\n', proposal('undone')), false);
});

test('line changes count what a diff shows', () => {
  const before = 'saasName: X\nplans:\n  BASIC:\n    price: 0\n  GOLD:\n    price: 10\n';
  assert.deepEqual(lineChanges(before, before), { added: 0, removed: 0 });
  assert.deepEqual(lineChanges(before, before.replace('price: 10', 'price: 12')), { added: 1, removed: 1 });
  assert.deepEqual(lineChanges(before, `${before}  PLATINUM:\n    price: 20\n`), { added: 2, removed: 0 });
  assert.deepEqual(lineChanges(before, before.replace('  BASIC:\n    price: 0\n', '')), { added: 0, removed: 2 });
  // Moving a block counts it once removed and once added, and Windows line endings change nothing.
  assert.deepEqual(lineChanges('a: 1\nb: 2\nc: 3\n', 'c: 3\na: 1\nb: 2\n'), { added: 1, removed: 1 });
  assert.deepEqual(lineChanges('a: 1\r\nb: 2\r\n', 'a: 1\nb: 2\n'), { added: 0, removed: 0 });
});

const input = (change: Partial<EditorSuggestionInput> = {}): EditorSuggestionInput => ({
  basis: 'scratch',
  description: 'A clinic app for vets.',
  strategy: null,
  costs: '',
  ...change,
});

test('a suggestion shows in the conversation as what the user asked for', () => {
  assert.equal(suggestionMessage(input()), 'Suggest a pricing for my product from scratch.\n\nA clinic app for vets.');
  assert.equal(
    suggestionMessage(input({ basis: 'document', description: '  Vets.  ', strategy: 'demand-driven', costs: ' 30 € a month ' })),
    'Suggest how to change this pricing for my product.\n\nVets.\n\nPricing strategy: demand-driven.\n\nOperating costs: 30 € a month'
  );
});

test('a suggestion needs a description, and keeps to the server\'s limits', () => {
  assert.equal(suggestionInputProblem(input()), null);
  assert.equal(suggestionInputProblem(input({ description: '   ' })), 'Describe your product first.');
  assert.match(suggestionInputProblem(input({ description: 'x'.repeat(MAX_SUGGESTION_DESCRIPTION_CHARS + 1) }))!, /at most 4000/);
  assert.match(suggestionInputProblem(input({ costs: 'x'.repeat(MAX_SUGGESTION_COSTS_CHARS + 1) }))!, /at most 500/);
});

const review = (checks: Array<[string, OrbitPricingReview['checks'][number]['status'], string[]?]>): OrbitPricingReview => ({
  plans: [],
  addOns: [],
  commonFeatures: [],
  keyFeatures: [],
  growingLimits: [],
  unreachableFeatures: [],
  configurationSpace: { size: 1, exact: true },
  checks: checks.map(([id, status, findings = []]) => ({
    id,
    title: id,
    status,
    findings: findings.map(message => ({ severity: 'warning' as const, message })),
  })),
});

test('the review shows the proposal\'s checks, with what each was in the pricing in the editor', () => {
  const before = review([['plans', 'warn'], ['billing', 'tip'], ['add-ons', 'skip'], ['tiers', 'pass']]);
  const after = review([['plans', 'pass'], ['billing', 'tip', ['Offer annual billing.']], ['add-ons', 'warn'], ['common', 'skip'], ['tiers', 'fail']]);

  assert.deepEqual(reviewRows({ before, after }), [
    { id: 'plans', title: 'plans', status: 'pass', before: 'warn', findings: [] },
    { id: 'billing', title: 'billing', status: 'tip', before: null, findings: ['Offer annual billing.'] },
    // It did not apply before: nothing to compare with.
    { id: 'add-ons', title: 'add-ons', status: 'warn', before: null, findings: [] },
    { id: 'tiers', title: 'tiers', status: 'fail', before: 'pass', findings: [] },
  ]);
  assert.deepEqual(reviewRows({ before: null, after }).map(row => row.before), [null, null, null, null]);
  assert.deepEqual(reviewRows({ before, after: null }), []);

  assert.deepEqual(reviewCounts(reviewRows({ before, after })), [
    { status: 'fail', count: 1 },
    { status: 'warn', count: 1 },
    { status: 'tip', count: 1 },
    { status: 'pass', count: 1 },
  ]);
});
