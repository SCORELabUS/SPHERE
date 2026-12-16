import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  MAX_EDITOR_DOCUMENT_BYTES,
  MAX_EDITOR_HISTORY,
  MAX_EDITOR_PROBLEMS,
  acceptProposal,
  canUndoProposal,
  documentTooLarge,
  historyFrom,
  lineChanges,
  problemsFrom,
  type EditorOrbitMessage,
  type EditorOrbitProposal,
} from '../src/modules/pricing-editor/services/orbit-editor.ts';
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
