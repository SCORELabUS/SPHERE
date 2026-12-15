import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editorSourceFromNavigation } from '../src/modules/pricing-editor/services/pricing-loading.ts';

const publishedPricing = {
  organizationId: 'lab', slug: 'petclinic', collectionSlug: 'samples', name: 'Petclinic', version: '2024', yaml: '/static/pricing.yml',
};

test('reuses card metadata only for the same source, collection and version', () => {
  const state = { publishedPricing };
  const query = new URLSearchParams('source=lab/petclinic&version=2024&collection=samples');
  assert.deepEqual(editorSourceFromNavigation(state, query), publishedPricing);
  assert.equal(editorSourceFromNavigation(null, query), undefined);
  query.set('version', '2023');
  assert.equal(editorSourceFromNavigation(state, query), undefined);
  query.set('version', '2024');
  query.set('collection', 'another');
  assert.equal(editorSourceFromNavigation(state, query), undefined);
});
