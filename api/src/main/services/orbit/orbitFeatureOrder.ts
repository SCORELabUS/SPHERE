/**
 * How ORBIT arranges the features of a pricing, by code so it is always the
 * same: similar features share a tag (Pricing2Yaml's root `tags` list and each
 * feature's `tag`), and features go in one order. Users see the features
 * without a tag first and then each tag, in the order of `tags` (the pricing
 * page and the visual editor both draw them so); inside each of those groups,
 * the ones with a usage limit go first, then the boolean ones, then the numbers
 * and the texts last, each from the feature most plans include to the one the
 * fewest do.
 *
 * It works on the document as data, either the user's YAML or the pricing
 * pricing4ts parses from it, and never changes what it is given. Pure: no I/O.
 */

/** From this many features on, the ones alike are worth grouping with tags. */
export const MANY_FEATURES = 8;
/** A tag groups features: one with fewer than this many is no group. */
export const MIN_FEATURES_PER_TAG = 2;
/** What `order` takes for the features instead of a list of names. */
export const RECOMMENDED_ORDER = 'recommended';

/** The kinds of features in the order they go; one with a usage limit is of the first, whatever its type. */
const KINDS = ['usage limit', 'boolean', 'number', 'text'];

type AnyMap = Record<string, any>;

interface Standing {
  /** Where its kind goes in `KINDS`. */
  kind: number;
  plans: number;
  addOns: number;
}

export interface FeatureGroup {
  /** Null for the features without a tag. */
  tag: string | null;
  features: string[];
}

/** The features in the recommended order, by tag: the ones without a tag first, then each tag. */
export function recommendedFeatureGroups(document: unknown): FeatureGroup[] {
  const features = mapOf(document, 'features');
  const standings = featureStandings(document);
  const names = Object.keys(features);
  return [null, ...tagsInOrder(document)]
    .map(tag => ({ tag, features: sortFeatures(names.filter(name => tagOf(features[name]) === tag), standings) }))
    .filter(group => group.features.length > 0);
}

export interface FeatureOrderProblem {
  /** The first feature that should not be where it is, and the one that should go before it. */
  early: string;
  late: string;
  /** Null when they are of the same group and only their order is wrong. */
  reason: 'order' | 'groups';
}

/** The first thing out of the recommended order, or null when the features follow it. */
export function featureOrderProblem(document: unknown): FeatureOrderProblem | null {
  const names = Object.keys(mapOf(document, 'features'));
  const groups = recommendedFeatureGroups(document);
  const order = groups.flatMap(group => group.features);
  const at = names.findIndex((name, index) => name !== order[index]);
  if (at === -1) return null;
  const groupOf = (name: string) => groups.findIndex(group => group.features.includes(name));
  return { early: names[at], late: order[at], reason: groupOf(names[at]) === groupOf(order[at]) ? 'order' : 'groups' };
}

/** A feature as a finding names it, e.g. "exports (usage limit, 3 plans)". */
export function describeFeature(document: unknown, name: string): string {
  const standing = featureStandings(document).get(name);
  if (!standing) return name;
  const kind = KINDS[standing.kind];
  const where = standing.plans ? count(standing.plans, 'plan') : standing.addOns ? count(standing.addOns, 'add-on') : 'no plan';
  return `${name} (${kind}, ${where})`;
}

/**
 * The features no plan or add-on includes, so no customer can have them: off by
 * default and never turned on, private plans and add-ons counted too. A usage
 * limit does not make up for it: it says how much of the feature there is, not
 * who has it. Without plans, what is on by default comes with any add-on; without
 * add-ons either there is nothing to be in yet, so none is missing.
 */
export function orphanFeatures(document: unknown): string[] {
  const features = mapOf(document, 'features');
  const standings = featureStandings(document);
  const noPlans = Object.keys(mapOf(document, 'plans')).length === 0;
  if (noPlans && Object.keys(mapOf(document, 'addOns')).length === 0) return [];
  return Object.keys(features).filter(name => {
    const { plans, addOns } = standings.get(name)!;
    return plans === 0 && addOns === 0 && !(noPlans && offered(features[name], features[name]?.defaultValue));
  });
}

/** The document with every feature in the recommended order; the same one when it already is. */
export function orderFeatures(document: unknown): unknown {
  if (!isMap(document) || !featureOrderProblem(document)) return document;
  const features = document.features;
  const order = recommendedFeatureGroups(document).flatMap(group => group.features);
  return { ...document, features: Object.fromEntries(order.map(name => [name, features[name]])) };
}

/**
 * A JSON Patch can only append a new key, so the features it added at the end
 * go where the recommended order puts them among the others of their tag, which
 * stay where they are even if they do not follow that order.
 */
