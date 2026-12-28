import YAML from 'yaml';
import { PatchError } from './orbitEditorPatch';
import { orderFeatures, settleSuggestedTags } from './orbitFeatureOrder';

/**
 * A pricing designed from scratch, as ORBIT's model describes it: a compact
 * shape that only says what the method decides (features, usage limits, plans,
 * add-ons, prices), which code writes as a valid Pricing2Yaml document. The
 * model never writes YAML itself, so the syntax, the defaults and the rule that
 * a plan only lists what differs from the default are always right. Pure: no I/O.
 */

export const DESIGN_LIMITS = { features: 40, usageLimits: 20, plans: 10, addOns: 12, nameLength: 60, descriptionLength: 300 };
// pricing4ts refuses shorter names of the SaaS, features, usage limits, plans and add-ons.
const MIN_NAME_LENGTH = 3;

// PAYMENT is left out: its values are lists of payment methods, not yes or no.
const FEATURE_TYPES = ['INFORMATION', 'INTEGRATION', 'DOMAIN', 'AUTOMATION', 'MANAGEMENT', 'GUARANTEE', 'SUPPORT'];
// pricing4ts requires these with the types that have them.
const INTEGRATION_TYPES = ['API', 'EXTENSION', 'IDENTITY_PROVIDER', 'WEB_SAAS', 'MARKETPLACE', 'EXTERNAL_DEVICE'];
const AUTOMATION_TYPES = ['BOT', 'FILTERING', 'TRACKING', 'TASK_AUTOMATION'];
const SYNTAX_VERSION = '3.1';
// Keys that would reach an object's prototype rather than its data.
const FORBIDDEN_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

/** The shape the model fills in, as its prompt shows it. */
export const DESIGN_SHAPE = `{"saasName": string, "currency": "EUR" | "USD" | ..., "annualDiscount"?: number (e.g. 0.15 for 15% off when billed yearly),
 "features": [{"name": camelCase, "description": string, "tag"?: string, "type"?: "DOMAIN" | "INTEGRATION" | "SUPPORT" | "MANAGEMENT" | "AUTOMATION" | "GUARANTEE" | "INFORMATION", "integrationType"?: "API" | "EXTENSION" | "IDENTITY_PROVIDER" | "WEB_SAAS" | "MARKETPLACE" | "EXTERNAL_DEVICE", "automationType"?: "BOT" | "FILTERING" | "TRACKING" | "TASK_AUTOMATION"}],
 "usageLimits": [{"name": camelCase, "description": string, "unit": string, "perMonth"?: boolean, "linkedFeature": feature name}],
 "plans": [{"name": UPPERCASE, "description": string, "price": number, "unit": "user/month" | "month" | ..., "features": [every feature name it includes], "usageLimits": {limit name: number | null (unlimited)}}],
 "addOns": [{"name": camelCase, "description": string, "price": number, "unit": string, "availableFor"?: [plan names], "dependsOn"?: [add-on names], "features"?: [feature names], "usageLimitsExtensions"?: {limit name: number}}]}
Every name has 3 to 60 characters.`;

interface DesignFeature {
  name: string;
  description: string;
  tag: string;
  type: string;
  integrationType?: string;
  automationType?: string;
}

interface DesignLimit {
  name: string;
  description: string;
  unit: string;
  perMonth: boolean;
  linkedFeature: string | null;
}

interface DesignPlan {
  name: string;
  description: string;
  price: number | string;
  unit: string;
  features: string[];
  usageLimits: Record<string, number | null>;
}

interface DesignAddOn {
  name: string;
  description: string;
  price: number | string;
  unit: string;
  availableFor: string[] | null;
  dependsOn: string[];
  features: string[];
  extensions: Record<string, number>;
}

/**
 * Writes the model's design as a Pricing2Yaml document, or throws a PatchError
 * saying what to fix. `today` is the release date (YYYY-MM-DD).
 */
