import ServiceTree from '../../repositories/mongoose/models/ServiceTreeMongoose';

// Avoid rewriting unrelated edits. Stale tree editors must reload before saving.
export async function detachTerms(organizationId: string, ids: string[]) {
  const target = { type: 'ARTIFACT', documentId: { $in: ids } };
  await ServiceTree.updateOne(
    { _organizationId: organizationId, 'nodes.consumptionTerms': { $elemMatch: target } },
    { $pull: { 'nodes.$[].consumptionTerms': target }, $inc: { revision: 1 } }
  );
}
