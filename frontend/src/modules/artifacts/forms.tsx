import PublishTerm from './PublishTerm';
import type { Term, Version } from './api';
import { useData, badgePath, type BadgeCatalog } from './api';
import { FiCheck } from 'react-icons/fi';
import { useState } from 'react';
import MarkdownUpload from '../core/components/markdown-upload';
import MarkdownComposer from '../core/components/markdown-composer';

export const button =
  'cursor-pointer rounded-lg border border-tp-hairline-strong bg-tp-canvas px-3 py-2 text-sm font-medium text-tp-ink hover:bg-tp-surface disabled:opacity-50';
export const field =
  'max-w-full rounded-lg border border-tp-input-border bg-tp-input-bg px-3 py-2 text-sm text-tp-ink outline-none focus:border-tp-primary';
export const primary =
  'inline-flex items-center justify-center gap-1.5 rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-orange-600 cursor-pointer disabled:opacity-50';
const palette = ['#e7e5df', '#cce2ff', '#ddd9ff', '#cef5e3'];
export function badgeColor(name: string, i: number) {
  return palette[/^business$/i.test(name) ? 2 : i % palette.length];
}
export function Badge({
  name,
  color,
  children,
}: {
  name: string;
  color: string;
  children?: React.ReactNode;
}) {
  const rgb = [1, 3, 5]
    .map(start => parseInt(color.slice(start, start + 2), 16) / 255)
    .map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const light = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
  return (
    <span
      className="inline-flex max-w-full items-center gap-1.5 break-all rounded-md px-2.5 py-1 text-xs font-medium"
      style={{ backgroundColor: color, color: light > 0.179 ? '#000' : '#fff' }}
    >
      {children}
      {name}
    </span>
  );
}
export type Fields = {
  name: string;
  description: string;
  badgeIds: string[];
  unlisted: boolean;
};
export function BadgePicker({
  org,
  ids,
  change,
}: {
  org: string;
  ids: string[];
  change: (ids: string[]) => void;
}) {
  const { data, error } = useData<BadgeCatalog>(badgePath(org));
  return (
    <div className="space-y-2">
      <p className="text-[11px] font-medium text-tp-steel">Badges</p>
      {error ? (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      ) : !data ? (
        <p className="text-xs text-tp-steel">Loading badges…</p>
      ) : !data.badges.length ? (
        <p className="text-xs text-tp-steel">
          No badges yet. Owners and admins can add them in Organization settings.
        </p>
      ) : (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Organization badges">
          {data.badges.map(({ id, name, color }) => {
            const selected = ids.includes(id);
            return (
              <button
                type="button"
                key={id}
                aria-pressed={selected}
                disabled={!selected && ids.length >= 8}
                className="cursor-pointer rounded-lg border border-tp-hairline p-0.5 hover:border-tp-primary aria-pressed:border-tp-primary aria-pressed:ring-1 aria-pressed:ring-tp-primary disabled:opacity-50"
                onClick={() => change(selected ? ids.filter(key => key !== id) : [...ids, id])}
              >
                <Badge name={name} color={color}>
                  {selected && <FiCheck aria-hidden />}
                </Badge>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
export function Metadata({
  org,
  value,
  change,
  creating,
}: {
  org: string;
  creating?: boolean;
  value: Fields;
  change: (v: Fields) => void;
}) {
  return (
    <div className="grid gap-3">
      <label className="grid gap-1.5 text-[11px] font-medium text-tp-steel">
        Name
        <input
          className={field}
          maxLength={120}
          value={value.name}
          onChange={e => change({ ...value, name: e.target.value })}
        />
      </label>
      <label className="grid gap-1.5 text-[11px] font-medium text-tp-steel">
        Description
        <textarea
          className={field}
          maxLength={1000}
          value={value.description}
          onChange={e => change({ ...value, description: e.target.value })}
        />
      </label>
      <BadgePicker
        org={org}
        ids={value.badgeIds}
        change={badgeIds => change({ ...value, badgeIds })}
      />
      {creating && (
        <label>
          <input
            type="checkbox"
            checked={value.unlisted}
            onChange={e => change({ ...value, unlisted: e.target.checked })}
          />{' '}
          Unlisted · hide from public listings
        </label>
      )}
    </div>
  );
}
export function Editor({
  destination,
  initial = '',
  initialPrivate = false,
  initialLabel,
  proposal = false,
  cancel,
  submit,
}: {
  destination?: { term: Term; source: Version };
  initial?: string;
  initialPrivate?: boolean;
  initialLabel?: string;
  proposal?: boolean;
  cancel: () => void;
  submit: (input: Record<string, unknown>) => Promise<void>;
}) {
  const [draft, setDraft] = useState<string>();
  const [text, setText] = useState(initial);
  const [label, setLabel] = useState(initialLabel ?? (initial ? '' : '1.0'));
  const [hidden, hide] = useState(initialPrivate);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-3">
        {!destination && (
          <input
            className={field}
            placeholder={proposal ? 'Proposal title' : 'Version'}
            aria-label={proposal ? 'Proposal title' : 'Version'}
            value={label}
            onChange={e => setLabel(e.target.value)}
          />
        )}
        {!destination && !proposal && (
          <label>
            <input type="checkbox" checked={hidden} onChange={e => hide(e.target.checked)} />{' '}
            Private version
          </label>
        )}
        <MarkdownUpload
          variant="button"
          label="Import Markdown"
          onFile={file => {
            if (confirm('Replace the editor text with this file?')) setText(file.content);
          }}
        />
      </div>
      <MarkdownComposer
        allowUnchanged
        semanticTables
        key={text}
        initialContent={text}
        rows={16}
        onCancel={cancel}
        submitLabel={proposal ? 'Open pull request' : 'Publish version'}
        onSubmit={file =>
          destination
            ? setDraft(file.content)
            : submit({
                content: file.content,
                ...(proposal ? { title: label } : { version: label, private: hidden }),
              })
        }
      />
      {destination && draft !== undefined && (
        <PublishTerm
          {...destination}
          content={draft}
          onClose={() => setDraft(undefined)}
          onPublish={submit}
        />
      )}
    </div>
  );
}
