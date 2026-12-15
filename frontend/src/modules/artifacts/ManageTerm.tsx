import { useState } from 'react';
import { FiX } from 'react-icons/fi';
import { useRequest, useData, type Term, type Summary } from './api';
import { BadgePicker, button } from './forms';

type Close = (saved: boolean) => void;
export default function ManageTerm({ summary, close }: { summary: Summary; close: Close }) {
  const { data, error } = useData<Term>('/consumption-terms/' + summary.id);
  return (
    <section className="h-full rounded-2xl border border-tp-hairline bg-tp-canvas p-5 text-sm shadow-sm">
      <div className="mb-4 flex items-start justify-between gap-2">
        <h3 className="break-words min-w-0 text-lg font-bold">{summary.name}</h3>
        <button
          type="button"
          aria-label="Close"
          className="cursor-pointer rounded-md p-1 hover:bg-tp-surface"
          onClick={() => close(false)}
        >
          <FiX size={18} />
        </button>
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : data ? (
        <Assignments term={data} close={close} />
      ) : (
        'Loading…'
      )}
    </section>
  );
}
function Assignments({ term, close }: { term: Term; close: Close }) {
  const [ids, setIds] = useState(term.badgeIds);
  const [busy, wait] = useState(false);
  const [failure, fail] = useState('');
  const request = useRequest();
  async function save(input: object) {
    wait(true);
    try {
      await request('/consumption-terms/' + term.id, { revision: term.revision, ...input });
      close(true);
    } catch (e) {
      fail((e as Error).message);
      wait(false);
    }
  }
  if (!term.rights.edit)
    return (
      <p className="text-tp-steel">You do not have permission to manage this consumption term.</p>
    );
  const changed = ids.join() !== term.badgeIds.join();
  return (
    <fieldset disabled={busy} className="space-y-4 min-w-0">
      {term.rights.edit && (
        <div className="space-y-2">
          <BadgePicker org={term.organizationId} ids={ids} change={setIds} />
          {changed && (
            <button className={button} onClick={() => save({ action: 'settings', badgeIds: ids })}>
              Save badges
            </button>
          )}
        </div>
      )}
      {failure && (
        <p role="alert" className="text-red-600">
          {failure}
        </p>
      )}
    </fieldset>
  );
}
