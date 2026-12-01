import type { ServiceConsumptionTerm, ServiceDocumentSummary } from '../../../../api/serviceTreeApi';
import { markdownTitle } from '../../../../../core/utils/markdown-file';

// The consumption terms of a service: cards about how its API is consumed
// (quotas, rate limits, capacity, fair use...). Each names an uploaded Markdown
// file by id; like links and interfaces, a term keeps any other field as given.
// MARKDOWN is the only type so far; a new one (e.g. a link) is one more entry
// in TERM_TYPES and a way to show it.

/** The fields every term has; anything else is a free field, kept and shown as it comes. */
export const TERM_FIELDS = ['type', 'title', 'description', 'documentId', 'fileName', 'size'];

/** The known types, in capitals; the API refuses any other for now. */
export const TERM_TYPES = ['MARKDOWN'];

export const TERM_TITLE_LENGTH = 200;

/** What a term is called: its title, or its file's name. */
export const termLabel = (term: ServiceConsumptionTerm) => term.title.trim() || term.fileName;

/** A new term for a file just uploaded, titled after the file's first heading or name. */
export function termForDocument(
  document: ServiceDocumentSummary,
  content: string
): ServiceConsumptionTerm {
  return {
    type: 'MARKDOWN',
    title: markdownTitle(content, document.fileName, TERM_TITLE_LENGTH),
    description: '',
    documentId: document.id,
    fileName: document.fileName,
    size: document.size,
  };
}

/** A term in the one shape the API returns (named fields first, then the free ones). */
export function normalizeTerm(raw: Record<string, unknown>): ServiceConsumptionTerm {
  const extra = Object.fromEntries(
    Object.entries(raw).filter(([key]) => !TERM_FIELDS.includes(key))
  );
  const type = typeof raw.type === 'string' && raw.type.trim() ? raw.type.trim() : 'MARKDOWN';
  return {
    type: TERM_TYPES.find(known => known === type.toUpperCase()) ?? type,
    title: typeof raw.title === 'string' ? raw.title.trim() : '',
    description: typeof raw.description === 'string' ? raw.description.trim() : '',
    documentId: typeof raw.documentId === 'string' ? raw.documentId.trim().toLowerCase() : '',
    fileName: typeof raw.fileName === 'string' ? raw.fileName : '',
    size: typeof raw.size === 'number' ? raw.size : 0,
    ...extra,
  };
}

/** The free fields of a term, in their order. */
export const termExtras = (term: ServiceConsumptionTerm) =>
  Object.entries(term).filter(([key]) => !TERM_FIELDS.includes(key));
