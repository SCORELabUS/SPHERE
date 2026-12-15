import type { EditorSourcePricing } from '../contexts/editorValueContext';

/** Fast loads should not flash a full-screen loading state. */
export const LOADING_INDICATOR_DELAY_MS = 300;

/** If Monaco is slow, let it show its own loading state without covering the page. */
export const EDITOR_WAIT_MS = 10_000;

export interface PublishedEditorSource extends EditorSourcePricing {
  yaml: string;
}

export function editorSourceFromNavigation(state: unknown, query: URLSearchParams): PublishedEditorSource | undefined {
  const source = (state as { publishedPricing?: PublishedEditorSource } | null)?.publishedPricing;
  if (!source?.yaml || `${source.organizationId}/${source.slug}` !== query.get('source')
    || source.version !== query.get('version') || source.collectionSlug !== query.get('collection')) return;
  return source;
}
