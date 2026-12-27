import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { CollectionImport } from '../src/modules/collection-import/types.ts';
import {
  collectionProgress,
  importHeadline,
  importPercent,
  importSummary,
  isImportActive,
  mergeImports,
  progressText,
  readDismissed,
  writeDismissed,
} from '../src/modules/collection-import/utils/collection-import.ts';

const job = (overrides: Partial<CollectionImport> = {}): CollectionImport => ({
  id: 'a',
  status: 'processing',
  organizationId: 'org',
  collection: { id: 'c1', name: 'Dataset', slug: 'dataset' },
  total: 167,
  processed: 31,
  added: 25,
  pricingsWithErrors: [],
  error: null,
  createdAt: '2026-12-20T10:00:00.000Z',
  startedAt: '2026-12-20T10:00:01.000Z',
  finishedAt: null,
  ...overrides,
});

test('an upload is active while it waits or adds pricings', () => {
  assert.equal(isImportActive(job({ status: 'pending' })), true);
  assert.equal(isImportActive(job({ status: 'processing' })), true);
  assert.equal(isImportActive(job({ status: 'done' })), false);
  assert.equal(isImportActive(job({ status: 'failed' })), false);
});

test('progress is a bounded percentage, and an empty ZIP counts as finished', () => {
  assert.equal(importPercent({ processed: 31, total: 167 }), 19);
  assert.equal(importPercent({ processed: 200, total: 167 }), 100);
  assert.equal(importPercent({ processed: 0, total: 0 }), 100);
  assert.equal(progressText({ processed: 1, total: 1 }), '1 of 1 pricing');
  assert.equal(progressText({ processed: 31, total: 167 }), '31 of 167 pricings');
});

test('each state reads as a headline and, once over, a summary of what was left out', () => {
  assert.equal(importHeadline(job({ status: 'pending' })), 'Waiting for its turn');
  assert.equal(importHeadline(job()), 'Adding pricings · 31 of 167 pricings');
  assert.equal(importHeadline(job({ status: 'done' })), 'Uploaded');
  const errors = [{ name: 'box/2021.yml', error: 'dead features' }];
  assert.equal(importHeadline(job({ status: 'done', pricingsWithErrors: errors })), 'Uploaded with errors');
  assert.equal(importHeadline(job({ status: 'failed' })), 'Upload stopped');

  assert.equal(importSummary(job({ status: 'done', added: 167, processed: 167 })), 'Every pricing of the ZIP was added.');
  assert.equal(
    importSummary(job({ status: 'done', added: 126, processed: 167, pricingsWithErrors: [...errors, ...errors] })),
    '126 of 167 pricings were added. 2 files could not be added.'
  );
  assert.equal(
    importSummary(job({ status: 'failed', added: 1, total: 1, error: 'The collection was deleted.' })),
    'The collection was deleted. 1 of 1 pricing was added.'
  );
});

test('a collection shows the live progress of an upload followed here, else what its listing read', () => {
  const importing = { importId: 'a', processed: 3, total: 10 };
  assert.deepEqual(collectionProgress(importing, undefined), { processed: 3, total: 10 });
  assert.deepEqual(collectionProgress(importing, job({ processed: 7, total: 10 })), { processed: 7, total: 10 });
  // Ended while followed: the listing read before is stale.
  assert.equal(collectionProgress(importing, job({ status: 'done' })), null);
  assert.equal(collectionProgress(undefined, undefined), null);
});

test('fresh reads replace what is known, newest upload first', () => {
  const older = job({ id: 'old', createdAt: '2026-12-19T10:00:00.000Z' });
  const newer = job({ id: 'new', createdAt: '2026-12-20T10:00:00.000Z' });
  const merged = mergeImports([older], [newer, { ...older, status: 'done' }]);
  assert.deepEqual(merged.map(item => [item.id, item.status]), [['new', 'processing'], ['old', 'done']]);
});

test('dismissed reports are kept in the browser, ignoring anything unreadable', () => {
  const store = new Map<string, string>();
  const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) };
  assert.deepEqual([...readDismissed(storage)], []);
  writeDismissed(storage, new Set(['a', 'b']));
  assert.deepEqual([...readDismissed(storage)], ['a', 'b']);
  store.set('sphere.collectionImports.dismissed', '{broken');
  assert.deepEqual([...readDismissed(storage)], []);
  store.set('sphere.collectionImports.dismissed', '["a", 3]');
  assert.deepEqual([...readDismissed(storage)], ['a']);
  assert.deepEqual([...readDismissed(undefined)], []);
});
