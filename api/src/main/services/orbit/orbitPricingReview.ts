import type { Pricing } from 'pricing4ts';

/**
 * Checks a pricing against the SaaS pricing design method ("SaaS prification")
 * of García-Fernández et al., "Towards Effective SaaS Pricing Design: A Case
 * Study of CCSIM" (WESOACS 2024). Pure code, no language model: ORBIT's
 * suggestions in the editor, the chat and the MCP server are built on what it
 * finds, and the editor shows it as a checklist before and after a proposal.
 *
 * It reads the pricing as pricing4ts parses it, where every plan lists every
 * feature and usage limit (with `value` only where it differs from the default)
 * and every add-on lists the plans it is available for.
 */

/** The method the suggestions follow, as the model is told it. Kept short: it goes in prompts. */
export const PRIFICATION_METHOD = `SaaS pricing design method ("SaaS prification", García-Fernández et al., WESOACS 2024):
1. Features: list everything the product offers, and the dependencies between features. Essential features are the core that every plan keeps, now and later; not every product has them. Never add a feature the product lacks.
2. Key features have high perceived value and make some customers upgrade (e.g. advanced log filtering, CI/CD integration). Common features are in every plan; a usage limit on a common feature (projects, seats, runs per month, storage) turns it into a key feature, because customers upgrade as their usage grows.
3. Structure: if customer segments share no common feature, build the pricing on add-ons only (or split the product). Otherwise use 3 to 4 plans, plus add-ons for key features only some groups need and to extend limits. Every plan and add-on brings at least one new key feature.
4. Distribution: each higher plan keeps everything of the one below and adds at least one key feature or a higher limit on a key feature. Every subscription (exactly one plan, or none when there are no plans, plus add-ons) must be valid: an add-on is offered only with plans where it can be bought, together with the add-ons it depends on.
5. Usage limit values follow the expected usage of each type of customer and widen with each plan.
6. Prices follow a strategy: demand-driven (from the value customers perceive; the best when that is known), penetration (low, to win price-sensitive customers) or skimming (high at first, lowered later); trial and error (derivative-follower) does worse. Each plan must cover the operating cost (OpEx) of a customer who uses all of it. Offer monthly billing and discounted annual billing.
7. The configuration space (every valid subscription) measures how hard the pricing is to run: at most plans × 2^add-ons.`;

export type ReviewSeverity = 'error' | 'warning' | 'suggestion';
export type ReviewStatus = 'pass' | 'warn' | 'fail' | 'tip' | 'skip';

export interface ReviewFinding {
  severity: ReviewSeverity;
  message: string;
}

export interface ReviewCheck {
  id: ReviewCheckId;
  title: string;
  status: ReviewStatus;
  findings: ReviewFinding[];
}

export type ReviewCheckId =
  | 'plan-structure'
  | 'common-features'
  | 'tier-inclusion'
  | 'tier-value'
  | 'add-on-value'
  | 'subscription-consistency'
  | 'billing';

export interface PricingReview {
  /** Plans from the cheapest up: the tier order the checks use. */
  plans: Array<{ name: string; price: number | string | null; unit: string | null }>;
  addOns: Array<{ name: string; price: number | string | null; unit: string | null; availableFor: string[]; dependsOn: string[] }>;
  /** Features every plan includes (the essential ones are among them). */
  commonFeatures: string[];
  /** Features that tell plans apart, with the first plan that has them, or "add-on". */
  keyFeatures: Array<{ feature: string; from: string }>;
  /** Usage limits that widen from plan to plan. */
  growingLimits: string[];
  /** Features no plan or add-on gives. */
  unreachableFeatures: string[];
  configurationSpace: { size: number; exact: boolean };
  checks: ReviewCheck[];
}

const CHECK_TITLES: Record<ReviewCheckId, string> = {
  'plan-structure': '3 to 4 plans, or add-ons only',
  'common-features': 'Plans share common features',
  'tier-inclusion': 'Each plan keeps what the one below has',
  'tier-value': 'Each plan adds a key feature or a higher limit',
  'add-on-value': 'Each add-on adds something its plans lack',
  'subscription-consistency': 'Every add-on can be part of a valid subscription',
  billing: 'Monthly and discounted annual billing',
};

/** Up to this many add-ons the configuration space is counted exactly; past it, only bounded. */
const EXACT_SPACE_MAX_ADD_ONS = 16;
const MAX_LISTED = 30;

type AnyMap = Record<string, any>;

interface Tier {
  name: string;
  price: number | string | null;
  numeric: number | null;
  unit: string | null;
  features: AnyMap;
  limits: AnyMap;
}

