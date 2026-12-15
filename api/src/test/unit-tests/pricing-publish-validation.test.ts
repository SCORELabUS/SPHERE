import { describe, expect, it } from 'vitest';
import yaml from 'js-yaml';
import { PricingService, retrievePricingFromText } from 'pricing4ts/server';
import { checkPricingPublishData } from '../../main/utils/pricing-publish-validation';

const PRICING = `saasName: Radar
syntaxVersion: "3.1"
version: "1.0"
createdAt: "2026-12-14"
currency: EUR
features:
  customEscalationPolicies:
    type: MANAGEMENT
    valueType: BOOLEAN
    defaultValue: false
  dataRetentionMonths:
    type: INFORMATION
    valueType: NUMERIC
    defaultValue: 3
usageLimits:
  maxEscalationLevels:
    type: NON_RENEWABLE
    valueType: NUMERIC
    defaultValue: 1
    trackable: false
    linkedFeatures: [customEscalationPolicies]
plans:
  FREE:
    price: 0
    unit: organization/month
    features: null
  PRO:
    price: 49
    unit: organization/month
    features:
      customEscalationPolicies: {value: true}
      dataRetentionMonths: {value: 24}
addOns:
  extraLevels:
    price: 9
    unit: pack/month
    availableFor: [PRO]
    subscriptionConstraints: {min: 1, max: 20, step: 1}
    usageLimitsExtensions:
      maxEscalationLevels: {value: 2}
`;

function issues(text: string) {
  return checkPricingPublishData(yaml.load(text), retrievePricingFromText(text));
}

describe('pricing data before publication', () => {
  it('reports ignored field names and an inherited limit linked only to a disabled feature', () => {
    expect(issues(PRICING)).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'plans.FREE.usageLimits.maxEscalationLevels', message: expect.stringContaining('Effective value 1') }),
      expect.objectContaining({ path: 'addOns.extraLevels.subscriptionConstraints.min', message: expect.stringContaining('minQuantity') }),
      expect.objectContaining({ path: 'addOns.extraLevels.subscriptionConstraints.max', message: expect.stringContaining('maxQuantity') }),
      expect.objectContaining({ path: 'addOns.extraLevels.subscriptionConstraints.step', message: expect.stringContaining('quantityStep') }),
    ]));
  });

  it('respects an explicit zero over a positive default and accepts canonical quantity fields', () => {
    const corrected = PRICING
      .replace('    price: 0\n', '    price: 0\n    usageLimits:\n      maxEscalationLevels: {value: 0}\n')
      .replace('{min: 1, max: 20, step: 1}', '{minQuantity: 1, maxQuantity: 20, quantityStep: 1}');
    expect(issues(corrected)).toEqual([]);
  });

  it('keeps distinct offerings and the original numeric values when computing analytics for legacy pricings', async () => {
    const text = `saasName: Legacy retention
syntaxVersion: "3.1"
version: "1.0"
createdAt: "2026-12-14"
currency: EUR
features:
  dataRetentionMonths:
    type: INFORMATION
    valueType: NUMERIC
    defaultValue: 3
plans:
  BASE:
    price: 0
    unit: organization/month
    features: null
  PRO:
    price: 49
    unit: organization/month
    features:
      dataRetentionMonths: {value: 24}
`;
    const pricing = retrievePricingFromText(text);
    await expect(new PricingService(pricing).getAnalytics()).resolves.toMatchObject({
      configurationSpaceSize: 2, minSubscriptionPrice: 0, maxSubscriptionPrice: 49,
    });
    expect(pricing.features.dataRetentionMonths.defaultValue).toBe(3);
    expect(pricing.plans?.PRO.features.dataRetentionMonths.value).toBe(24);
  });
});
