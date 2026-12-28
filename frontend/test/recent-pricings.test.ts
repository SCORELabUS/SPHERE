import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import {
  addRecentPricing,
  getRecentPricings,
  isEntityId,
  pickRecentPricings,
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
const pricingIds = Array.from({ length: 25 }, (_, i) => `6abbe6cd48e777a09bba${(0x4f00 + i).toString(16)}`);
const [buffer, otherBuffer, zapier] = pricingIds;

const visit = (id: string, orgId = ACME, name = 'Buffer') => addRecentPricing({ id, name, orgId, orgName: orgId });
const ids = () => getRecentPricings().map(item => item.id);

beforeEach(() => store.clear());

test('a visit is kept by the pricing\'s identity, most recent first', () => {
  assert.ok(pricingIds.every(isEntityId));
  visit(buffer);
  visit(zapier, ACME, 'Zapier');
  assert.deepEqual(ids(), [zapier, buffer]);
});

test('opening the same pricing again moves it to the front instead of adding it twice', () => {
  // The organization's list, a collection (?collection=) and its permanent link all record its pricingId.
  visit(buffer);
  visit(zapier, ACME, 'Zapier');
  visit(buffer);
  assert.deepEqual(ids(), [buffer, zapier]);
});

test('pricings that share a slug in other organizations or collections do not replace each other', () => {
  visit(buffer, ACME);
  visit(otherBuffer, GLOBEX);
  assert.deepEqual(ids(), [otherBuffer, buffer]);
  assert.deepEqual(getRecentPricings().map(item => item.orgId), [GLOBEX, ACME]);
});

test('only a pricingId is recorded, and visits stored by organization and slug are left out', () => {
  store.set('sphere:recentPricings', JSON.stringify([
    { id: `${ACME}/box`, name: 'box', orgId: ACME, orgName: ACME, visitedAt: '2026-12-01T00:00:00.000Z' },
  ]));
  assert.deepEqual(ids(), []);
  visit(`${ACME}/zapier`);
  assert.deepEqual(ids(), []);
  visit(zapier);
  assert.deepEqual(ids(), [zapier]);
  assert.equal(JSON.parse(store.get('sphere:recentPricings')!).length, 1);
});

test('keeps the last 20 pricings visited', () => {
  pricingIds.forEach(id => visit(id));
  assert.equal(ids().length, 20);
  assert.equal(ids()[0], pricingIds[24]);
});

test('the dashboard shows the visited pricings the listing returned, in visit order, wherever they rank in it', () => {
  const recents: RecentItem[] = [zapier, pricingIds[3], buffer, pricingIds[7]].map((id, i) => ({
    id, name: id, orgId: ACME, orgName: ACME, visitedAt: `2026-12-1${8 - i}T00:00:00.000Z`,
  }));
  // The listing answers in its own order (by name) and leaves out what the user may no longer list.
  const listed = [pricingIds[7], buffer, zapier].map(pricingId => ({ pricingId, name: pricingId }));

  const picked = pickRecentPricings(recents, listed, 3);
  assert.deepEqual(picked.map(p => p.pricingId), [zapier, buffer, pricingIds[7]]);
  assert.deepEqual(picked.map(p => p.visitedAt), ['2026-12-18T00:00:00.000Z', '2026-12-16T00:00:00.000Z', '2026-12-15T00:00:00.000Z']);
  assert.deepEqual(pickRecentPricings(recents, listed, 2).map(p => p.pricingId), [zapier, buffer]);
  assert.deepEqual(pickRecentPricings(recents, [], 3), []);
});
