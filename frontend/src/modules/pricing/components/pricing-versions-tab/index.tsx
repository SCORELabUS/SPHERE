import { compareVersionsOldestFirst } from '../../utils/version-order';
import { useMemo, useState } from 'react';
import { formatDistanceToNow, parseISO } from 'date-fns';
import { FiColumns, FiEye, FiEyeOff } from 'react-icons/fi';
import type { VersionData } from '../../types/card';
import PricingVersionDiff from '../pricing-version-diff';

const downloadIcon = <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" /></svg>;

type Release = Pick<VersionData,'id'|'version'|'createdAt'|'private'> & Partial<Pick<VersionData,'yaml'|'forkedFrom'>>;
type Pair = {from:string;to:string};
interface VersionsProps<T extends Release> {
  versions: T[];
  readOnly?: boolean;
  currentVersion: T | null;
  canDelete: boolean;
  onDownload: (v: T) => void;
  onOpenInEditor?: (v: T) => void;
  onCopyLink: (v: T) => void;
  onDelete: (v: T) => void;
  onSelect: (v: T) => void;
  canChangeVisibility: boolean;
  onToggleVisibility: (v: T) => void;
  onViewOrigin?: (forkedFrom: NonNullable<VersionData['forkedFrom']>) => void;
  /** The pricing is unlisted: its non-private versions are visible with the link, not listed. */
  unlisted?: boolean;
}

export default function PricingVersionsTab(props: VersionsProps<VersionData>) {
  return <ArtifactVersions {...props} format="YAML" renderDiff={pair => <PricingVersionDiff versions={props.versions} initialPair={pair} />} />;
}

