import Iconify from '../../../../../core/components/iconify';
import { useTerms } from '../../../../../artifacts/api';
import type { ServiceConsumptionTerm, ServiceNode } from '../../../../api/serviceTreeApi';
import { ArtifactPicker } from './ServiceNodePanels';
import { termLabel } from './consumptionTerms';

interface Props {
  org: string;
  node: ServiceNode;
  onChange: (terms: ServiceConsumptionTerm[], field: string) => void;
}

export default function ConsumptionTermEditor({ org, node, onChange }: Props) {
  const { data, error } = useTerms(org);
  const list = node.consumptionTerms;
  const unlink = (term: ServiceConsumptionTerm) =>
    onChange(
      list.filter(t => t !== term),
      'consumptionTerms'
    );
  const toggle = (id: string) => {
    const current = list.find(t => t.type === 'ARTIFACT' && t.documentId === id);
    if (current) return unlink(current);
    const term = data?.find(t => t.id === id);
    if (term)
      onChange(
        [
          ...list,
          {
            type: 'ARTIFACT',
            documentId: term.id,
            title: term.name,
            description: term.description,
            fileName: term.version,
            size: 0,
          },
        ],
        'consumptionTerms'
      );
  };
  return (
    <div className="grid gap-2">
      {list.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {list.map(term => (
            <span
              key={term.type + term.documentId}
              className="flex items-center gap-1 rounded-full border border-tp-hairline bg-tp-canvas py-0.5 pl-2.5 pr-1 text-xs text-tp-ink"
            >
              {term.type === 'ARTIFACT' ? (
                <a
                  className="hover:text-tp-primary hover:underline"
                  href={'/ct/' + term.documentId}
                  target="_blank"
                  rel="noreferrer"
                >
                  {termLabel(term)}
                </a>
              ) : (
                <span>{termLabel(term)} · Legacy file</span>
              )}
              <button
                type="button"
                aria-label={'Unlink ' + termLabel(term)}
                onClick={() => unlink(term)}
                className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-tp-steel hover:bg-tp-severity-error-bg hover:text-tp-severity-error"
              >
                <Iconify icon="mdi:close" width={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      <ArtifactPicker
        noun="consumption term"
        items={
          data?.map(t => ({ id: t.id, name: t.name, detail: 'Latest · ' + t.version })) ?? null
        }
        error={error ?? null}
        selected={list.filter(t => t.type === 'ARTIFACT').map(t => t.documentId)}
        onToggle={toggle}
      />
    </div>
  );
}
