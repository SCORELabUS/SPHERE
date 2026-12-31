import { describe, expect, it } from 'vitest';
import { lintPricing2Yaml } from './index';

const pricing = `saasName: Checklist Lab
syntaxVersion: "3.1"
version: "1.0"
createdAt: "2026-12-14"
currency: EUR
features:
  "quota.read":
    type: DOMAIN
    valueType: BOOLEAN
    defaultValue: true
    expression: pricingContext.features["quota.read"]
    serverExpression: pricingContext.features["quota.read"] && subscriptionContext.daily < pricingContext.usageLimits.daily
  priority:
    type: SUPPORT
    valueType: TEXT
    defaultValue: Basic
usageLimits:
  daily:
    type: RENEWABLE
    valueType: NUMERIC
    defaultValue: 100
    unit: request
    period: { value: 1, unit: DAY }
    linkedFeatures: ["quota.read"]
plans:
  BASE:
    price: 0
    unit: organization/month
    features: null
`;

const warnings = (text: string) => lintPricing2Yaml(text, { enforceability: true }).diagnostics.filter(diagnostic => diagnostic.code === 'pricing-not-enforceable');

describe('enforceability in the editor linter', () => {
  it('keeps enforcement diagnostics off by default and still checks invalid YAML', () => {
    expect(lintPricing2Yaml(pricing).diagnostics).not.toContainEqual(expect.objectContaining({ code: 'pricing-not-enforceable' }));
    expect(lintPricing2Yaml(pricing.replace('features:', 'features: [')).hasSyntaxError).toBe(true);
  });

  it('marks the exact line of an expression missing a limit comparison as a warning', () => {
    const line = pricing.split('\n').findIndex(text => text.startsWith('    expression:')) + 1;
    expect(warnings(pricing)).toEqual([expect.objectContaining({
      path: 'features.quota.read.expression',
      severity: 'warning',
      message: expect.stringContaining('daily'),
      startLineNumber: line,
    })]);
  });

  it('clears the warning after the comparison is added and accepts an optional extra-functional expression', () => {
    const corrected = pricing.replace('    expression: pricingContext.features["quota.read"]',
      '    expression: pricingContext.features["quota.read"] && pricingContext.usageLimits.daily >= subscriptionContext.daily');
    expect(warnings(corrected)).toEqual([]);
  });

  it('accepts an inferred Boolean expression with a linked daily limit', () => {
    expect(warnings(pricing.replace(/^    (?:expression|serverExpression): .*\n/gm, ''))).toEqual([]);
  });

  it('points a missing expression at the feature key and underlines a non-Boolean value type', () => {
    const text = pricing.replace('    expression: pricingContext.features["quota.read"]\n', '')
      .replace('valueType: BOOLEAN\n    defaultValue: true', 'valueType: NUMERIC\n    defaultValue: 3');
    const lines = text.split('\n');
    expect(warnings(text)).toEqual([
      expect.objectContaining({
        path: 'features.quota.read.expression', startLineNumber: lines.findIndex(line => line.includes('"quota.read":')) + 1,
      }),
      expect.objectContaining({
        path: 'features.quota.read.valueType', startLineNumber: lines.findIndex(line => line.includes('valueType: NUMERIC')) + 1,
      }),
    ]);
  });

  it('leaves malformed expressions and malformed YAML to the existing errors', () => {
    const malformed = pricing.replace('    expression: pricingContext.features["quota.read"]', '    expression: 123');
    expect(lintPricing2Yaml(malformed).diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ severity: 'error', path: 'features.quota.read.expression' }),
    ]));
    expect(warnings(malformed)).toEqual([]);
    expect(warnings(pricing.replace('features:', 'features: ['))).toEqual([]);
  });
});
