import mongoose from 'mongoose';
import RepositoryBase from '../RepositoryBase';
import CollectionImportMongoose from './models/CollectionImportMongoose';
import PricingCollectionMongoose from './models/PricingCollectionMongoose';
import PricingMongoose, { YAML_PATH_COLLATION } from './models/PricingMongoose';
import {
  ACTIVE_COLLECTION_IMPORT_STATUSES,
  CollectionImportError,
  CollectionImportFile,
  CollectionImportFileStatus,
  CollectionImportStatus,
} from '../../types/models/CollectionImport';

const objectId = (id: string) => new mongoose.Types.ObjectId(id);

/** An import as stored, with plain ids. */
export interface StoredCollectionImport {
  id: string;
  userId: string;
  organizationId: string;
  collectionId: string;
  collectionName: string;
  collectionSlug: string;
  status: CollectionImportStatus;
  files: CollectionImportFile[];
  otherErrors: CollectionImportError[];
  processed: number;
  error?: string;
  attempts: number;
  createdAt: Date;
  startedAt?: Date;
  finishedAt?: Date;
}

function toStored(doc: any): StoredCollectionImport {
  return {
    id: String(doc._id),
    userId: String(doc._userId),
    organizationId: String(doc._organizationId),
    collectionId: String(doc._collectionId),
    collectionName: doc.collectionName,
    collectionSlug: doc.collectionSlug,
    status: doc.status,
    files: (doc.files ?? []).map((file: any) => ({
      name: file.name,
      yaml: file.yaml,
      status: file.status,
      ...(file.error ? { error: file.error } : {}),
    })),
    otherErrors: (doc.otherErrors ?? []).map((item: any) => ({ name: item.name, error: item.error })),
    processed: doc.processed ?? 0,
    error: doc.error ?? undefined,
    attempts: doc.attempts ?? 0,
    createdAt: doc.createdAt,
    startedAt: doc.startedAt ?? undefined,
    finishedAt: doc.finishedAt ?? undefined,
  };
}

class CollectionImportRepository extends RepositoryBase {
  async create(data: {
    id: string;
    userId: string;
    organizationId: string;
    collectionId: string;
    collectionName: string;
    collectionSlug: string;
    files: Array<Pick<CollectionImportFile, 'name' | 'yaml'>>;
    otherErrors: CollectionImportError[];
  }): Promise<StoredCollectionImport> {
    const doc = await CollectionImportMongoose.create({
      _id: objectId(data.id),
      _userId: objectId(data.userId),
      _organizationId: objectId(data.organizationId),
      _collectionId: objectId(data.collectionId),
      collectionName: data.collectionName,
      collectionSlug: data.collectionSlug,
      files: data.files.map(file => ({ ...file, status: 'pending' })),
      otherErrors: data.otherErrors,
    });
    return toStored(doc.toObject());
  }

  async findById(id: string): Promise<StoredCollectionImport | null> {
    if (!mongoose.isValidObjectId(id)) return null;
    const doc = await CollectionImportMongoose.findById(id).lean();
    return doc ? toStored(doc) : null;
  }

  /** The user's imports, the newest first. */
  async findByUser(
    userId: string,
    options: { active?: boolean; collectionId?: string; limit?: number } = {}
  ): Promise<StoredCollectionImport[]> {
    const filter: Record<string, unknown> = { _userId: objectId(userId) };
    if (options.active) filter.status = { $in: ACTIVE_COLLECTION_IMPORT_STATUSES };
    if (options.collectionId) {
      if (!mongoose.isValidObjectId(options.collectionId)) return [];
      filter._collectionId = objectId(options.collectionId);
    }
    const docs = await CollectionImportMongoose.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(options.limit ?? 20)
      .lean();
    return docs.map(toStored);
  }

