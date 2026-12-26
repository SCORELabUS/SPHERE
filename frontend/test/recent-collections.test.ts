import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import {
  addRecentCollection,
  getRecentCollections,
  pickRecentCollections,
  type RecentItem,
} from '../src/modules/core/utils/recentItems.ts';

const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  },
});

const ACME = '63f74bf8eeed64058364b601';
const GLOBEX = '6abbe7310ca793fc1d61d5e0';
const collectionIds = Array.from({ length: 25 }, (_, i) => `6787d0facaeb2b25748b${(0xc100 + i).toString(16)}`);
const [ieee, otherIeee, pruebas] = collectionIds;

const visit = (id: string, orgId = ACME, name = 'IEEE TSC 2025') => addRecentCollection({ id, name, orgId, orgName: orgId });
const ids = () => getRecentCollections().map(item => item.id);

beforeEach(() => store.clear());

test('a collection visit is kept by its id, and opening it again moves it to the front', () => {
  // Its organization's page, a search and its permanent link (/c/:id) all record the same id.
  visit(ieee);
  visit(pruebas, ACME, 'Pruebas');
  assert.deepEqual(ids(), [pruebas, ieee]);
  visit(ieee);
  assert.deepEqual(ids(), [ieee, pruebas]);
});

test('collections that share a slug in other organizations do not replace each other', () => {
  visit(ieee, ACME);
  visit(otherIeee, GLOBEX);
  assert.deepEqual(ids(), [otherIeee, ieee]);
  assert.deepEqual(getRecentCollections().map(item => item.orgId), [GLOBEX, ACME]);
});

test('only an id is recorded, and visits stored by organization and slug are left out', () => {
  store.set('sphere:recentCollections', JSON.stringify([
    { id: `${ACME}/ieee-tsc-2025`, name: 'ieee-tsc-2025', orgId: ACME, orgName: ACME, visitedAt: '2026-12-01T00:00:00.000Z' },
  ]));
  assert.deepEqual(ids(), []);
  visit(`${ACME}/pruebas`);
  assert.deepEqual(ids(), []);
  visit(ieee);
  assert.deepEqual(ids(), [ieee]);
  assert.equal(JSON.parse(store.get('sphere:recentCollections')!).length, 1);
});

test('keeps the last 20 collections visited', () => {
  collectionIds.forEach(id => visit(id));
  assert.equal(ids().length, 20);
  assert.equal(ids()[0], collectionIds[24]);
});

test('the dashboard shows the visited collections the listing returned, in visit order, wherever they rank in it', () => {
  const recents: RecentItem[] = [pruebas, collectionIds[3], ieee, collectionIds[7]].map((id, i) => ({
    id, name: id, orgId: ACME, orgName: ACME, visitedAt: `2026-12-1${8 - i}T00:00:00.000Z`,
  }));
  // The listing answers in its own order (by name) and leaves out what the user may no longer list.
  const listed = [collectionIds[7], ieee.toUpperCase(), pruebas].map(id => ({ id, name: id }));

  const picked = pickRecentCollections(recents, listed, 3);
  assert.deepEqual(picked.map(c => c.id.toLowerCase()), [pruebas, ieee, collectionIds[7]]);
  assert.deepEqual(picked.map(c => c.visitedAt), ['2026-12-18T00:00:00.000Z', '2026-12-16T00:00:00.000Z', '2026-12-15T00:00:00.000Z']);
  assert.deepEqual(pickRecentCollections(recents, listed, 2).map(c => c.id.toLowerCase()), [pruebas, ieee]);
  assert.deepEqual(pickRecentCollections(recents, [], 3), []);
});