/** Reviews a parsed pricing. Never throws on odd input: a part it cannot read is left out. */
export function reviewPricing(pricing: Pricing | AnyMap): PricingReview {
  const features: AnyMap = isMap(pricing.features) ? pricing.features : {};
  const usageLimits: AnyMap = isMap(pricing.usageLimits) ? pricing.usageLimits : {};
  const rawPlans: AnyMap = isMap(pricing.plans) ? pricing.plans : {};
  const rawAddOns: AnyMap = isMap(pricing.addOns) ? pricing.addOns : {};

  const tiers = orderTiers(
    Object.entries(rawPlans).map(([name, plan]) => {
      const price = priceOf(plan?.price);
      return {
        name,
        price,
        numeric: typeof price === 'number' ? price : null,
        unit: typeof plan?.unit === 'string' ? plan.unit : null,
        features: featureValues(features, plan?.features),
        limits: limitValues(usageLimits, plan?.usageLimits),
      };
    })
  );
  const planNames = tiers.map(tier => tier.name);
  const addOns = Object.entries(rawAddOns).map(([name, addOn]) => ({
    name,
    price: priceOf(addOn?.price),
    unit: typeof addOn?.unit === 'string' ? addOn.unit : null,
    // pricing4ts fills in every plan when the file names none.
    availableFor: stringList(addOn?.availableFor ?? planNames).filter(plan => planNames.includes(plan)),
    dependsOn: stringList(addOn?.dependsOn).filter(other => other !== name && other in rawAddOns),
    excludes: stringList(addOn?.excludes).filter(other => other !== name && other in rawAddOns),
    features: Object.keys(isMap(addOn?.features) ? addOn.features : {}).filter(feature =>
      offered(features[feature], addOn.features[feature]?.value ?? addOn.features[feature]?.defaultValue)
    ),
    limits: Object.keys(isMap(addOn?.usageLimits) ? addOn.usageLimits : {}),
    extensions: Object.keys(isMap(addOn?.usageLimitsExtensions) ? addOn.usageLimitsExtensions : {}),
  }));

  const featureNames = Object.keys(features);
  const commonFeatures = tiers.length
    ? featureNames.filter(feature => tiers.every(tier => offered(features[feature], tier.features[feature])))
    : [];
  const keyFeatures: Array<{ feature: string; from: string }> = [];
  for (const feature of featureNames) {
    if (commonFeatures.includes(feature)) continue;
    const first = tiers.find(tier => offered(features[feature], tier.features[feature]));
    if (first) keyFeatures.push({ feature, from: first.name });
    else if (addOns.some(addOn => addOn.features.includes(feature))) keyFeatures.push({ feature, from: 'add-on' });
  }
  const unreachableFeatures = featureNames.filter(
    feature =>
      !tiers.some(tier => offered(features[feature], tier.features[feature])) &&
      !addOns.some(addOn => addOn.features.includes(feature))
  );
  const growingLimits = Object.keys(usageLimits).filter(
    limit =>
      !isMinimum(limit) &&
      tiers.some((tier, index) => index > 0 && compareValues(tier.limits[limit], tiers[index - 1].limits[limit]) > 0)
  );

  const checks: ReviewCheck[] = [
    check('plan-structure', planStructure(tiers.length, addOns.length)),
    check('common-features', commonFeatureFindings(tiers.length, commonFeatures)),
    check('tier-inclusion', tierInclusion(tiers, features)),
    check('tier-value', tierValue(tiers, features)),
    check('add-on-value', addOnValue(addOns, tiers, features)),
    check('subscription-consistency', subscriptionConsistency(addOns, planNames)),
    check('billing', billingFindings(pricing.billing, tiers)),
  ];

  return {
    plans: tiers.map(tier => ({ name: tier.name, price: tier.price, unit: tier.unit })),
    addOns: addOns.map(addOn => ({
      name: addOn.name,
      price: addOn.price,
      unit: addOn.unit,
      availableFor: addOn.availableFor.length === planNames.length ? [] : addOn.availableFor,
      dependsOn: addOn.dependsOn,
    })),
    commonFeatures: commonFeatures.slice(0, MAX_LISTED),
    keyFeatures: keyFeatures.slice(0, MAX_LISTED),
    growingLimits: growingLimits.slice(0, MAX_LISTED),
    unreachableFeatures: unreachableFeatures.slice(0, MAX_LISTED),
    configurationSpace: configurationSpace(addOns, planNames),
    checks,
  };
}

