import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Pricing } from 'pricing4ts';
import { analyzePricingEnforceability } from '../src/modules/core/utils/pricing-enforceability.ts';

const seed = (expression: string, serverExpression?: string): Pricing => ({
  features: {
    invites: { type: 'MANAGEMENT', valueType: 'BOOLEAN', defaultValue: true, expression, serverExpression },
    support: { type: 'SUPPORT', valueType: 'TEXT', defaultValue: 'Email' },
  },
  usageLimits: {
    seats: { type: 'NON_RENEWABLE', valueType: 'NUMERIC', trackable: true, linkedFeatures: ['invites'] },
    emails: { type: 'RENEWABLE', valueType: 'NUMERIC', period: { unit: 'DAY', value: 1 }, linkedFeatures: ['invites'] },
    depth: { type: 'NON_RENEWABLE', valueType: 'NUMERIC', trackable: false, linkedFeatures: ['invites'] },
    calls: { type: 'RENEWABLE', valueType: 'NUMERIC', period: { unit: 'DAY', value: 1 }, linkedFeatures: ['support'] },
  },
}) as Pricing;

const flag = "pricingContext['features']['invites']";
const seats = 'pricingContext.usageLimits["seats"] >= subscriptionContext.seats';
const emails = 'subscriptionContext["emails"] < pricingContext.usageLimits.emails';

test('each tracked and renewable limit is required in both expressions, in either order', () => {
  assert.equal(analyzePricingEnforceability(seed(`(${emails}) && ${flag} && ${seats}`, `${seats} && (${emails} && ${flag})`)).enforceable, true);
  const bad = analyzePricingEnforceability(seed(`${emails} && ${flag} && ${seats}`, `${seats} && ${flag}`));
  assert.deepEqual(bad.issues.map(issue => issue.path.join('.')), ['features.invites.serverExpression']);
  assert.match(bad.issues[0].message, /emails/);
});

test('mentions inside strings and optional OR conditions cannot satisfy mandatory clauses', () => {
  for (const expression of [
    `(${flag} || true) && ${seats} && ${emails}`,
    `${flag} && ${seats} && "subscriptionContext.emails < pricingContext.usageLimits.emails"`,
    `${flag} && (${seats} || ${emails})`,
    `${flag} && ${seats}; true`,
  ]) assert.equal(analyzePricingEnforceability(seed(expression)).enforceable, false);
});

test('numeric features and text functional features are reported independently of the expression', () => {
  const pricing = seed(`${flag} && ${seats} && ${emails}`);
  Object.assign(pricing.features.invites, { valueType: 'TEXT', defaultValue: 'WEEKLY' });
  Object.assign(pricing.features.support, { valueType: 'NUMERIC', defaultValue: 3 });
  assert.deepEqual(analyzePricingEnforceability(pricing).issues.map(issue => issue.path.join('.')), ['features.invites.valueType', 'features.support.valueType']);
});

test('SPACE infers a Boolean flag and all tracked numeric limits without changing the pricing', () => {
  const pricing = seed('  ', '');
  const before = structuredClone(pricing);
  const report = analyzePricingEnforceability(pricing);
  assert.deepEqual(report.issues, []);
  assert.deepEqual(report.inferred, [{
    name: 'invites',
    expression: flag + " && subscriptionContext['seats'] < pricingContext['usageLimits']['seats']" +
      " && subscriptionContext['emails'] < pricingContext['usageLimits']['emails']",
  }]);
  assert.deepEqual(pricing, before);
});

test('an inferred client rule does not excuse an incomplete server override', () => {
  const report = analyzePricingEnforceability(seed('', flag));
  assert.deepEqual(report.issues.map(issue => issue.path.join('.')), ['features.invites.serverExpression']);
});

test('an unsafe feature or tracked limit name requires an explicit rule', () => {
  for (const name of ["can't", 'line\nbreak', 'slash\\name', 'line\u2028separator']) {
    const feature = { type: 'DOMAIN', valueType: 'BOOLEAN' };
    assert.equal(analyzePricingEnforceability({ features: { [name]: feature } }).enforceable, false);
    const limit = { valueType: 'NUMERIC', trackable: true, linkedFeatures: ['timer'] };
    const pricing = { features: { timer: feature }, usageLimits: { [name]: limit } };
    assert.equal(analyzePricingEnforceability(pricing).enforceable, false);
    limit.trackable = false;
    assert.equal(analyzePricingEnforceability(pricing).enforceable, true);
  }
});