export function buildPricingYaml(raw: unknown, today: string): string {
  if (!isObject(raw)) throw new PatchError('"design" must be an object with features, usageLimits, plans and addOns.');
  const saasName = text(raw.saasName, 'saasName', DESIGN_LIMITS.nameLength) || 'My SaaS';
  if (saasName.length < MIN_NAME_LENGTH) throw new PatchError(`saasName must have at least ${MIN_NAME_LENGTH} characters.`);
  const currency = (text(raw.currency, 'currency', 10) || 'EUR').toUpperCase();

  const features = list(raw.features, 'features', DESIGN_LIMITS.features).map((item, index): DesignFeature => {
    const where = `features[${index}]`;
    const given = typeof item.type === 'string' ? item.type.trim().toUpperCase() : 'DOMAIN';
    const type = FEATURE_TYPES.includes(given) ? given : 'DOMAIN';
    return {
      name: name(item.name, `${where}.name`),
      description: text(item.description, `${where}.description`, DESIGN_LIMITS.descriptionLength),
      tag: text(item.tag, `${where}.tag`, DESIGN_LIMITS.nameLength),
      type,
      ...(type === 'INTEGRATION' ? { integrationType: oneOf(item.integrationType, INTEGRATION_TYPES, 'API') } : {}),
      ...(type === 'AUTOMATION' ? { automationType: oneOf(item.automationType, AUTOMATION_TYPES, 'TASK_AUTOMATION') } : {}),
    };
  });
  if (features.length === 0) throw new PatchError('"design.features" needs at least one feature of the product.');
  const featureNames = unique(features.map(feature => feature.name), 'feature');

  const limits = list(raw.usageLimits, 'usageLimits', DESIGN_LIMITS.usageLimits).map((item, index): DesignLimit => {
    const where = `usageLimits[${index}]`;
    const linked = typeof item.linkedFeature === 'string' && item.linkedFeature.trim() ? item.linkedFeature.trim() : null;
    if (linked && !featureNames.includes(linked)) throw new PatchError(`${where}.linkedFeature "${linked}" is not one of the features.`);
    return {
      name: name(item.name, `${where}.name`),
      description: text(item.description, `${where}.description`, DESIGN_LIMITS.descriptionLength),
      unit: text(item.unit, `${where}.unit`, 40) || 'unit',
      perMonth: item.perMonth === true,
      linkedFeature: linked,
    };
  });
  const limitNames = unique(limits.map(limit => limit.name), 'usage limit');

  const plans = list(raw.plans, 'plans', DESIGN_LIMITS.plans).map((item, index): DesignPlan => {
    const where = `plans[${index}]`;
    const included = names(item.features, `${where}.features`);
    const unknown = included.find(feature => !featureNames.includes(feature));
    if (unknown) throw new PatchError(`${where}.features names "${unknown}", which is not one of the features.`);
    const values: Record<string, number | null> = {};
    if (item.usageLimits !== undefined && item.usageLimits !== null) {
      if (!isObject(item.usageLimits)) throw new PatchError(`${where}.usageLimits must map each usage limit to a number, or null for unlimited.`);
      for (const [limit, value] of Object.entries(item.usageLimits)) {
        if (!limitNames.includes(limit)) throw new PatchError(`${where}.usageLimits names "${limit}", which is not one of the usage limits.`);
        values[limit] = limitValue(value, `${where}.usageLimits.${limit}`);
      }
    }
    const missing = limitNames.find(limit => !(limit in values));
    if (missing) throw new PatchError(`${where}.usageLimits has no value for "${missing}": give a number, 0 for none, or null for unlimited.`);
    return {
      name: name(item.name, `${where}.name`),
      description: text(item.description, `${where}.description`, DESIGN_LIMITS.descriptionLength),
      price: price(item.price, `${where}.price`),
      unit: text(item.unit, `${where}.unit`, 40) || 'month',
      features: included,
      usageLimits: values,
    };
  });
  const planNames = unique(plans.map(plan => plan.name), 'plan');

  const addOns = list(raw.addOns, 'addOns', DESIGN_LIMITS.addOns).map((item, index): DesignAddOn => {
    const where = `addOns[${index}]`;
    const granted = names(item.features, `${where}.features`);
    const unknown = granted.find(feature => !featureNames.includes(feature));
    if (unknown) throw new PatchError(`${where}.features names "${unknown}", which is not one of the features.`);
    const extensions: Record<string, number> = {};
    if (item.usageLimitsExtensions !== undefined && item.usageLimitsExtensions !== null) {
      if (!isObject(item.usageLimitsExtensions)) throw new PatchError(`${where}.usageLimitsExtensions must map usage limits to the amount added.`);
      for (const [limit, value] of Object.entries(item.usageLimitsExtensions)) {
        if (!limitNames.includes(limit)) throw new PatchError(`${where}.usageLimitsExtensions names "${limit}", which is not one of the usage limits.`);
        if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
          throw new PatchError(`${where}.usageLimitsExtensions.${limit} must be a positive number.`);
        }
        extensions[limit] = value;
      }
    }
    if (granted.length === 0 && Object.keys(extensions).length === 0) {
      throw new PatchError(`${where} grants nothing: give it features or usageLimitsExtensions.`);
    }
    const availableFor = item.availableFor === undefined || item.availableFor === null ? null : names(item.availableFor, `${where}.availableFor`);
    const missing = availableFor?.find(plan => !planNames.includes(plan));
    if (missing) throw new PatchError(`${where}.availableFor names "${missing}", which is not one of the plans.`);
    return {
      name: name(item.name, `${where}.name`),
      description: text(item.description, `${where}.description`, DESIGN_LIMITS.descriptionLength),
      price: price(item.price, `${where}.price`),
      unit: text(item.unit, `${where}.unit`, 40) || 'month',
      availableFor: availableFor && availableFor.length === planNames.length ? null : availableFor,
      dependsOn: names(item.dependsOn, `${where}.dependsOn`),
      features: granted,
      extensions,
    };
  });
  const addOnNames = unique(addOns.map(addOn => addOn.name), 'add-on');
  for (const addOn of addOns) {
    const missing = addOn.dependsOn.find(other => other === addOn.name || !addOnNames.includes(other));
    if (missing) throw new PatchError(`addOns "${addOn.name}" depends on "${missing}", which is not another add-on.`);
  }
  if (plans.length === 0 && addOns.length === 0) throw new PatchError('"design" needs plans, add-ons or both.');
  const clash = [...planNames].find(plan => addOnNames.includes(plan));
  if (clash) throw new PatchError(`"${clash}" is both a plan and an add-on: give them different names.`);

  // Everything is off by default and each plan says what it gives: the document reads plan by plan, and the
  // editor's linter, which warns about features and usage limits no plan or add-on names, finds nothing to say.

  const document: Record<string, unknown> = {
    saasName,
    syntaxVersion: SYNTAX_VERSION,
    version: '1.0',
    createdAt: today,
    currency,
  };
  const discount = typeof raw.annualDiscount === 'number' && raw.annualDiscount > 0 && raw.annualDiscount < 0.9 ? raw.annualDiscount : 0;
  if (discount) document.billing = { monthly: 1, annual: round(1 - discount) };

  document.features = Object.fromEntries(
    features.map(feature => [
      feature.name,
      {
        description: feature.description,
        ...(feature.tag ? { tag: feature.tag } : {}),
        valueType: 'BOOLEAN',
        defaultValue: false,
        type: feature.type,
        ...(feature.integrationType ? { integrationType: feature.integrationType } : {}),
        ...(feature.automationType ? { automationType: feature.automationType } : {}),
      },
    ])
  );
  if (limits.length) {
    document.usageLimits = Object.fromEntries(
      limits.map(limit => [
        limit.name,
        {
          description: limit.description,
          valueType: 'NUMERIC',
          defaultValue: 0,
          unit: limit.unit,
          type: limit.perMonth ? 'RENEWABLE' : 'NON_RENEWABLE',
          // What a customer holds (projects, seats, storage) is counted as they use it.
          ...(limit.perMonth ? { period: { value: 1, unit: 'MONTH' } } : { trackable: true }),
          ...(limit.linkedFeature ? { linkedFeatures: [limit.linkedFeature] } : {}),
        },
      ])
    );
  }
  if (plans.length) {
    document.plans = Object.fromEntries(
      plans.map(plan => {
        const own = featureNames.filter(feature => plan.features.includes(feature));
        // A limit the plan leaves out, or sets to 0, stays at the default of 0.
        const values = limits
          .filter(limit => limit.name in plan.usageLimits && plan.usageLimits[limit.name] !== 0)
          .map(limit => [limit.name, { value: numberOrInfinity(plan.usageLimits[limit.name]) }]);
        return [
          plan.name,
          {
            description: plan.description,
            price: plan.price,
            unit: plan.unit,
            features: own.length ? Object.fromEntries(own.map(feature => [feature, { value: true }])) : null,
            usageLimits: values.length ? Object.fromEntries(values) : null,
          },
        ];
      })
    );
  }
  if (addOns.length) {
    document.addOns = Object.fromEntries(
      addOns.map(addOn => [
        addOn.name,
        {
          description: addOn.description,
          ...(addOn.availableFor ? { availableFor: addOn.availableFor } : {}),
          ...(addOn.dependsOn.length ? { dependsOn: addOn.dependsOn } : {}),
          price: addOn.price,
          unit: addOn.unit,
          ...(addOn.features.length ? { features: Object.fromEntries(addOn.features.map(feature => [feature, { value: true }])) } : {}),
          ...(Object.keys(addOn.extensions).length
            ? { usageLimitsExtensions: Object.fromEntries(Object.entries(addOn.extensions).map(([limit, value]) => [limit, { value }])) }
            : {}),
        },
      ])
    );
  }
  return YAML.stringify(arrange(document), { lineWidth: 0 });
}

