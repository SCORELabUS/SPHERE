import fs from 'node:fs';
import yaml from 'js-yaml';
import type { Pricing, Feature } from 'pricing4ts';
import { retrievePricingFromText } from 'pricing4ts/server';
import { retrievePricingKeepingCustom } from './pricing-custom';

export interface PricingDataIssue {
  path: string;
  message: string;
}

export class PricingDataError extends Error {
  constructor(readonly issues: PricingDataIssue[]) {
    super(`INVALID DATA: ${issues.map(issue => `${issue.path} — ${issue.message}`).join('\n')}`);
  }
}

const QUANTITY_FIELDS = new Set(['minQuantity', 'maxQuantity', 'quantityStep']);
const EXPECTED_QUANTITY_FIELDS = new Map([['min', 'minQuantity'], ['max', 'maxQuantity'], ['step', 'quantityStep']]);

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function featureIsAvailable(feature: Feature | undefined): boolean {
  const value = feature?.value ?? feature?.defaultValue;
  return Boolean(value);
}

export function checkPricingPublishData(rawDocument: unknown, pricing: Pricing): PricingDataIssue[] {
  const issues: PricingDataIssue[] = [];
  for (const [name, addOn] of Object.entries(record(record(rawDocument).addOns))) {
    const constraints = record(record(addOn).subscriptionConstraints);
    for (const key of Object.keys(constraints)) {
      if (QUANTITY_FIELDS.has(key)) continue;
      const expected = EXPECTED_QUANTITY_FIELDS.get(key);
      issues.push({
        path: `addOns.${name}.subscriptionConstraints.${key}`,
        message: expected
          ? `Use ${expected} for this quantity constraint.`
          : 'Use minQuantity, maxQuantity or quantityStep for this constraint.',
      });
    }
  }

  for (const [planName, plan] of Object.entries(pricing.plans ?? {})) {
    for (const [limitName, limit] of Object.entries(plan.usageLimits ?? {})) {
      const value = limit.value ?? limit.defaultValue;
      const linked = limit.linkedFeatures ?? [];
      if (!(value === true || (typeof value === 'number' && value > 0)) || linked.length === 0
        || linked.some(name => featureIsAvailable(plan.features?.[name]))) continue;
      issues.push({
        path: `plans.${planName}.usageLimits.${limitName}`,
        message: `Effective value ${value} requires at least one linked feature to be enabled (${linked.join(', ')}). Enable a linked feature or set the limit to ${value === true ? 'false' : '0'} in this plan.`,
      });
    }
  }
  return issues;
}

/** Inspect the submitted field names before Pricing4TS can normalize the file. */
export function readPricingForPublish(
  filePath: string, { preserveSyntax = false }: { preserveSyntax?: boolean } = {}
): { pricing: Pricing; issues: PricingDataIssue[] } {
  const originalText = fs.readFileSync(filePath, 'utf8');
  const pricing = preserveSyntax ? retrievePricingFromText(originalText) : retrievePricingKeepingCustom(filePath);
  return { pricing, issues: checkPricingPublishData(yaml.load(originalText), pricing) };
}
