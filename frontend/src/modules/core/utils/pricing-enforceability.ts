import { parse, type Expression, type MemberExpression, type PrivateIdentifier } from 'acorn';
import type { Pricing } from 'pricing4ts';

export interface EnforceabilityIssue {
  path: string;
  message: string;
}

const functionalTypes = new Set(['INFORMATION', 'INTEGRATION', 'DOMAIN', 'AUTOMATION', 'MANAGEMENT']);
const comparisons = new Set(['<', '<=', '>', '>=']);

function memberPath(node: MemberExpression['object'] | PrivateIdentifier): string[] | undefined {
  if (node.type === 'Identifier') return [node.name];
  if (node.type !== 'MemberExpression' || node.optional) return;
  const property = !node.computed && node.property.type === 'Identifier'
    ? node.property.name
    : node.computed && node.property.type === 'Literal' && typeof node.property.value === 'string'
      ? node.property.value
      : undefined;
  const parent = memberPath(node.object);
  if (parent && property !== undefined) return [...parent, property];
}

function isReference(node: Parameters<typeof memberPath>[0], ...expected: string[]): boolean {
  const path = memberPath(node);
  return !!path && path.length === expected.length && expected.every((part, index) => path[index] === part);
}

/** These clauses must all hold whenever the complete expression is true. */
function requiredClauses(expression: Expression): Expression[] {
  const clauses: Expression[] = [];
  const pending = [expression];
  while (pending.length > 0) {
    const next = pending.pop()!;
    if (next.type === 'LogicalExpression' && next.operator === '&&') {
      pending.push(next.right, next.left);
    } else {
      clauses.push(next);
    }
  }
  return clauses;
}

function hasComparison(clause: Expression, limit: string): boolean {
  if (clause.type !== 'BinaryExpression' || !comparisons.has(clause.operator)) return false;
  const usage = (node: typeof clause.left) => isReference(node, 'subscriptionContext', limit);
  const allowance = (node: typeof clause.left) => isReference(node, 'pricingContext', 'usageLimits', limit);
  return (usage(clause.left) && allowance(clause.right)) || (allowance(clause.left) && usage(clause.right));
}

function checkExpression(value: string | undefined, path: string, feature: string, limits: string[]): EnforceabilityIssue | undefined {
  if (!value?.trim()) return { path, message: 'Add an expression that checks whether this feature is enabled.' };

  let clauses: Expression[];
  try {
    const { body: [statement, ...remaining] } = parse(`(${value}\n)`, { ecmaVersion: 'latest' });
    if (statement.type !== 'ExpressionStatement' || remaining.length > 0) throw new Error('Expected an expression');
    clauses = requiredClauses(statement.expression);
  } catch {
    return { path, message: 'The expression could not be read.' };
  }

  const missing: string[] = [];
  if (!clauses.some(clause => isReference(clause, 'pricingContext', 'features', feature))) {
    missing.push(`the feature flag "${feature}"`);
  }
  for (const limit of limits) {
    if (!clauses.some(clause => hasComparison(clause, limit))) missing.push(`the comparison for "${limit}"`);
  }
  if (missing.length > 0) return { path, message: `Require ${missing.join(' and ')} with &&.` };
}

/** Checks declared structure without executing expressions or contacting a subscription service. */
export function analyzePricingEnforceability(pricing: Pricing): { enforceable: boolean; issues: EnforceabilityIssue[] } {
  const issues: EnforceabilityIssue[] = [];
  const trackedLimitsByFeature = new Map<string, string[]>();
  for (const [name, limit] of Object.entries(pricing.usageLimits ?? {})) {
    if (limit.type !== 'RENEWABLE' && !(limit.type === 'NON_RENEWABLE' && limit.trackable === true)) continue;
    for (const feature of new Set(limit.linkedFeatures ?? [])) {
      const limits = trackedLimitsByFeature.get(feature) ?? [];
      limits.push(name);
      trackedLimitsByFeature.set(feature, limits);
    }
  }

  for (const [name, feature] of Object.entries(pricing.features ?? {})) {
    const path = `features.${name}`;
    const functional = functionalTypes.has(feature.type);
    if (functional && (feature.valueType !== 'BOOLEAN' || typeof feature.defaultValue !== 'boolean'
      || (feature.value != null && typeof feature.value !== 'boolean'))) {
      issues.push({ path, message: 'Functional features must be Boolean. Put quantities in a linked usage limit.' });
    } else if (!functional && (feature.valueType === 'NUMERIC' || typeof feature.defaultValue === 'number' || typeof feature.value === 'number')) {
      issues.push({ path, message: 'Extra-functional features accept Boolean or text values. Put quantities in a usage limit.' });
    }
    if (!functional) continue;
    const limits = trackedLimitsByFeature.get(name) ?? [];
    const client = checkExpression(feature.expression, `${path}.expression`, name, limits);
    if (client) issues.push(client);
    if (feature.serverExpression != null) {
      const server = checkExpression(feature.serverExpression, `${path}.serverExpression`, name, limits);
      if (server) issues.push(server);
    }
  }

  const sections: [string, Record<string, { features?: Record<string, { value?: unknown }> }> | undefined][] = [
    ['plans', pricing.plans], ['addOns', pricing.addOns],
  ];
  for (const [section, entries] of sections) {
    for (const [entryName, entry] of Object.entries(entries ?? {})) {
      for (const [name, feature] of Object.entries(entry.features ?? {})) {
        const type = pricing.features[name]?.type;
        if (feature.value == null || (typeof feature.value !== 'number' && (!type || !functionalTypes.has(type) || typeof feature.value === 'boolean'))) continue;
        // A declared non-Boolean/NUMERIC type is already reported on the feature.
        const declared = pricing.features[name]?.valueType;
        if (declared === 'NUMERIC' || (type && functionalTypes.has(type) && declared !== 'BOOLEAN')) continue;
        issues.push({
          path: `${section}.${entryName}.features.${name}.value`,
          message: 'Use an allowed feature value. Put quantities in a linked usage limit.',
        });
      }
    }
  }

  return { enforceable: issues.length === 0, issues };
}
