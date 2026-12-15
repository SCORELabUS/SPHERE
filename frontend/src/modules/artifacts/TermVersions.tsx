import SphereSelect from '../core/components/SphereSelect';
import { useState } from 'react';
import { ArtifactVersions } from '../pricing/components/pricing-versions-tab';
import { permanentLinkUrl } from '../core/utils/permanent-link';
import customAlert from '../core/utils/custom-alert';
import { Changes, type Act } from './Review';
import { TermGraph } from './TermGraph';
import type { Term, Version } from './api';
import { field } from './forms';

function save(blob: Blob, filename: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

function filename(t: Term, v: Version) {
  return t.slug + '-' + v.version.replace(/[^a-z0-9._-]/gi, '_') + '.md';
}
export function download(t: Term, v: Version) {
  save(new Blob([v.content], { type: 'text/markdown;charset=utf-8' }), filename(t, v));
}
export async function downloadAll(t: Term) {
  try {
    const { zipSync, strToU8 } = await import('fflate');
    const entries = Object.fromEntries(
      t.versions.map((v, i) => [
        String(t.versions.length - i).padStart(3, '0') + '-' + filename(t, v),
        strToU8(v.content),
      ])
    );
    save(
      new Blob([new Uint8Array(zipSync(entries))], { type: 'application/zip' }),
      t.slug + '-versions.zip'
    );
  } catch {
    customAlert('Could not prepare the archive', 'error');
  }
}
export function versionLink(t: Term, v: Version) {
  return permanentLinkUrl('ct', t.id) + '?version=' + v.id;
}
export async function copyVersion(t: Term, v: Version) {
  const link = versionLink(t, v);
  try {
    await navigator.clipboard.writeText(link);
    customAlert('Version link copied', 'success');
  } catch {
    prompt('Copy version link', link);
  }
}
function Comparison({
  term,
  parent,
  pair,
}: {
  term: Term;
  parent?: Term;
  pair: { from: string; to: string };
}) {
  const [from, setFrom] = useState(pair.from);
  const [to, setTo] = useState(pair.to);
  const options = [...term.versions, ...(parent?.versions ?? [])];
  const left = options.find(v => v.id === from),
    right = options.find(v => v.id === to);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 items-center text-sm">
        {['From', 'To'].map(label => (
          <label key={label}>
            {label}{' '}
            <SphereSelect
              className={field}
              value={label === 'From' ? from : to}
              onValueChange={choice => (label === 'From' ? setFrom : setTo)(choice)}
            >
              {options.map(item => (
                <option
                  key={item.id}
                  value={item.id}
                  disabled={item.id === (label === 'From' ? to : from)}
                >
                  {parent?.versions.includes(item) ? parent.name + ' · ' : ''}
                  {item.version}
                </option>
              ))}
            </SphereSelect>
          </label>
        ))}
      </div>
      {left && right && <Changes before={left.content} after={right.content} />}
    </div>
  );
}
export function TermVersions({
  term: t,
  parent,
  current,
  select,
  open,
  edit,
  act,
}: {
  term: Term;
  parent?: Term;
  current: Version;
  select: (id: string) => void;
  open: (id: string) => void;
  edit: (id: string) => void;
  act: Act;
}) {
  return (
    <div className="space-y-4">
      <TermGraph term={t} parent={parent} current={current.id} select={select} />
      <ArtifactVersions
        key={t.versions.map(v => v.id).join()}
        versions={t.versions}
        currentVersion={current}
        format="Markdown"
        comparisonBase={parent?.versions.find(v => v.id === t.origin?.versionId)?.id}
        renderDiff={pair => (
          <Comparison key={pair.from + pair.to} term={t} parent={parent} pair={pair} />
        )}
        renderLabel={v =>
          v.mergedFrom ? <span className="text-xs text-tp-steel">PR #{v.mergedFrom}</span> : null
        }
        canDelete={t.rights.remove && t.versions.length > 1}
        onDelete={v =>
          confirm('Delete version ' + v.version + '?') && act('deleteVersion', { versionId: v.id })
        }
        onDownload={v => download(t, v)}
        onCopyLink={v => copyVersion(t, v)}
        onSelect={v => open(v.id)}
        onOpenInEditor={t.rights.publish ? v => edit(v.id) : undefined}
        canChangeVisibility={t.rights.edit}
        unlisted={t.unlisted}
        onToggleVisibility={v => act('visibility', { versionId: v.id, private: !v.private })}
      />
    </div>
  );
}
