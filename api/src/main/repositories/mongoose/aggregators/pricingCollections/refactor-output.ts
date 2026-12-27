import { PipelineStage } from 'mongoose';

/**
 * The progress of the ZIP whose pricings are being added to a collection, only
 * while it lasts (`CollectionImportService`); absent otherwise.
 */
export const collectionImportingOutput = {
  $cond: [
    { $ifNull: ['$importing', false] },
    {
      importId: { $toString: '$importing.importId' },
      processed: '$importing.processed',
      total: '$importing.total',
    },
    '$$REMOVE',
  ],
};

export const refactorCollectionOutput: PipelineStage = {
  $project: {
    id: { $toString: '$_id' },
    _id: 0,
    organization: {
      name: 1,
      displayName: 1,
      avatar: 1,
      id: { $toString: '$organization.id' },
    },
    name: 1,
    slug: 1,
    numberOfPricings: 1,
    importing: collectionImportingOutput,
  },
};