export function placeNewFeatures(before: unknown, after: unknown): unknown {
  if (!isMap(before) || !isMap(after) || !isMap(before.features) || !isMap(after.features)) return after;
  const oldNames = Object.keys(before.features);
  const names = Object.keys(after.features);
  const kept = names.filter(name => oldNames.includes(name));
  // A map the patch wrote in another order stays as it wrote it.
  if (kept.join('\u0000') !== oldNames.filter(name => kept.includes(name)).join('\u0000')) return after;
  let split = names.length;
  while (split > 0 && !oldNames.includes(names[split - 1])) split--;
  // Renaming the last features also leaves new names at the end: those keep their place.
  for (let index = oldNames.length - 1; index >= 0 && !kept.includes(oldNames[index]) && split < names.length; index--) split++;
  if (split === names.length || split === 0) return after;

  const features = after.features;
  const standings = featureStandings(after);
  const order = names.slice(0, split);
  const tags = [null, ...tagsInOrder(after)];
  const groupOf = (name: string) => tags.indexOf(tagOf(features[name]));
  for (const name of sortFeatures(names.slice(split), standings)) {
    const group = groupOf(name);
    let at = -1;
    order.forEach((other, index) => {
      if (groupOf(other) === group && compareStandings(standings.get(other)!, standings.get(name)!) <= 0) at = index + 1;
    });
    // Nothing of its tag goes before it: right before the first of its tag, or after the tags that go before.
    if (at === -1) at = order.findIndex(other => groupOf(other) === group);
    if (at === -1) at = order.reduce((last, other, index) => (groupOf(other) < group ? index + 1 : last), 0);
    order.splice(at, 0, name);
  }
  if (order.join('\u0000') === names.join('\u0000')) return after;
  return { ...after, features: Object.fromEntries(order.map(name => [name, features[name]])) };
}

/**
 * pricing4ts refuses a tag that the root `tags` list does not declare: the ones
 * the features use and the list lacks are added at its end, in the order of
 * their first feature. A list the change adds goes right before the features.
 */
export function declareTags(before: unknown, after: unknown): unknown {
  if (!isMap(after) || !isMap(after.features)) return after;
  if (after.tags !== undefined && after.tags !== null && !Array.isArray(after.tags)) return after;
  const declared: unknown[] = Array.isArray(after.tags) ? after.tags : [];
  const standings = featureStandings(after);
  const firstOf = (tag: string) => {
    const names = Object.keys(after.features).filter(name => tagOf(after.features[name]) === tag);
    return standings.get(sortFeatures(names, standings)[0])!;
  };
  const missing = tagsInOrder(after)
    .filter(tag => !declared.includes(tag))
    .sort((a, b) => compareStandings(firstOf(a), firstOf(b)));
  const added = !isMap(before) || !('tags' in before);
  if (missing.length === 0 && !(added && declared.length > 0)) return after;
  const tags = [...declared, ...missing];
  if (!added && 'tags' in after) return { ...after, tags };
  return Object.fromEntries(
    Object.entries(after)
      .filter(([key]) => key !== 'tags')
      .flatMap(([key, value]) => (key === 'features' ? [['tags', tags], [key, value]] : [[key, value]]))
  );
}

/**
 * The tags of a pricing ORBIT suggests: the ones the user already had stay as
 * they were, on their features and in the list, and a new one stays only where
 * it groups something, in a pricing with enough features to need groups.
 */
export function settleSuggestedTags(before: unknown, after: unknown): unknown {
  if (!isMap(after) || !isMap(after.features)) return after;
  const own = tagsInOrder(before);
  const oldFeatures = mapOf(before, 'features');
  const names = Object.keys(after.features);
  const seen = [...own];
  const tags = new Map<string, string | null>();
  for (const name of names) {
    const tag = tagOf(oldFeatures[name]) ?? cleanTag(after.features[name]?.tag, seen);
    if (tag && !seen.includes(tag)) seen.push(tag);
    tags.set(name, tag);
  }
  const sizeOf = (tag: string) => names.filter(name => tags.get(name) === tag).length;
  let fresh = seen.filter(tag => !own.includes(tag) && names.length >= MANY_FEATURES && sizeOf(tag) >= MIN_FEATURES_PER_TAG);
  // One tag for every feature groups nothing.
  if (own.length === 0 && fresh.length === 1 && sizeOf(fresh[0]) === names.length) fresh = [];

  const features = Object.fromEntries(
    names.map(name => {
      const feature = after.features[name];
      if (!isMap(feature)) return [name, feature];
      const tag = tags.get(name) ?? null;
      const settled = tag !== null && (own.includes(tag) || fresh.includes(tag)) ? tag : null;
      if (settled === tagOf(feature)) return [name, feature];
      return [name, settled === null ? withoutTag(feature) : withTag(feature, settled)];
    })
  );
  // The list as the user had it; `declareTags` adds the new ones.
  const settled: AnyMap = { ...after, features };
  if (isMap(before) && 'tags' in before) settled.tags = before.tags;
  else delete settled.tags;
  return declareTags(before, settled);
}

