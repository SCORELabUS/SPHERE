import mongoose from 'mongoose';
import RepositoryBase from '../RepositoryBase';
import MarkdownDocumentMongoose from './models/MarkdownDocumentMongoose';
import {
  MarkdownDocument,
  MarkdownDocumentPurpose,
  MarkdownDocumentSummary,
  MarkdownUpload,
} from '../../types/models/MarkdownDocument';

const SUMMARY_FIELDS = '_id fileName size createdAt updatedAt';

function toSummary(doc: any): MarkdownDocumentSummary {
  return {
    id: String(doc._id),
    fileName: doc.fileName,
    size: doc.size,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function toDocument(doc: any): MarkdownDocument {
  return { ...toSummary(doc), content: doc.content };
}

const objectIds = (ids: string[]) =>
  ids.filter(id => mongoose.isValidObjectId(id)).map(id => new mongoose.Types.ObjectId(id));

/**
 * Uploaded Markdown files (see `MarkdownDocumentMongoose`). Reads always name
 * the organization and purpose a document must have, so an id from somewhere
 * else never reaches it.
 */
class MarkdownDocumentRepository extends RepositoryBase {
  async createServiceTerm(organizationId: string, upload: MarkdownUpload, userId: string): Promise<MarkdownDocumentSummary> {
    const doc = await MarkdownDocumentMongoose.create({
      _organizationId: new mongoose.Types.ObjectId(organizationId),
      purpose: 'service-term',
      attached: false,
      detachedAt: new Date(),
      ...upload,
      _uploadedBy: new mongoose.Types.ObjectId(userId),
    });
    return toSummary(doc);
  }

  async countDetached(organizationId: string): Promise<number> {
    return MarkdownDocumentMongoose.countDocuments({
      _organizationId: new mongoose.Types.ObjectId(organizationId),
      purpose: 'service-term',
      attached: false,
    });
  }

  async findOne(
    organizationId: string,
    purpose: MarkdownDocumentPurpose,
    documentId: string
  ): Promise<(MarkdownDocument & { attached: boolean }) | null> {
    if (!mongoose.isValidObjectId(documentId)) return null;
    const doc: any = await MarkdownDocumentMongoose.findOne({
      _id: new mongoose.Types.ObjectId(documentId),
      _organizationId: new mongoose.Types.ObjectId(organizationId),
      purpose,
    }).lean();
    return doc ? { ...toDocument(doc), attached: doc.attached === true } : null;
  }

  /** The summaries of these documents that belong to the organization, by id. */
  async findSummaries(
    organizationId: string,
    purpose: MarkdownDocumentPurpose,
    documentIds: string[]
  ): Promise<Map<string, MarkdownDocumentSummary>> {
    const ids = objectIds(documentIds);
    if (!ids.length) return new Map();
    const docs = await MarkdownDocumentMongoose.find({
      _id: { $in: ids },
      _organizationId: new mongoose.Types.ObjectId(organizationId),
      purpose,
    })
      .select(SUMMARY_FIELDS)
      .lean();
    return new Map(docs.map(doc => [String(doc._id), toSummary(doc)]));
  }

  /**
   * Brings the files of an organization's consumption terms in line with its
   * tree as last saved (`referenced`, read after the save): the files it names
   * are attached, the others detached, and files detached for longer than
   * `graceMs` deleted. An upload no saved tree took yet is detached from the
   * start, so a draft being edited somewhere keeps its files for that long. A
   * file is only deleted after the step that would have attached it again, so
   * two saves at once can at worst detach a file for a while, never delete one
   * a tree names.
   */
  async syncServiceTerms(organizationId: string, referenced: string[], graceMs: number): Promise<void> {
    const _organizationId = new mongoose.Types.ObjectId(organizationId);
    const ids = objectIds(referenced);
    const now = new Date();
    if (ids.length) {
      await MarkdownDocumentMongoose.updateMany(
        { _id: { $in: ids }, _organizationId, purpose: 'service-term' },
        { $set: { attached: true, detachedAt: null } },
        { timestamps: false }
      );
    }
    await MarkdownDocumentMongoose.updateMany(
      { _organizationId, purpose: 'service-term', attached: true, _id: { $nin: ids } },
      { $set: { attached: false, detachedAt: now } },
      { timestamps: false }
    );
    await MarkdownDocumentMongoose.deleteMany({
      _organizationId,
      purpose: 'service-term',
      attached: false,
      _id: { $nin: ids },
      detachedAt: { $lt: new Date(now.getTime() - graceMs) },
    });
  }

  async findDatasheet(pricingId: string): Promise<MarkdownDocument | null> {
    if (!mongoose.isValidObjectId(pricingId)) return null;
    const doc = await MarkdownDocumentMongoose.findOne({
      _pricingId: new mongoose.Types.ObjectId(pricingId),
      purpose: 'pricing-datasheet',
    }).lean();
    return doc ? toDocument(doc) : null;
  }

  /** Stores the datasheet of a pricing, replacing the one it had. */
  async saveDatasheet(
    pricingId: string,
    organizationId: string,
    upload: MarkdownUpload,
    userId: string
  ): Promise<MarkdownDocument> {
    const doc = await MarkdownDocumentMongoose.findOneAndUpdate(
      { _pricingId: new mongoose.Types.ObjectId(pricingId), purpose: 'pricing-datasheet' },
      {
        $set: {
          ...upload,
          _organizationId: new mongoose.Types.ObjectId(organizationId),
          attached: true,
          _uploadedBy: new mongoose.Types.ObjectId(userId),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    return toDocument(doc);
  }

  async deleteDatasheet(pricingId: string): Promise<boolean> {
    if (!mongoose.isValidObjectId(pricingId)) return false;
    const result = await MarkdownDocumentMongoose.deleteOne({
      _pricingId: new mongoose.Types.ObjectId(pricingId),
      purpose: 'pricing-datasheet',
    });
    return result.deletedCount > 0;
  }
}

export default MarkdownDocumentRepository;
