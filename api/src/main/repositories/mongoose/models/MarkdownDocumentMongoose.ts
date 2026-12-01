import mongoose, { Schema } from 'mongoose';

// Uploaded Markdown files (see utils/markdown-document.ts): each in a document
// of its own, so long texts never weigh on the documents that refer to them
// (an organization's service tree is a single document). Who may read or write
// one is decided by what it belongs to (`purpose`), never by this collection.
const markdownDocumentSchema = new Schema(
  {
    _organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    // 'service-term' (a consumption term of a service) or 'pricing-datasheet'.
    purpose: { type: String, enum: ['service-term', 'pricing-datasheet'], required: true, immutable: true },
    // The pricing a datasheet belongs to (its identity, so it survives renames and moves).
    _pricingId: { type: Schema.Types.ObjectId, ref: 'PricingIdentity', default: null },
    // Service terms are uploaded before the tree that names them is saved: false
    // until a saved tree refers to them, and again once a saved tree stops
    // naming them. Detached files are deleted a day after `detachedAt`, so an
    // edit still open somewhere keeps its uploads.
    attached: { type: Boolean, default: false },
    detachedAt: { type: Date, default: null },
    fileName: { type: String, required: true },
    content: { type: String, required: true },
    size: { type: Number, required: true },
    _uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

markdownDocumentSchema.index({ _organizationId: 1, purpose: 1, attached: 1 });
markdownDocumentSchema.index(
  { _pricingId: 1 },
  { unique: true, partialFilterExpression: { purpose: 'pricing-datasheet' } }
);

const markdownDocumentModel = mongoose.model('MarkdownDocument', markdownDocumentSchema, 'markdownDocuments');

export default markdownDocumentModel;
