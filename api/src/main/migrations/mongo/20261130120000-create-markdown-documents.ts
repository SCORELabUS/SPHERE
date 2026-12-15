import { type Connection } from 'mongoose';
import MarkdownDocumentMongoose from '../../repositories/mongoose/models/MarkdownDocumentMongoose';

// Uploaded Markdown files: consumption terms of services and pricing datasheets (beta).
// Service trees need no change: a node without `consumptionTerms` reads as having none.
export async function up(connection: Connection): Promise<void> {
  const MarkdownDocument = connection.models.MarkdownDocument ||
    connection.model('MarkdownDocument', MarkdownDocumentMongoose.schema, 'markdownDocuments');

  await MarkdownDocument.collection.createIndex({ _organizationId: 1, purpose: 1, attached: 1 });
  await MarkdownDocument.collection.createIndex(
    { _pricingId: 1 },
    { unique: true, partialFilterExpression: { purpose: 'pricing-datasheet' } }
  );
}

export async function down(connection: Connection): Promise<void> {
  await connection.db?.collection('markdownDocuments').drop().catch(() => undefined);
}
