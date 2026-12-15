import { useEffect, useRef, useState } from 'react';
import { button, field, primary } from './forms';
import customAlert from '../core/utils/custom-alert';

interface Item {
  id: string;
  name: string;
  description?: string;
}
interface Props<T extends Item> {
  noun: string;
  placeholder: string;
  data?: T[];
  error?: string;
  matchesQuery: (item: T, query: string) => boolean;
  onAdd: (item: T) => Promise<unknown>;
  onAdded: () => void;
  onClose: () => void;
  reload: () => void;
}
export default function AddExistingArtifacts<T extends Item>({
  noun,
  placeholder,
  data,
  error,
  matchesQuery,
  onAdd,
  onAdded,
  onClose,
  reload,
}: Props<T>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, search] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const available = data ?? [];
  const plural = noun + 's';
  const matches = available.filter(item => matchesQuery(item, query));
  const chosen = available.filter(item => selected.includes(item.id));

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  async function save() {
    if (busy || !chosen.length) return;
    setBusy(true);
    setFailure('');
    const added: string[] = [];
    for (const item of chosen) {
      try {
        await onAdd(item);
        added.push(item.id);
      } catch (e) {
        // Each move is saved independently. Never retry a successful move.
        if (added.length) onAdded();
        setSelected(ids => ids.filter(id => !added.includes(id)));
        setFailure(
          (added.length ? added.length + ' added. ' : '') +
            'Could not add “' +
            item.name +
            '”. ' +
            ((e as Error)?.message || 'Please try again.')
        );
        reload();
        setBusy(false);
        return;
      }
    }
    onAdded();
    onClose();
    customAlert(
      added.length === 1
        ? noun[0].toUpperCase() + noun.slice(1) + ' added to collection'
        : added.length + ' ' + plural + ' added to collection',
      'success'
    );
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="add-existing-title"
      onCancel={e => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      style={{ width: 'min(32rem, 100vw - 2rem)' }}
      className="m-auto rounded-xl border border-tp-hairline bg-tp-canvas p-6 text-tp-ink shadow-elevation-4 backdrop:bg-tp-ink/60"
    >
      <h2 id="add-existing-title" className="font-display text-lg font-semibold">
        Add existing {plural}
      </h2>
      <p className="mt-1 mb-4 text-sm text-tp-steel">
        Choose one or more {plural} from this organization. Only {plural} you can move that aren’t
        in a collection are shown.
      </p>
      <fieldset disabled={busy} className="min-w-0">
        <input
          className={field + ' w-full'}
          placeholder={placeholder}
          aria-label={'Search existing ' + plural}
          value={query}
          onChange={e => search(e.target.value)}
        />
        <div className="my-3 max-h-[40vh] overflow-y-auto">
          {error ? (
            <p role="alert">{error}</p>
          ) : !data ? (
            <p className="py-6 text-center text-sm text-tp-steel">Loading…</p>
          ) : !matches.length ? (
            <p className="py-6 text-center text-sm text-tp-steel">
              {available.length
                ? 'No matching ' + plural + '.'
                : 'No ' + plural + ' available to add.'}
            </p>
          ) : (
            matches.map(item => (
              <label
                key={item.id}
                className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 hover:bg-tp-surface has-checked:bg-tp-primary/5"
              >
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-tp-primary"
                  checked={selected.includes(item.id)}
                  onChange={e =>
                    setSelected(
                      e.target.checked
                        ? [...selected, item.id]
                        : selected.filter(id => id !== item.id)
                    )
                  }
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{item.name}</span>
                  {item.description && (
                    <span className="line-clamp-2 break-words text-xs text-tp-steel">
                      {item.description}
                    </span>
                  )}
                </span>
              </label>
            ))
          )}
        </div>
        {failure && (
          <p role="alert" className="mb-3 text-sm text-red-600">
            {failure}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-t border-tp-hairline pt-4">
          <button type="button" className={button} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={primary} disabled={!chosen.length} onClick={save}>
            {busy
              ? 'Adding…'
              : 'Add to collection' + (chosen.length ? ' (' + chosen.length + ')' : '')}
          </button>
        </div>
      </fieldset>
    </dialog>
  );
}