/** The tags in the order users see them: the declared ones, then any other as the features name them. */
export function tagsInOrder(document: unknown): string[] {
  const declared = isMap(document) && Array.isArray(document.tags) ? document.tags : [];
  const used = Object.values(mapOf(document, 'features')).map(tagOf);
  const tags = [...declared.map(tag => (typeof tag === 'string' ? tag.trim() : '')), ...used].filter((tag): tag is string => !!tag);
  return [...new Set(tags)];
}

/** A plan's value: its own `value`, or the default of the feature or limit. */
export function valueOf(entry: any, definition: any): unknown {
  if (entry && typeof entry === 'object' && 'value' in entry && entry.value !== undefined && entry.value !== null) return entry.value;
  return definition?.defaultValue;
}

/** Whether a value gives the feature: true, a positive number or a non-empty text or list. */
export function offered(definition: any, value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value > 0;
  if (typeof value === 'string') return value.trim() !== '' && !/^(none|no|false|n\/a|[-–—]+|not (included|available))$/i.test(value.trim());
  if (Array.isArray(value)) return value.length > 0;
  return definition !== undefined;
}

// ---------------------------------------------------------------------------

function featureStandings(document: unknown): Map<string, Standing> {
  const features = mapOf(document, 'features');
  const plans = Object.values(mapOf(document, 'plans'));
  const addOns = Object.values(mapOf(document, 'addOns'));
  const limited = new Set<unknown>(
    Object.values(mapOf(document, 'usageLimits')).flatMap(limit => (Array.isArray(limit?.linkedFeatures) ? limit.linkedFeatures : []))
  );
  return new Map(
    Object.entries(features).map(([name, feature]) => [
      name,
      {
        kind: KINDS.indexOf(limited.has(name) ? 'usage limit' : typeOf(feature)),
        plans: plans.filter(plan => offered(feature, valueOf(plan?.features?.[name], feature))).length,
        // An add-on only gives the features it names.
        addOns: addOns.filter(addOn => isMap(addOn?.features) && name in addOn.features && offered(feature, valueOf(addOn.features[name], feature))).length,
      } as Standing,
    ])
  );
}

/** By kind, and each from the most plans to the fewest, add-ons telling apart what no plan has. */
function compareStandings(a: Standing, b: Standing): number {
  return a.kind - b.kind || b.plans - a.plans || (a.plans === 0 ? b.addOns - a.addOns : 0);
}

/** Sorted by standing; the ones that tie stay as they were. */
function sortFeatures(names: string[], standings: Map<string, Standing>): string[] {
  return names
    .map((name, index) => ({ name, index }))
    .sort((a, b) => compareStandings(standings.get(a.name)!, standings.get(b.name)!) || a.index - b.index)
    .map(item => item.name);
}

function typeOf(feature: any): string {
  const type = String(feature?.valueType ?? 'BOOLEAN').toUpperCase();
  return type === 'BOOLEAN' ? 'boolean' : type === 'TEXT' ? 'text' : 'number';
}

function tagOf(feature: unknown): string | null {
  const tag = isMap(feature) && typeof feature.tag === 'string' ? feature.tag.trim() : '';
  return tag || null;
}

/** A tag as the model wrote it, in the words of a known one that only differs in case or spaces. */
export function cleanTag(raw: unknown, known: string[]): string | null {
  const tag = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  return known.find(other => other.toLowerCase() === tag.toLowerCase()) ?? (tag || null);
}

/** Sets a feature's tag where it is or, when it is new, after the description, as the visual editor writes it. */
export function withTag(feature: AnyMap, tag: string): AnyMap {
  if ('tag' in feature) return { ...feature, tag };
  if (!('description' in feature)) return { ...feature, tag };
  return Object.fromEntries(Object.entries(feature).flatMap(([key, value]) => (key === 'description' ? [[key, value], ['tag', tag]] : [[key, value]])));
}

function withoutTag(feature: AnyMap): AnyMap {
  return Object.fromEntries(Object.entries(feature).filter(([key]) => key !== 'tag'));
}

function mapOf(document: unknown, key: string): AnyMap {
  const map = isMap(document) ? document[key] : undefined;
  return isMap(map) ? map : {};
}

function isMap(value: unknown): value is AnyMap {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function count(amount: number, noun: string): string {
  return `${amount} ${noun}${amount === 1 ? '' : 's'}`;
}