type Findings = ReviewFinding[] | null;

function check(id: ReviewCheckId, findings: Findings): ReviewCheck {
  if (findings === null) return { id, title: CHECK_TITLES[id], status: 'skip', findings: [] };
  const status: ReviewStatus = findings.some(finding => finding.severity === 'error')
    ? 'fail'
    : findings.some(finding => finding.severity === 'warning')
      ? 'warn'
      : findings.length
        ? 'tip'
        : 'pass';
  return { id, title: CHECK_TITLES[id], status, findings: findings.slice(0, 8) };
}

function planStructure(plans: number, addOns: number): Findings {
  if (plans === 0) {
    return addOns === 0
      ? [{ severity: 'error', message: 'The pricing has no plans and no add-ons, so nothing can be subscribed to.' }]
      : [];
  }
  if (plans === 1) {
    return [{ severity: 'warning', message: 'A single plan gives customers no way to upgrade: use 3 to 4 plans, or add-ons.' }];
  }
  if (plans === 2) {
    return [{ severity: 'suggestion', message: '2 plans: 3 to 4 give a balanced range of options without overwhelming customers.' }];
  }
  if (plans > 4) {
    return [{ severity: 'warning', message: `${plans} plans may overwhelm customers: 3 to 4 are recommended, with add-ons for what only some need.` }];
  }
  return [];
}

function commonFeatureFindings(plans: number, common: string[]): Findings {
  if (plans < 2) return null;
  if (common.length === 0) {
    return [{
      severity: 'warning',
      message: 'The plans share no feature: when customer segments have nothing in common, build the pricing on add-ons only, or split the product.',
    }];
  }
  return [];
}

function tierInclusion(tiers: Tier[], features: AnyMap): Findings {
  if (tiers.length < 2) return null;
  const findings: ReviewFinding[] = [];
  for (let index = 1; index < tiers.length; index++) {
    const lower = tiers[index - 1];
    const higher = tiers[index];
    const lost = Object.keys(features).filter(
      feature => offered(features[feature], lower.features[feature]) && !offered(features[feature], higher.features[feature])
    );
    const lowered = Object.keys(higher.limits).filter(
      limit => !isMinimum(limit) && compareValues(higher.limits[limit], lower.limits[limit]) < 0
    );
    if (lost.length) {
      findings.push({ severity: 'warning', message: `${higher.name} lacks ${list(lost)}, which ${lower.name} includes.` });
    }
    if (lowered.length) {
      findings.push({ severity: 'warning', message: `${higher.name} has a lower ${list(lowered)} than ${lower.name}.` });
    }
  }
  if (findings.length) {
    findings.push({
      severity: 'suggestion',
      message: 'If these plans are for different kinds of customers, the method suggests a pricing for each, or add-ons, rather than tiers of one.',
    });
  }
  return findings;
}

function tierValue(tiers: Tier[], features: AnyMap): Findings {
  if (tiers.length < 2) return null;
  const findings: ReviewFinding[] = [];
  for (let index = 1; index < tiers.length; index++) {
    const lower = tiers[index - 1];
    const higher = tiers[index];
    const added = Object.keys(features).some(
      feature =>
        (offered(features[feature], higher.features[feature]) && !offered(features[feature], lower.features[feature])) ||
        compareValues(higher.features[feature], lower.features[feature]) > 0
    );
    const raised = Object.keys(higher.limits).some(
      limit => !isMinimum(limit) && compareValues(higher.limits[limit], lower.limits[limit]) > 0
    );
    if (!added && !raised) {
      findings.push({
        severity: 'warning',
        message: `${higher.name} adds no feature and no higher limit over ${lower.name}, so nothing makes customers upgrade.`,
      });
    }
    if (lower.numeric !== null && higher.numeric !== null && lower.numeric === higher.numeric) {
      findings.push({ severity: 'suggestion', message: `${lower.name} and ${higher.name} cost the same, which hides which one is the upgrade.` });
    }
  }
  return findings;
}

interface AddOnShape {
  name: string;
  availableFor: string[];
  dependsOn: string[];
  excludes: string[];
  features: string[];
  limits: string[];
  extensions: string[];
}

