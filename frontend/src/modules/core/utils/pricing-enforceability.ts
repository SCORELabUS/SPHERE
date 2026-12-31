import { parse, type Expression, type MemberExpression, type PrivateIdentifier } from 'acorn';

export interface EnforceabilityIssue {
  path: string[];
  message: string;
}

const functionalTypes = new Set(['INFORMATION', 'INTEGRATION', 'DOMAIN', 'AUTOMATION', 'MANAGEMENT']);
const extraFunctionalTypes = new Set(['GUARANTEE', 'SUPPORT', 'PAYMENT']);
const comparisons = new Set(['<', '<=', '>', '>=']);

function mapOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function enumName(value: unknown): string {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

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

function checkExpression(value: string, path: string[], feature: string, limits: string[]): EnforceabilityIssue | undefined {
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

// Match SPACE 1.10+ resolveExpression before it qualifies names with the service ID.
// Display only. Never evaluate this string or add it to the user's document.
function inferExpression(feature: string, limits: string[]): string | undefined {
  if ([feature, ...limits].some(name => /['\\\r\n\u2028\u2029]/.test(name))) return;
  return [
    `pricingContext['features']['${feature}']`,
    ...limits.map(limit => `subscriptionContext['${limit}'] < pricingContext['usageLimits']['${limit}']`),
  ].join(' && ');
}

/** Reads the declared structure of either parsed YAML or a Pricing4TS document. */
export function analyzePricingEnforceability(document: unknown) {
  const pricing = mapOf(document);
  const features = mapOf(pricing.features);
  const issues: EnforceabilityIssue[] = [];
  const inferred: { name: string; expression: string }[] = [];
  const trackedLimitsByFeature = new Map<string, string[]>();
  for (const [name, entry] of Object.entries(mapOf(pricing.usageLimits))) {
    const limit = mapOf(entry);
    if (enumName(limit.valueType) !== 'NUMERIC' || (!limit.period && limit.trackable !== true)) continue;
    if (!Array.isArray(limit.linkedFeatures)) continue;
    for (const feature of new Set(limit.linkedFeatures)) {
      if (typeof feature !== 'string') continue;
      const limits = trackedLimitsByFeature.get(feature) ?? [];
      limits.push(name);
      trackedLimitsByFeature.set(feature, limits);
    }
  }

  for (const [name, entry] of Object.entries(features)) {
    const feature = mapOf(entry);
    const path = ['features', name];
    const type = enumName(feature.type);
    const valueType = enumName(feature.valueType);
    const functional = functionalTypes.has(type);
    if (functional) {
      const field = valueType === 'TEXT' || valueType === 'NUMERIC' ? 'valueType'
        : feature.defaultValue != null && typeof feature.defaultValue !== 'boolean' ? 'defaultValue'
          : feature.value != null && typeof feature.value !== 'boolean' ? 'value' : undefined;
      if (field) {
        issues.push({ path: [...path, field], message: 'Functional features must be Boolean. Put quantities in a linked usage limit.' });
      }

      const limits = trackedLimitsByFeature.get(name) ?? [];
      const expressionPath = [...path, 'expression'];
      if (typeof feature.expression === 'string' && feature.expression.trim()) {
        const client = checkExpression(feature.expression, expressionPath, name, limits);
        if (client) issues.push(client);
      } else if (feature.expression == null || typeof feature.expression === 'string') {
        const expression = valueType === 'BOOLEAN' ? inferExpression(name, limits) : undefined;
        if (expression) {
          inferred.push({ name, expression });
        } else {
          issues.push({
            path: expressionPath,
            message: valueType === 'BOOLEAN'
              ? 'SPACE cannot safely quote this feature or a linked limit name. Add an explicit expression.'
              : 'SPACE only infers Boolean access rules. Add an explicit expression.',
          });
        }
      }
      // A blank server override falls back to the client rule, including inference.
      if (typeof feature.serverExpression === 'string' && feature.serverExpression.trim()) {
        const server = checkExpression(feature.serverExpression, [...path, 'serverExpression'], name, limits);
        if (server) issues.push(server);
      }
    } else if (extraFunctionalTypes.has(type)) {
      const field = valueType === 'NUMERIC' ? 'valueType'
        : typeof feature.defaultValue === 'number' ? 'defaultValue'
          : typeof feature.value === 'number' ? 'value' : undefined;
      if (field) {
        issues.push({ path: [...path, field], message: 'Extra-functional features accept Boolean or text values. Put quantities in a usage limit.' });
      }
    }
  }

  for (const section of ['plans', 'addOns']) {
    for (const [entryName, entry] of Object.entries(mapOf(pricing[section]))) {
      for (const [name, override] of Object.entries(mapOf(mapOf(entry).features))) {
        const declaredFeature = mapOf(Object.prototype.hasOwnProperty.call(features, name) ? features[name] : undefined);
        const type = enumName(declaredFeature.type);
        const declared = enumName(declaredFeature.valueType);
        const value = mapOf(override).value;
        const functional = functionalTypes.has(type);
        if (value == null || declared === 'NUMERIC') continue;
        const invalid = functional
          ? declared === 'BOOLEAN' && typeof value !== 'boolean'
          : extraFunctionalTypes.has(type) && typeof value === 'number';
        if (!invalid) continue;
        issues.push({
          path: [section, entryName, 'features', name, 'value'],
          message: 'Use an allowed feature value. Put quantities in a linked usage limit.',
        });
      }
    }
  }

  return { enforceable: issues.length === 0, issues, inferred };
}