/** The features by tag and in the recommended order, whatever order the model gave them, and each plan's as they are listed above it. */
function arrange(document: Record<string, unknown>): unknown {
  const arranged = orderFeatures(settleSuggestedTags(null, document)) as Record<string, any>;
  const order = Object.keys(arranged.features);
  for (const plan of Object.values<any>(arranged.plans ?? {})) {
    if (plan.features) plan.features = Object.fromEntries(order.filter(feature => feature in plan.features).map(feature => [feature, plan.features[feature]]));
  }
  return arranged;
}

function list(raw: unknown, where: string, max: number): Array<Record<string, unknown>> {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new PatchError(`"design.${where}" must be a list.`);
  if (raw.length > max) throw new PatchError(`"design.${where}" has ${raw.length} entries; keep it to ${max} at most.`);
  return raw.map((item, index) => {
    if (!isObject(item)) throw new PatchError(`design.${where}[${index}] must be an object.`);
    return item;
  });
}

function name(raw: unknown, where: string): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) throw new PatchError(`${where} is missing.`);
  if (value.length < MIN_NAME_LENGTH) throw new PatchError(`${where} "${value}" must have at least ${MIN_NAME_LENGTH} characters.`);
  if (value.length > DESIGN_LIMITS.nameLength) throw new PatchError(`${where} is longer than ${DESIGN_LIMITS.nameLength} characters.`);
  if (FORBIDDEN_NAMES.has(value) || /[\n\r]/.test(value)) throw new PatchError(`${where} "${value}" cannot be used as a name.`);
  return value;
}

