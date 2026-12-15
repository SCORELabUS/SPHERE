import type { LeanUser } from '../../types/models/User';
import { hasBetaFeatures } from '../../middlewares/BetaFeaturesMiddleware';
import { artifacts, check, id } from './model';
import { createTerm, mayMove, changeTerm } from './service';
import { denied } from './access';

export async function prepareMembers(ids: unknown, user: LeanUser, organizationId: string) {
  if (ids === undefined) return [];
  check(Array.isArray(ids) && ids.length <= 500);
  if (!ids.length) return [];
  check(hasBetaFeatures(user), denied);
  const terms = await artifacts()
    .find({ organizationId, kind: 'consumption-term', _id: { $in: ids.map(id) } })
    .toArray();
  check(terms.length === ids.length, 'INVALID DATA: Unknown or repeated artifact');
  for (const term of terms) await mayMove(term, user);
  return terms;
}

export async function attachMembers(
  terms: Awaited<ReturnType<typeof prepareMembers>>,
  collectionId: string
) {
  if (!terms.length) return;
  try {
    for (const t of terms) {
      const result = await artifacts().updateOne(
        { _id: t._id, revision: t.revision },
        { $set: { collectionId }, $inc: { revision: 1 } }
      );
      check(result.matchedCount, 'CONFLICT: Membership changed');
    }
  } catch (error) {
    for (const t of terms)
      await artifacts().updateOne(
        { _id: t._id, collectionId, revision: t.revision + 1 },
        { $set: { collectionId: t.collectionId }, $inc: { revision: 1 } }
      );
    throw error;
  }
}

export async function importTerms(
  files: Map<string, string>,
  organizationId: string,
  collectionId: string,
  user: LeanUser,
  errors: { name: string; error: string }[]
) {
  const imported = new Map<string, { id: string; revision: number }>();
  for (const [path, content] of files) {
    const parts = path.replace(/\.(md|markdown)$/i, '').split('/');
    const structured = parts.length === 3 && parts[0] === 'consumption-terms';
    const name = structured ? parts[1] : parts.at(-1)!;
    const version = structured ? parts[2] : '1.0';
    try {
      const prior = imported.get(name);
      if (prior) {
        await changeTerm(
          prior.id,
          { action: 'publish', revision: prior.revision, version, content },
          user
        );
        prior.revision++;
      } else {
        const created = await createTerm(
          { action: 'create', organizationId, collectionId, name, version, content },
          user
        );
        imported.set(name, { ...created, revision: 1 });
      }
    } catch (error: any) {
      errors.push({
        name: path,
        error: error.code === 11000 ? 'Name already exists' : error.message,
      });
    }
  }
}
