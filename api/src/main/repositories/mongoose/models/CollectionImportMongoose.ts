import mongoose, { Schema } from 'mongoose';
import { COLLECTION_IMPORT_STATUSES } from '../../../types/models/CollectionImport';

// A collection uploaded as a ZIP whose pricings are added in the background
// (CollectionImportService). The files keep their own status, so an import
// interrupted by a restart goes on with the files it had not handled yet.
const importFileSchema = new Schema(
  {
    name: { type: String, required: true },
    yaml: { type: String, required: true },
    status: { type: String, enum: ['pending', 'done', 'failed'], default: 'pending' },
    error: { type: String, required: false },
  },
  { _id: false }
);

const importErrorSchema = new Schema(
  {
    name: { type: String, required: true },
    error: { type: String, required: true },
  },
  { _id: false }
);

const collectionImportSchema = new Schema(
  {
    _userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    _organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    _collectionId: { type: Schema.Types.ObjectId, ref: 'PricingCollection', required: true },
    collectionName: { type: String, required: true },
    collectionSlug: { type: String, required: true },
    status: { type: String, enum: COLLECTION_IMPORT_STATUSES, default: 'pending', required: true },
    files: { type: [importFileSchema], default: [] },
    /** Files that are not pricings (Markdown terms) and could not be imported with the collection. */
    otherErrors: { type: [importErrorSchema], default: [] },
    processed: { type: Number, default: 0 },
    error: { type: String, required: false },
    attempts: { type: Number, default: 0 },
    startedAt: { type: Date, required: false },
    finishedAt: { type: Date, required: false },
    /** Set when the import finishes: MongoDB removes it then (TTL index). */
    expiresAt: { type: Date, required: false },
  },
  { timestamps: true }
);

collectionImportSchema.index({ _userId: 1, createdAt: -1 });
collectionImportSchema.index({ status: 1, createdAt: 1 });
collectionImportSchema.index({ _collectionId: 1 });
collectionImportSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const collectionImportModel = mongoose.model('CollectionImport', collectionImportSchema, 'collectionImports');

export default collectionImportModel;