function addOnValue(addOns: AddOnShape[], tiers: Tier[], features: AnyMap): Findings {
  if (addOns.length === 0) return null;
  const findings: ReviewFinding[] = [];
  for (const addOn of addOns) {
    if (addOn.features.length + addOn.limits.length + addOn.extensions.length === 0) {
      findings.push({ severity: 'warning', message: `${addOn.name} grants no feature, limit or extension.` });
      continue;
    }
    if (addOn.limits.length || addOn.extensions.length) continue;
    // Only features: it adds nothing where every one of them is already in the plan.
    const plans = tiers.filter(tier => addOn.availableFor.includes(tier.name));
    const useless = plans.filter(tier => addOn.features.every(feature => offered(features[feature], tier.features[feature])));
    if (plans.length && useless.length === plans.length) {
      findings.push({ severity: 'warning', message: `${addOn.name} only gives what its plans already include.` });
    } else if (useless.length) {
      findings.push({
        severity: 'suggestion',
        message: `${addOn.name} is offered with ${list(useless.map(tier => tier.name))}, which already include what it gives.`,
      });
    }
  }
  return findings;
}

function subscriptionConsistency(addOns: AddOnShape[], planNames: string[]): Findings {
  if (addOns.length === 0) return null;
  const byName = new Map(addOns.map(addOn => [addOn.name, addOn]));
  const findings: ReviewFinding[] = [];
  for (const addOn of addOns) {
    if (planNames.length && addOn.availableFor.length === 0) {
      findings.push({ severity: 'error', message: `${addOn.name} is available for no plan, so it can never be bought.` });
      continue;
    }
    // The smallest subscription with it holds it and everything it depends on.
    const needed = closure(addOn.name, byName);
    const clash = [...needed].find(name => [...needed].some(other => excludes(byName, name, other)));
    if (clash) {
      findings.push({ severity: 'error', message: `${addOn.name} can never be bought: what it depends on excludes ${clash} or is excluded by it.` });
      continue;
    }
    if (planNames.length) {
      const where = planNames.filter(plan => [...needed].every(name => byName.get(name)!.availableFor.includes(plan)));
      if (where.length === 0) {
        findings.push({
          severity: 'error',
          message: `${addOn.name} can never be bought: no plan offers it together with ${list([...needed].filter(name => name !== addOn.name))}, which it depends on.`,
        });
      } else if (where.length < addOn.availableFor.length) {
        const blocked = addOn.availableFor.filter(plan => !where.includes(plan));
        findings.push({
          severity: 'warning',
          message: `${addOn.name} is offered with ${list(blocked)}, but what it depends on is not, so it cannot be bought there.`,
        });
      }
    }
  }
  return findings;
}

function billingFindings(billing: unknown, tiers: Tier[]): Findings {
  if (!tiers.some(tier => tier.numeric !== null && tier.numeric > 0)) return null;
  const periods = isMap(billing) ? billing : {};
  const discounted = Object.entries(periods).some(
    ([period, factor]) => period.toLowerCase() !== 'monthly' && typeof factor === 'number' && factor > 0 && factor < 1
  );
  return discounted
    ? []
    : [{ severity: 'suggestion', message: 'Only monthly billing: a discounted annual subscription rewards long-term customers and makes revenue more predictable.' }];
}

/**
 * Valid subscriptions: one plan (or none when there are no plans) and add-ons
 * available for it, with their dependencies and without exclusions; quantities
 * aside. Counted exactly up to EXACT_SPACE_MAX_ADD_ONS add-ons, bounded past it.
 */
function configurationSpace(addOns: AddOnShape[], planNames: string[]): { size: number; exact: boolean } {
  const plans: Array<string | null> = planNames.length ? planNames : [null];
  if (addOns.length > EXACT_SPACE_MAX_ADD_ONS) {
    return { size: plans.length * 2 ** addOns.length, exact: false };
  }
  const index = new Map(addOns.map((addOn, position) => [addOn.name, position]));
  const dependencies = addOns.map(addOn => addOn.dependsOn.map(name => index.get(name)!));
  const exclusions = addOns.map(addOn => addOn.excludes.map(name => index.get(name)!));
  let size = 0;
  for (const plan of plans) {
    const available = addOns.map(addOn => plan === null || addOn.availableFor.includes(plan));
    for (let mask = 0; mask < 1 << addOns.length; mask++) {
      // Without plans, a subscription needs at least one add-on.
      if (plan === null && mask === 0) continue;
      let valid = true;
      for (let position = 0; position < addOns.length && valid; position++) {
        if (!(mask & (1 << position))) continue;
        valid =
          available[position] &&
          dependencies[position].every(other => (mask & (1 << other)) !== 0) &&
          exclusions[position].every(other => (mask & (1 << other)) === 0);
      }
      if (valid) size++;
    }
  }
  return { size, exact: true };
}

