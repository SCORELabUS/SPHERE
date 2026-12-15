import { useState } from 'react';
import { FiPlus, FiTrash2 } from 'react-icons/fi';
import BetaBadge from '../beta/components/beta-badge';
import { badgePath, useData, useRequest, type BadgeCatalog, type OrganizationBadge } from './api';
import { Badge, badgeColor, button, field, primary } from './forms';

type Draft = Omit<OrganizationBadge, 'id'> & { id?: string };
export default function OrganizationBadges({ org }: { org: string }) {
  const path = badgePath(org);
  const { data, error } = useData<BadgeCatalog>(path);
  return (
    <section className="max-w-2xl space-y-4 rounded-xl border border-tp-hairline bg-tp-surface p-6">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        Consumption term badges <BetaBadge />
      </h2>
      <p className="text-sm text-tp-steel">
        Choose the badges available to this organization. Changes apply to every consumption term
        that uses them.
      </p>
      {data ? (
        <BadgeEditor path={path} initial={data} />
      ) : (
        <p role="status">{error || 'Loading badges…'}</p>
      )}
    </section>
  );
}

function BadgeEditor({ path, initial }: { path: string; initial: BadgeCatalog }) {
  const request = useRequest();
  const [saved, setSaved] = useState(initial);
  const [rows, setRows] = useState<Draft[]>(initial.badges);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const update = (next: Draft[]) => {
    setMessage('');
    setRows(next);
  };
  const keys = rows.map(b => b.name.trim().normalize('NFC').toLowerCase());
  const duplicates = keys.some((key, i) => key && keys.indexOf(key) !== i);
  const removed = saved.badges.filter(b => !rows.some(row => row.id === b.id));
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (
      removed.length &&
      !confirm(
        'Remove ' +
          removed.map(b => b.name).join(', ') +
          ' from all consumption terms in this organization?'
      )
    )
      return;
    setBusy(true);
    try {
      const result: BadgeCatalog = await request(path, { revision: saved.revision, badges: rows });
      setSaved(result);
      setRows(result.badges);
      setMessage('Badges saved.');
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save}>
      <fieldset disabled={busy} className="space-y-4 min-w-0">
        {rows.map((row, i) => {
          const patch = (change: Partial<Draft>) =>
            update(rows.map((b, j) => (i === j ? { ...b, ...change } : b)));
          return (
            <div key={row.id ?? i} className="flex flex-wrap items-center gap-2">
              <input
                type="color"
                aria-label={'Badge color ' + (i + 1)}
                value={row.color}
                className="size-9 cursor-pointer rounded-lg border border-tp-hairline bg-tp-canvas p-1"
                onChange={e => patch({ color: e.target.value })}
              />
              <input
                aria-label={'Badge name ' + (i + 1)}
                value={row.name}
                required
                maxLength={40}
                placeholder="Individual"
                className={field + ' min-w-0 flex-1'}
                onChange={e => patch({ name: e.target.value })}
              />
              <button
                type="button"
                aria-label={'Remove ' + (row.name || 'badge')}
                onClick={() => update(rows.filter((_, j) => j !== i))}
                className="cursor-pointer rounded-lg p-2 text-tp-steel hover:bg-red-50 hover:text-red-600"
              >
                <FiTrash2 />
              </button>
              {row.name && (
                <div className="w-full sm:w-36">
                  <Badge name={row.name} color={row.color} />
                </div>
              )}
            </div>
          );
        })}
        {duplicates && (
          <p role="alert" className="text-sm text-red-600">
            Badge names must be unique.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            className={button + ' inline-flex items-center gap-2'}
            type="button"
            onClick={() => update([...rows, { name: '', color: badgeColor('', rows.length) }])}
          >
            <FiPlus />
            Add badge
          </button>
          <button
            type="submit"
            className={primary + ' ml-auto'}
            disabled={rows === saved.badges || keys.includes('') || duplicates}
          >
            {busy ? 'Saving…' : 'Save badges'}
          </button>
        </div>
        {message && (
          <p role="status" className="text-sm text-tp-steel">
            {message}
          </p>
        )}
      </fieldset>
    </form>
  );
}
