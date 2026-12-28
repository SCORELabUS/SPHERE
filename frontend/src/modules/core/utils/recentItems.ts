export interface RecentItem {
  /** A pricing's `pricingId`, a collection's id or an organization's id. */
  id: string;
  name: string;
  orgId: string;
  orgName: string;
  visitedAt: string;
}

const STORAGE_KEYS = {
  pricings: 'sphere:recentPricings',
  collections: 'sphere:recentCollections',
  organizations: 'sphere:recentOrganizations',
} as const;

const MAX_ITEMS = 20;

/**
 * Pricings and collections are kept by their identity, which a rename or a
 * move keeps: the same one opened by its permanent link or from anywhere else
 * is one visit, and others that share its slug in other organizations (or, for
 * pricings, collections) stay apart.
 */
export function isEntityId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
}

function readList(key: string): RecentItem[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeList(key: string, items: RecentItem[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // localStorage full or unavailable — silently ignore
  }
}

function addRecent(key: string, item: Omit<RecentItem, 'visitedAt'>, list = readList(key)): void {
  const rest = list.filter(i => i.id !== item.id);
  writeList(key, [{ ...item, visitedAt: new Date().toISOString() }, ...rest].slice(0, MAX_ITEMS));
}

/** Most recent first, leaving out visits stored by `orgId/slug`, before they had an identity here. */
function readIdentified(key: string): RecentItem[] {
  return readList(key).filter(item => isEntityId(item?.id));
}

/**
 * The visited items a listing returned (asked for by their ids), in the order
 * they were visited, up to `limit`. A visited item the listing left out
 * (deleted, or no longer readable) is skipped.
 */
function pickRecent<T>(
  recents: RecentItem[],
  items: T[],
  limit: number,
  idOf: (item: T) => string | undefined
): Array<T & { visitedAt: string }> {
  const byId = new Map<string, T>();
  for (const item of items) {
    const id = idOf(item);
    if (id) byId.set(id.toLowerCase(), item);
  }
  const picked: Array<T & { visitedAt: string }> = [];
  const seen = new Set<string>();
  for (const recent of recents) {
    if (picked.length >= limit) break;
    const id = recent.id.toLowerCase();
    const item = byId.get(id);
    if (!item || seen.has(id)) continue;
    seen.add(id);
    picked.push({ ...item, visitedAt: recent.visitedAt });
  }
  return picked;
}

/** `item.id` is the pricing's `pricingId`; anything else is not recorded. */
export function addRecentPricing(item: Omit<RecentItem, 'visitedAt'>): void {
  if (!isEntityId(item.id)) return;
  addRecent(STORAGE_KEYS.pricings, item, getRecentPricings());
}

export function getRecentPricings(): RecentItem[] {
  return readIdentified(STORAGE_KEYS.pricings);
}

/** The visited pricings a listing returned (asked for by `pricingIds`), in visit order. */
export function pickRecentPricings<T extends { pricingId?: string }>(
  recents: RecentItem[],
  pricings: T[],
  limit: number
): Array<T & { visitedAt: string }> {
  return pickRecent(recents, pricings, limit, pricing => pricing.pricingId);
}

/** `item.id` is the collection's id; anything else is not recorded. */
export function addRecentCollection(item: Omit<RecentItem, 'visitedAt'>): void {
  if (!isEntityId(item.id)) return;
  addRecent(STORAGE_KEYS.collections, item, getRecentCollections());
}

export function getRecentCollections(): RecentItem[] {
  return readIdentified(STORAGE_KEYS.collections);
}

/** The visited collections a listing returned (asked for by `collectionIds`), in visit order. */
export function pickRecentCollections<T extends { id?: string }>(
  recents: RecentItem[],
  collections: T[],
  limit: number
): Array<T & { visitedAt: string }> {
  return pickRecent(recents, collections, limit, collection => collection.id);
}

export function addRecentOrganization(item: Omit<RecentItem, 'visitedAt'>): void {
  addRecent(STORAGE_KEYS.organizations, item);
}

export function getRecentOrganizations(): RecentItem[] {
  return readList(STORAGE_KEYS.organizations);
}
