import type { ServiceConsumptionTerm } from '../../../../api/serviceTreeApi';

export const TERM_FIELDS = ['type', 'title', 'description', 'documentId', 'fileName', 'size'];

/** What a term is called: its title, or its file's name. */
export const termLabel = (term: ServiceConsumptionTerm) => term.title.trim() || term.fileName;

/** The free fields of a term, in their order. */
export const termExtras = (term: ServiceConsumptionTerm) =>
  Object.entries(term).filter(([key]) => !TERM_FIELDS.includes(key));