function names(raw: unknown, where: string): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.some(item => typeof item !== 'string')) throw new PatchError(`${where} must be a list of names.`);
  return [...new Set(raw.map(item => item.trim()).filter(Boolean))];
}

function text(raw: unknown, where: string, max: number): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') throw new PatchError(`${where} must be text.`);
  const value = raw.trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function price(raw: unknown, where: string): number | string {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return round(raw);
  if (typeof raw === 'string' && raw.trim()) {
    const number = Number(raw);
    return Number.isFinite(number) && number >= 0 ? round(number) : raw.trim().slice(0, 40);
  }
  throw new PatchError(`${where} must be a number of at least 0 (or a text such as "Contact us" for a custom plan).`);
}

function limitValue(raw: unknown, where: string): number | null {
  if (raw === null) return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return raw;
  throw new PatchError(`${where} must be a number of at least 0, or null for unlimited.`);
}

function oneOf(raw: unknown, allowed: string[], fallback: string): string {
  const value = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return allowed.includes(value) ? value : fallback;
}

function unique(values: string[], what: string): string[] {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) throw new PatchError(`There are two of the ${what} "${value}": names must be unique.`);
    seen.add(value);
  }
  return values;
}

function numberOrInfinity(value: number | null | undefined): number {
  return value === null || value === undefined ? Number.POSITIVE_INFINITY : value;
}


function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function isObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