function closure(name: string, byName: Map<string, AddOnShape>): Set<string> {
  const seen = new Set<string>();
  const pending = [name];
  while (pending.length) {
    const next = pending.pop()!;
    if (seen.has(next)) continue;
    seen.add(next);
    pending.push(...(byName.get(next)?.dependsOn ?? []));
  }
  return seen;
}

function excludes(byName: Map<string, AddOnShape>, a: string, b: string): boolean {
  return a !== b && (!!byName.get(a)?.excludes.includes(b) || !!byName.get(b)?.excludes.includes(a));
}

/** Plans from the cheapest up; a price that is not a number (such as "Contact us") goes last. */
function orderTiers(tiers: Tier[]): Tier[] {
  return tiers
    .map((tier, position) => ({ tier, position }))
    .sort((a, b) => {
      const pa = a.tier.numeric ?? Number.POSITIVE_INFINITY;
      const pb = b.tier.numeric ?? Number.POSITIVE_INFINITY;
      return pa - pb || a.position - b.position;
    })
    .map(item => item.tier);
}

function featureValues(features: AnyMap, planFeatures: unknown): AnyMap {
  const values: AnyMap = {};
  const own = isMap(planFeatures) ? planFeatures : {};
  for (const [name, feature] of Object.entries(features)) {
    values[name] = valueOf(own[name], feature);
  }
  return values;
}

function limitValues(usageLimits: AnyMap, planLimits: unknown): AnyMap {
  const values: AnyMap = {};
  const own = isMap(planLimits) ? planLimits : {};
  for (const [name, limit] of Object.entries(usageLimits)) {
    values[name] = valueOf(own[name], limit);
  }
  return values;
}

/** A plan's value: its own `value`, or the default of the feature or limit. */
function valueOf(entry: any, definition: any): unknown {
  if (entry && typeof entry === 'object' && 'value' in entry && entry.value !== undefined && entry.value !== null) return entry.value;
  return definition?.defaultValue;
}

/** Whether a value gives the feature: true, a positive number or a non-empty text or list. */
function offered(definition: any, value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value > 0;
  if (typeof value === 'string') return value.trim() !== '' && !/^(none|no|false)$/i.test(value.trim());
  if (Array.isArray(value)) return value.length > 0;
  return definition !== undefined;
}

/** A limit that sets a minimum (minimumUsers, minSeats), where less is not worse: left out of the comparisons. */
function isMinimum(limit: string): boolean {
  return /^min(imum)?([A-Z_\d]|$)/.test(limit);
}

/** 1 when a is more than b, -1 when less, 0 when equal or not comparable (texts). */
function compareValues(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a === b ? 0 : a > b ? 1 : -1;
  if (typeof a === 'boolean' && typeof b === 'boolean') return a === b ? 0 : a ? 1 : -1;
  return 0;
}

function priceOf(price: unknown): number | string | null {
  if (typeof price === 'number' && Number.isFinite(price)) return price;
  if (typeof price === 'string' && price.trim()) {
    const number = Number(price);
    return Number.isFinite(number) ? number : price.trim();
  }
  return null;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function isMap(value: unknown): value is AnyMap {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function list(names: string[]): string {
  const shown = names.slice(0, 4);
  const rest = names.length - shown.length;
  return rest > 0 ? `${shown.join(', ')} and ${rest} more` : shown.join(', ');
}

/** The review as compact text, for a model to read with the document. */
export function reviewAsText(review: PricingReview): string {
  const lines = [
    `Plans, cheapest first: ${review.plans.map(plan => `${plan.name} (${plan.price ?? 'no price'}${plan.unit ? ` ${plan.unit}` : ''})`).join(', ') || 'none'}`,
    `Add-ons: ${review.addOns.map(addOn => addOn.name).join(', ') || 'none'}`,
    `Common features: ${review.commonFeatures.join(', ') || 'none'}`,
    `Key features: ${review.keyFeatures.map(item => `${item.feature} (from ${item.from})`).join(', ') || 'none'}`,
    `Usage limits that widen with the plans: ${review.growingLimits.join(', ') || 'none'}`,
    ...(review.unreachableFeatures.length ? [`Features nothing gives: ${review.unreachableFeatures.join(', ')}`] : []),
    `Configuration space: ${review.configurationSpace.exact ? '' : 'at most '}${review.configurationSpace.size} subscriptions`,
    'Checks:',
    ...review.checks
      .filter(item => item.status !== 'skip')
      .map(item => `- ${item.title}: ${item.status}${item.findings.length ? ` — ${item.findings.map(finding => finding.message).join(' ')}` : ''}`),
  ];
  return lines.join('\n');
}
