/**
 * What an uploaded Markdown file is for. Each purpose decides who may read and
 * write its documents; the collection only stores them.
 *
 * - `service-term`: a consumption term of a service of an organization's tree,
 *   referenced from the tree by `documentId`.
 * - `pricing-datasheet`: the datasheet of a pricing (one per pricing identity).
 */
export type MarkdownDocumentPurpose = 'service-term' | 'pricing-datasheet';

/** A stored Markdown file without its text. */
export interface MarkdownDocumentSummary {
  id: string;
  fileName: string;
  /** Size of the text in bytes (UTF-8). */
  size: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface MarkdownDocument extends MarkdownDocumentSummary {
  content: string;
}

/** A Markdown file as uploaded, once checked (see `parseMarkdownUpload`). */
export interface MarkdownUpload {
  fileName: string;
  content: string;
  size: number;
}
