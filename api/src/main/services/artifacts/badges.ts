import mongoose from 'mongoose';
import { check, id, label, newId } from './model';

export type Badge = { id: string; name: string; color: string };
type Catalog = { _id: string; revision: number; badges: Badge[] };
export const catalogs = () => mongoose.connection.db!.collection<Catalog>('termBadgeCatalogs');
export const badgeKey = (name: string) => name.trim().normalize('NFC').toLowerCase();

export async function catalog(org: string) {
  const row = await catalogs().findOne({ _id: org });
  return { revision: row?.revision ?? 0, badges: row?.badges ?? [] };
}

export function definitions(input: unknown, previous: Badge[]) {
  check(Array.isArray(input));
  const existing = new Set(previous.map(b => b.id));
  const names = new Set<string>();
  return input.map(item => {
    check(item && typeof item === 'object');
    const name = label(item.name, 40);
    const key = badgeKey(name);
    check(!names.has(key), 'INVALID DATA: Badge names must be unique');
    names.add(key);
    check(
      typeof item.color === 'string' && /^#[0-9a-f]{6}$/i.test(item.color),
      'INVALID DATA: Invalid badge color'
    );
    const keyId = item.id === undefined ? newId() : id(item.id);
    check(
      item.id === undefined || existing.delete(keyId),
      'INVALID DATA: Unknown or repeated badge'
    );
    return { id: keyId, name, color: String(item.color) };
  });
}

export async function saveCatalog(org: string, input: Record<string, unknown>) {
  const current = await catalog(org);
  const stale = 'CONFLICT: Badges have changed. Reload and try again.';
  check(input?.revision === current.revision, stale);
  const badges = definitions(input.badges, current.badges);
  const next = { revision: current.revision + 1, badges };
  if (!current.revision) {
    try {
      await catalogs().insertOne({ _id: org, ...next });
    } catch (e: any) {
      if (e.code === 11000) throw new Error(stale);
      throw e;
    }
  } else {
    const result = await catalogs().updateOne(
      { _id: org, revision: current.revision },
      { $set: next }
    );
    check(result.matchedCount, stale);
  }
  return next;
}

// Deleted IDs are never reused. A stale assignment cannot reappear after a name is reused.
export function selectedBadges(ids: string[], available: Badge[]) {
  const byId = new Map(available.map(b => [b.id, b]));
  return ids.flatMap(key => byId.get(key) ?? []);
}

export function assignments(input: Record<string, unknown>, available: Badge[]) {
  check(
    input.badgeColors === undefined,
    'INVALID DATA: Manage badge colors in organization settings'
  );
  check(input.badgeIds === undefined || input.badges === undefined);
  const values = input.badgeIds !== undefined ? input.badgeIds : input.badges;
  if (values === undefined) return [];
  check(Array.isArray(values) && values.length <= 8, 'INVALID DATA: Choose up to eight badges');
  const ids = values.map(value => {
    const key = label(value, 40);
    const match = available.find(b =>
      input.badgeIds !== undefined ? b.id === key : badgeKey(b.name) === badgeKey(key)
    );
    check(match, 'INVALID DATA: Choose an existing organization badge');
    return match.id;
  });
  check(new Set(ids).size === ids.length, 'INVALID DATA: Repeated badge');
  return ids;
}