  /** Unfinished imports, of one user or of everyone. */
  async countActive(userId?: string): Promise<number> {
    return CollectionImportMongoose.countDocuments({
      status: { $in: ACTIVE_COLLECTION_IMPORT_STATUSES },
      ...(userId ? { _userId: objectId(userId) } : {}),
    });
  }

  /** The oldest import waiting its turn, claimed for processing (one more attempt). */
  async claimNext(): Promise<StoredCollectionImport | null> {
    const doc = await CollectionImportMongoose.findOneAndUpdate(
      { status: 'pending' },
      { $set: { status: 'processing', startedAt: new Date() }, $inc: { attempts: 1 } },
      { sort: { createdAt: 1, _id: 1 }, new: true }
    ).lean();
    return doc ? toStored(doc) : null;
  }

  /**
   * Imports a stopped API left `processing`: they wait their turn again. The
   * caller runs this once at startup, while no import of this process runs.
   */
  async requeueInterrupted(): Promise<number> {
    const result = await CollectionImportMongoose.updateMany(
      { status: 'processing' },
      { $set: { status: 'pending' } }
    );
    return result.modifiedCount;
  }

  /** An import of this process that stopped on an error waits its turn again. */
  async requeue(id: string): Promise<boolean> {
    if (!mongoose.isValidObjectId(id)) return false;
    const result = await CollectionImportMongoose.updateOne(
      { _id: objectId(id), status: 'processing' },
      { $set: { status: 'pending' } }
    );
    return result.modifiedCount > 0;
  }

  /** Records what became of one file; it counts as handled only the first time. */
  async markFile(id: string, index: number, status: Exclude<CollectionImportFileStatus, 'pending'>, error?: string) {
    const result = await CollectionImportMongoose.updateOne(
      { _id: objectId(id), [`files.${index}.status`]: 'pending' },
      {
        $set: { [`files.${index}.status`]: status, ...(error ? { [`files.${index}.error`]: error } : {}) },
        $inc: { processed: 1 },
      }
    );
    return result.modifiedCount > 0;
  }

  async finish(id: string, status: 'done' | 'failed', retentionMs: number, error?: string) {
    const finishedAt = new Date();
    await CollectionImportMongoose.updateOne(
      { _id: objectId(id) },
      {
        $set: {
          status,
          finishedAt,
          expiresAt: new Date(finishedAt.getTime() + retentionMs),
          ...(error ? { error } : {}),
        },
      }
    );
  }

  // ------------------------------------------- the collection's own marker

  /** Shows the import's progress on its collection, so every listing can say it is being filled. */
  async setCollectionProgress(collectionId: string, importId: string, processed: number, total: number) {
    await PricingCollectionMongoose.updateOne(
      { _id: objectId(collectionId) },
      { $set: { importing: { importId: objectId(importId), processed, total } } }
    );
  }

  async clearCollectionProgress(collectionId: string, importId: string) {
    await PricingCollectionMongoose.updateOne(
      { _id: objectId(collectionId), 'importing.importId': objectId(importId) },
      { $unset: { importing: 1 } }
    );
  }

  /** Whether a version of the collection already stores this file (added before a restart). */
  async isStoredPricingFile(collectionId: string, yaml: string): Promise<boolean> {
    return Boolean(await PricingMongoose.exists({ yaml, _collectionId: collectionId }).collation(YAML_PATH_COLLATION));
  }

  /** Versions left behind by a collection deleted while its pricings were being added. */
  async dropPricingsOfCollection(collectionId: string) {
    await PricingMongoose.deleteMany({ _collectionId: collectionId });
  }

  /** Whether the collection still exists, with its current slug (it may be renamed meanwhile). */
  async findCollection(collectionId: string): Promise<{ slug: string; name: string; private: boolean } | null> {
    const doc: any = await PricingCollectionMongoose.findById(collectionId).select('slug name private').lean();
    return doc ? { slug: doc.slug, name: doc.name, private: doc.private === true } : null;
  }
}

export default CollectionImportRepository;
