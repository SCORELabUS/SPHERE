import { useMemo } from 'react';
import { ArtifactVersionGraph } from '../pricing/components/pricing-version-graph';
import type { PricingGraphLane } from '../pricing/types/graph';
import type { Term } from './api';
import { Changes } from './Review';

function lane(term: Term, parent?: Term): PricingGraphLane {
  const base = parent?.versions.find(v => v.id === term.origin?.versionId);
  const first = term.versions.reduce((earliest, v) =>
    Date.parse(v.addedAt ?? v.createdAt) <= Date.parse(earliest.addedAt ?? earliest.createdAt)
      ? v
      : earliest
  );
  return {
    pricingId: term.id,
    name: term.name,
    slug: term.slug,
    role: 'current',
    available: true,
    organization: {
      id: term.organizationId,
      name: '',
      displayName: term.organizationName || 'Organization',
    },
    collectionSlug: null,
    versions: term.versions.map(v => ({
      ...v,
      addedAt: v.addedAt ?? v.createdAt,
      yaml: null,
      forkedFrom:
        parent && base && v.id === first.id
          ? { pricingId: parent.id, version: base.version }
          : null,
      mergedFrom: v.mergedFrom
        ? { number: v.mergedFrom, prId: String(v.mergedFrom), from: null }
        : undefined,
    })),
  };
}
export function TermGraph({
  term,
  parent,
  current,
  select,
}: {
  term: Term;
  parent?: Term;
  current: string;
  select: (id: string) => void;
}) {
  const graph = useMemo(() => {
    const lanes = [lane(term, parent)];
    if (parent) lanes.unshift({ ...lane(parent), role: 'source' });
    return { pricingId: term.id, lanes, truncated: false };
  }, [term, parent]);
  return (
    <ArtifactVersionGraph
      graph={graph}
      noun="agreement"
      currentVersionId={current}
      onSelectVersion={select}
      href={(l, id) => '/ct/' + l.pricingId + (id ? '?version=' + id : '')}
      renderChange={(id, { left, top }) => {
        const source = term.versions.some(v => v.id === id) ? term : parent;
        if (!source) return null;
        const index = source.versions.findIndex(v => v.id === id);
        const previous =
          source === term &&
          graph.lanes.find(l => l.pricingId === term.id)?.versions.find(v => v.id === id)
            ?.forkedFrom
            ? parent?.versions.find(v => v.id === source.origin?.versionId)
            : source.versions[index + 1];
        return (
          <aside
            style={{ left, top }}
            className="pointer-events-none absolute z-20 max-h-64 w-72 -translate-x-1/2 overflow-hidden rounded-xl border border-tp-hairline bg-tp-canvas p-3 shadow-lg"
          >
            <strong>{source.versions[index].version}</strong>
            <Changes before={previous?.content ?? ''} after={source.versions[index].content} />
          </aside>
        );
      }}
    />
  );
}