export function ArtifactVersions<T extends Release>({
  format, renderDiff, renderLabel, comparisonBase,
  versions,
  readOnly = false,
  currentVersion,
  canDelete,
  onDownload,
  onOpenInEditor,
  onCopyLink,
  onDelete,
  onSelect,
  canChangeVisibility,
  onToggleVisibility,
  onViewOrigin,
  unlisted = false,
 }: VersionsProps<T> & {
 format:string; renderDiff:(pair:Pair)=>React.ReactNode; renderLabel?:(v:T)=>React.ReactNode; comparisonBase?:string;
}) {
  const [comparePair, setComparePair] = useState<{ from: string; to: string } | null>(null);

  // Oldest insertion first, using the same order as the graph and API.
  const byDate = useMemo(() => [...versions].sort(compareVersionsOldestFirst), [versions]);
  const pairFor = (target: T) => {
    const index = byDate.findIndex(v => v.id === target.id);
    const base = byDate[index - 1] ?? byDate[index + 1];
    return { from: base?.id ?? comparisonBase!, to: target.id };
  };
  const canCompare = !readOnly && (versions.length > 1 || !!comparisonBase);

  return (
    <div className="space-y-4">
      {canCompare && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-tp-steel">Pick two versions to see what changed between them.</p>
          <button
            type="button"
            onClick={() => setComparePair(current => (current ? null : pairFor(currentVersion ?? byDate[byDate.length - 1])))}
            aria-pressed={comparePair !== null}
            className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${comparePair ? 'border-tp-primary bg-tp-primary/5 text-tp-primary' : 'border-tp-hairline-strong text-tp-ink hover:border-tp-primary/40'}`}
          >
            <FiColumns className="h-3.5 w-3.5" />
            {comparePair ? 'Hide comparison' : 'Compare versions'}
          </button>
        </div>
      )}
      {comparePair && renderDiff(comparePair)}
    <div className="rounded-xl border border-tp-hairline bg-tp-canvas">
      <div className="divide-y divide-tp-hairline">
        {versions.map(v => (
          <div key={v.id} className={`flex flex-col gap-3 px-4 py-3 transition-colors sm:flex-row sm:items-center sm:justify-between ${v.id === currentVersion?.id ? 'bg-tp-primary/5' : ''}`}>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={() => onSelect(v)} title="View this version" className="cursor-pointer text-sm font-medium text-tp-ink hover:text-tp-primary hover:underline">{v.version}</button>
                {v.id === currentVersion?.id && <span className="rounded-full bg-tp-primary/10 px-2 py-0.5 text-[10px] font-medium text-tp-primary">Current</span>}
                {renderLabel?.(v)}
                {v.private && <span className="rounded-full bg-tp-surface px-2 py-0.5 text-[10px] font-medium text-tp-steel">Private</span>}
                {v.forkedFrom && <span className="rounded-full bg-tp-surface px-2 py-0.5 text-[10px] font-medium text-tp-steel">Forked</span>}
                <span className="text-[11px] text-tp-steel">{formatDistanceToNow(parseISO(v.createdAt))} ago</span>
              </div>
              {v.forkedFrom && (
                <button
                  type="button"
                  onClick={() => onViewOrigin?.(v.forkedFrom!)}
                  className="mt-1 cursor-pointer text-left text-[11px] text-tp-steel underline decoration-dotted hover:text-tp-ink"
                >
                  Forked from <span className="font-medium">{v.forkedFrom.name}</span> (version {v.forkedFrom.version})
                  {v.forkedFrom.collectionName ? <> in <span className="font-medium">{v.forkedFrom.collectionName}</span></> : null}
                  {' · '}
                  <span className="font-medium">{v.forkedFrom.organizationDisplayName}</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-1">
              {canChangeVisibility && (
                <button type="button" onClick={() => onToggleVisibility(v)} title={v.private ? `Private: click to make this version ${unlisted ? 'visible with the link' : 'public'}` : `${unlisted ? 'Visible with the link' : 'Public'}: click to make this version private`} aria-label={v.private ? `Make version ${unlisted ? 'visible with the link' : 'public'}` : 'Make version private'} className={`cursor-pointer rounded-md p-1.5 transition-colors hover:bg-tp-surface ${v.private ? 'text-tp-steel hover:text-tp-ink' : 'text-emerald-700'}`}>
                  {v.private ? <FiEyeOff className="h-4 w-4" /> : <FiEye className="h-4 w-4" />}
                </button>
              )}
              {canCompare && <button type="button" onClick={() => setComparePair(pairFor(v))} title="Compare with the previous version" className="cursor-pointer rounded-md p-1.5 text-tp-steel transition-colors hover:bg-tp-surface hover:text-tp-ink"><FiColumns className="h-4 w-4" /></button>}
              {readOnly ? <a href={v.yaml} download rel="noreferrer" referrerPolicy="no-referrer" title={`Download ${format}`} aria-label={`Download ${format} for version ${v.version}`} className="cursor-pointer rounded-md p-1.5 text-tp-steel transition-colors hover:bg-tp-surface hover:text-tp-ink">{downloadIcon}</a> : <>
              <button type="button" onClick={() => onDownload(v)} title={`Download ${format}`} className="cursor-pointer rounded-md p-1.5 text-tp-steel transition-colors hover:bg-tp-surface hover:text-tp-ink">{downloadIcon}</button>
              {onOpenInEditor && <button type="button" onClick={() => onOpenInEditor(v)} title="Open in editor" className="cursor-pointer rounded-md p-1.5 text-tp-steel transition-colors hover:bg-tp-surface hover:text-tp-ink"><svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M17.25 6.75L22.5 12l-5.25 5.25m-10.5 0L1.5 12l5.25-5.25m7.5-3l-4.5 16.5" /></svg></button>}
              <button type="button" onClick={() => onCopyLink(v)} title="Copy link" className="cursor-pointer rounded-md p-1.5 text-tp-steel transition-colors hover:bg-tp-surface hover:text-tp-ink"><svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m13.35-.622l1.757-1.757a4.5 4.5 0 00-6.364-6.364l-4.5 4.5a4.5 4.5 0 001.242 7.244" /></svg></button>
              </>}
              {canDelete && <button type="button" onClick={() => onDelete(v)} title="Delete version" className="cursor-pointer rounded-md p-1.5 text-tp-steel transition-colors hover:bg-red-50 hover:text-red-500"><svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" /></svg></button>}
            </div>
          </div>
        ))}
      </div>
    </div>
    </div>
  );
}
