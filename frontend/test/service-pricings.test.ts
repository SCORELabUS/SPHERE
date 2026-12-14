import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  hiddenCount,
  planSummary,
  readServicePricing,
  servicePricings,
  shownPricingIndex,
  versionToRender,
  type ShownPricing,
} from '../src/modules/organization/pages/organization-detail/components/services/pricings.ts';
import type { ServiceTreePricing } from '../src/modules/organization/api/serviceTreeApi.ts';

const listed: ServiceTreePricing = {
  pricingId: 'p1',
  name: 'Buffer',
  slug: 'buffer',
  version: '2024',
  private: false,
  collection: { id: 'c1', name: 'Social', slug: 'social' },
  plans: 3,
  addOns: 1,
};

// Newest first, as GET /pricings/{org}/{slug} lists them.
const versions = [
  { version: '2025-draft', yaml: '/static/draft.yml', private: true, createdAt: '2025-01-01', analytics: { numberOfPlans: 4 } },
  { version: '2024', yaml: '/static/2024.yml', private: false, createdAt: '2024-01-01', analytics: { numberOfPlans: 3, note: 'x' } },
  { version: '2023', yaml: '/static/2023.yml', private: false, createdAt: '2023-01-01', analytics: null },
];

test('says how many plans and add-ons a pricing has, in the singular when one', () => {
  assert.equal(planSummary(3, 9), '3 plans · 9 add-ons');
  assert.equal(planSummary(1, 1), '1 plan · 1 add-on');
  assert.equal(planSummary(2, null), '2 plans');
  assert.equal(planSummary(null, undefined), null);
});

test('names only the pricings the viewer may list, keeping their place, and counts the rest', () => {
  const linked = (id: string) => (id === 'secret' ? null : { name: id.toUpperCase() });
  const { visible, hidden } = servicePricings(['a', 'secret', 'b'], linked);

  assert.deepEqual(visible, [
    { index: 0, pricingId: 'a', pricing: { name: 'A' } },
    { index: 2, pricingId: 'b', pricing: { name: 'B' } },
  ]);
  assert.equal(hidden, 1);
  assert.equal(hiddenCount(hidden), '+1 hidden');
  assert.equal(hiddenCount(0), null);
  assert.deepEqual(servicePricings(['secret'], linked), { visible: [], hidden: 1 });
});

test('renders only the pricing picked, and none until one is', () => {
  const visible = [{ index: 0 }, { index: 2 }];
  assert.equal(shownPricingIndex(visible, 2), 2);
  assert.equal(shownPricingIndex(visible, 0), 0);
  // Nothing picked: no pricing stands in for it.
  assert.equal(shownPricingIndex(visible, null), null);
  // A hidden pricing (or one gone after a save) is never shown, nor another in its place.
  assert.equal(shownPricingIndex(visible, 1), null);
  assert.equal(shownPricingIndex(visible, 7), null);
  assert.equal(shownPricingIndex([], 0), null);
});

test('renders the version the tree lists, and keeps to it when strict', () => {
  assert.equal(versionToRender(versions, '2024', false)?.version, '2024');
  assert.equal(versionToRender(versions, '2024', true)?.version, '2024');
  // Not there any more: the reader's newest version stands in, unless strict.
  assert.equal(versionToRender(versions, 'gone', false)?.version, '2025-draft');
  assert.equal(versionToRender(versions, 'gone', true), null);
  assert.equal(versionToRender([], '2024', false), null);
});

const reader = (shown: ShownPricing, strict: boolean) => {
  const calls: { pricing: Array<[string, string | null]>; text: string[] } = { pricing: [], text: [] };
  return {
    calls,
    readers: {
      strict,
      fetchPricing: async (slug: string, collectionSlug: string | null) => {
        calls.pricing.push([slug, collectionSlug]);
        return shown;
      },
      fetchText: async (path: string) => {
        calls.text.push(path);
        return `saasName: from ${path}`;
      },
    },
  };
};

test('reads the YAML of the version listed, in its collection', async () => {
  const { calls, readers } = reader({ pricingId: 'p1', versions }, true);
  const source = await readServicePricing(listed, readers);

  assert.deepEqual(calls.pricing, [['buffer', 'social']]);
  assert.deepEqual(calls.text, ['/static/2024.yml']);
  assert.deepEqual(source, {
    pricingId: 'p1',
    version: '2024',
    private: false,
    createdAt: '2024-01-01',
    // As the pricing page reads them for the Overview's details.
    analytics: { numberOfPlans: 3, note: 0 },
    yaml: 'saasName: from /static/2024.yml',
  });
});

test('a member preview never falls back to a version the member may not read', async () => {
  const gone = { ...listed, version: '2022' };
  const { calls, readers } = reader({ pricingId: 'p1', versions }, true);

  await assert.rejects(readServicePricing(gone, readers), /Version 2022 of this pricing is no longer available/);
  assert.deepEqual(calls.text, []);
});

test('the viewer\'s own read falls back to the newest version it returned', async () => {
  const gone = { ...listed, version: '2022' };
  const { readers } = reader({ pricingId: 'p1', versions: versions.slice(1) }, false);

  assert.equal((await readServicePricing(gone, readers)).version, '2024');
  await assert.rejects(
    readServicePricing(gone, reader({ pricingId: 'p1', versions: [] }, false).readers),
    /no version you can see/
  );
});

test('refuses another pricing with the same slug, and a version without a file', async () => {
  await assert.rejects(
    readServicePricing(listed, reader({ pricingId: 'other', versions }, false).readers),
    /could not be found/
  );
  await assert.rejects(
    readServicePricing(listed, reader({ pricingId: 'p1', versions: [{ version: '2024', yaml: null }] }, false).readers),
    /has no file/
  );
});
