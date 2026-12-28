import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  AMINT_FEATURE,
  HARVEY_FEATURE,
  ORBIT_FEATURE,
  PROVIDER_PRESETS,
  baseUrlProblem,
  choiceKey,
  featuresUsing,
  keyFields,
  listed,
  matchingModels,
  modelChoices,
  modelInUse,
  otherChoices,
  reasoningLevels,
  suggestedName,
} from '../src/modules/ai-models/utils/ai-models.ts';
import { ALPHA, BETA, features, provider, settings, uses } from './fake-ai-models.ts';

test('every preset has a usable base URL and an example model', () => {
  assert.equal(new Set(PROVIDER_PRESETS.map(preset => preset.id)).size, PROVIDER_PRESETS.length);
  for (const preset of PROVIDER_PRESETS) {
    assert.equal(baseUrlProblem(preset.baseUrl), null, preset.id);
    assert.ok(!preset.baseUrl.endsWith('/'), preset.id);
    assert.ok(preset.modelHint, preset.id);
  }
});

test('says what is wrong with a base URL', () => {
  assert.equal(baseUrlProblem('https://llm.example.com/v1'), null);
  for (const url of ['', 'api.example.com', 'ftp://a.com', 'https://user:pass@a.com', 'https://a.com/v1?key=1']) {
    assert.ok(baseUrlProblem(url), url);
  }
});

test('sends a key typed or none, and leaves a stored one where it is', () => {
  assert.deepEqual(keyFields({ kind: 'typed', value: ' sk-1 ' }), { apiKey: 'sk-1' });
  assert.deepEqual(keyFields({ kind: 'typed', value: ' ' }), { apiKey: null });
  assert.deepEqual(keyFields({ kind: 'none' }), { apiKey: null });
  assert.deepEqual(keyFields({ kind: 'stored' }), {});
});

test('names a provider after its preset or its host, and tells two of the same apart', () => {
  assert.equal(suggestedName('anthropic', '', []), 'Claude');
  assert.equal(suggestedName('anthropic', '', ['Claude', 'Claude 2']), 'Claude 3');
  assert.equal(suggestedName('custom', 'https://llm.example.com/v1', []), 'llm.example.com');
  assert.equal(suggestedName('custom', '', []), '');
});

test('each feature has its own model', () => {
  const some = settings({
    providers: [ALPHA, BETA],
    features: features({ orbit: uses(ALPHA), harvey: uses(ALPHA, { own: false }), amint: uses(BETA, { reasoning: 'high' }) }),
  });
  assert.equal(modelInUse(some, ORBIT_FEATURE)?.label, 'Alpha · gpt-6-luna');
  assert.equal(modelInUse(some, HARVEY_FEATURE), null);
  assert.equal(modelInUse(some, AMINT_FEATURE)?.label, 'Beta · openai/gpt-oss-120b');
  assert.equal(modelInUse(null, ORBIT_FEATURE), null);
  // Its provider went away in another tab.
  assert.equal(modelInUse({ ...some, providers: [BETA] }, ORBIT_FEATURE), null);

  assert.deepEqual(featuresUsing(some, 'alpha').map(feature => feature.name), ['ORBIT']);
  assert.deepEqual(featuresUsing(some, 'beta', 'another'), []);
});

test('offers every model at hand but the one in use, SPHERE’s first', () => {
  const two = provider({ models: ['gpt-6-luna', 'gpt-6.2-sol'] });
  const locked = { ...BETA, apiKey: { last4: null, readable: false } };
  const some = settings({ providers: [two, BETA], features: features({ orbit: uses(two) }) });
  const labels = (options: ReturnType<typeof otherChoices>) => options.map(option => option?.label ?? null);
  assert.deepEqual(labels(otherChoices(some, modelInUse(some, ORBIT_FEATURE))), [
    null,
    'Alpha · gpt-6.2-sol',
    'Beta · openai/gpt-oss-120b',
  ]);
  assert.equal(otherChoices(some, null).length, 3);
  assert.deepEqual(modelChoices(settings({ providers: [two, locked] })).map(choiceKey), ['alpha gpt-6-luna', 'alpha gpt-6.2-sol']);
});

test('offers the reasoning levels of the model when its provider lists them', () => {
  const catalog = [{ id: 'thinks', reasoning: ['low' as const, 'high' as const] }, { id: 'does-not', reasoning: [] }, { id: 'unknown' }];
  assert.deepEqual(reasoningLevels(BETA, 'thinks', catalog), ['low', 'high']);
  assert.deepEqual(reasoningLevels(BETA, 'does-not', catalog), []);
  assert.deepEqual(reasoningLevels(BETA, 'unknown', catalog), BETA.reasoning);
  assert.deepEqual(reasoningLevels(BETA, 'typed-by-hand', []), BETA.reasoning);
});

test('lists names as one would say them', () => {
  assert.deepEqual([[], ['A'], ['A', 'B'], ['A', 'B', 'C']].map(listed), ['', 'A', 'A and B', 'A, B and C']);
});

test('finds a provider’s models by id or name, and shows them all again once one is picked', () => {
  const models = [
    { id: 'claude-opus-5-6', name: 'Claude Opus 5.6' },
    { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' },
    { id: 'other' },
  ];
  assert.deepEqual(matchingModels(models, 'haiku').map(item => item.id), ['claude-haiku-5-5']);
  assert.deepEqual(matchingModels(models, 'Claude 5.6').map(item => item.id), ['claude-opus-5-6']);
  assert.equal(matchingModels(models, '').length, 3);
  assert.equal(matchingModels(models, 'other').length, 3);
  assert.equal(matchingModels(models, 'nothing').length, 0);
});
