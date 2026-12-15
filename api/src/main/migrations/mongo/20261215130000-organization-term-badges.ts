import type { Connection } from 'mongoose';
import { randomBytes } from 'node:crypto';

type Badge = { id: string; name: string; color: string };
type Legacy = {
  _id: string;
  organizationId: string;
  kind: string;
  badges?: string[];
  badgeColors?: string[];
  badgeIds?: string[];
};
type Catalog = { _id: string; revision: number; badges: Badge[] };
const palette = ['#e7e5df', '#cce2ff', '#ddd9ff', '#cef5e3'];

// Store each catalog before converting its assignments, so an interrupted run is resumable.
export async function up(connection: Connection) {
  const terms = connection.db!.collection<Legacy>('artifacts');
  const catalogs = connection.db!.collection<Catalog>('termBadgeCatalogs');
  const filter = { kind: 'consumption-term', badgeIds: { $exists: false } };
  for (const org of await terms.distinct('organizationId', filter)) {
    const rows = await terms
      .find({ ...filter, organizationId: org }, { projection: { badges: 1, badgeColors: 1 } })
      .sort({ _id: 1 })
      .toArray();
    const existing = await catalogs.findOne({ _id: org });
    const badges = existing?.badges ?? [];
    const key = (name: string) => name.trim().normalize('NFC').toLowerCase();
    const known = new Map(badges.map(b => [key(b.name), b]));
    const changes = rows.map(row => {
      const ids = (row.badges ?? []).map((name, i) => {
        let badge = known.get(key(name));
        if (!badge) {
          const color =
            row.badgeColors?.[i] ?? palette[/^business$/i.test(name) ? 2 : i % palette.length];
          badge = { id: randomBytes(12).toString('hex'), name, color };
          known.set(key(name), badge);
          badges.push(badge);
        }
        return badge.id;
      });
      return {
        updateOne: {
          filter: { _id: row._id, ...filter },
          update: {
            $set: { badgeIds: [...new Set(ids)] },
            $unset: { badges: '', badgeColors: '' } as const,
          },
        },
      };
    });
    if (badges.length)
      await catalogs.updateOne(
        { _id: org },
        { $set: { badges }, $setOnInsert: { revision: 1 } },
        { upsert: true }
      );
    if (changes.length) await terms.bulkWrite(changes);
  }
}
export async function down(connection: Connection) {
  const terms = connection.db!.collection<Legacy>('artifacts');
  const catalogs = connection.db!.collection<Catalog>('termBadgeCatalogs');
  for await (const term of terms.find({ kind: 'consumption-term', badgeIds: { $exists: true } })) {
    const catalog = await catalogs.findOne({ _id: term.organizationId });
    const badges = term.badgeIds!.flatMap(key => catalog?.badges.find(b => b.id === key) ?? []);
    await terms.updateOne(
      { _id: term._id },
      {
        $set: { badges: badges.map(b => b.name), badgeColors: badges.map(b => b.color) },
        $unset: { badgeIds: '' },
      }
    );
  }
}
