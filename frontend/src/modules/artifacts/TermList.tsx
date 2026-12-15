import AddExistingTerms, { matchesTerm, availableTerm } from './AddExistingTerms';
import CardMenu, { type MenuItem } from './CardMenu';
import CollectionPicker from './CollectionPicker';
import customConfirm from '../core/utils/custom-confirm';
import customAlert from '../core/utils/custom-alert';
import ManageTerm from './ManageTerm';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FiClock, FiFileText, FiBookOpen } from 'react-icons/fi';
import BetaBadge from '../beta/components/beta-badge';
import BetaGate from '../beta/components/beta-gate';
import { useTerms, useRequest, type Summary } from './api';
import { Editor, Metadata, button, field, primary, Badge, badgeColor, type Fields } from './forms';

export function TermCard({ term }: { term: Summary }) {
  return (
    <Link
      to={'/ct/' + term.id}
      className="group block h-full min-w-0 rounded-2xl border border-tp-hairline-soft bg-tp-canvas p-6 transition hover:border-tp-primary/40 hover:shadow-sm focus-visible:outline-2 focus-visible:outline-tp-primary"
    >
      <div className="mb-5 flex flex-wrap gap-2 pr-6 empty:hidden">
        {term.badges.map((badge, i) => (
          <Badge key={badge} name={badge} color={term.badgeColors?.[i] ?? badgeColor(badge, i)}>
            {!i && (/policy/i.test(badge) ? <FiBookOpen size={16} /> : <FiFileText size={16} />)}
          </Badge>
        ))}
      </div>
      <h3 className="pr-6 break-words text-lg font-bold leading-snug text-tp-ink group-hover:text-tp-primary">
        {term.name}
      </h3>
      <time
        dateTime={term.updatedAt}
        className="mt-2 flex items-center gap-1.5 text-xs text-tp-steel"
      >
        <FiClock size={14} aria-hidden />
        {new Date(term.updatedAt).toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })}
      </time>
      <p className="mt-5 line-clamp-4 break-words text-sm leading-relaxed text-tp-steel">
        {term.description}
      </p>
    </Link>
  );
}
export function TermSelector({
  org,
  value,
  change,
}: {
  org: string;
  value: string[];
  change: (ids: string[]) => void;
}) {
  const { data, error } = useTerms(org);
  return (
    <fieldset className="my-4">
      <legend className="font-semibold">
        Consumption Terms <BetaBadge />
      </legend>
      {error ||
        data?.filter(availableTerm).map(t => (
          <label key={t.id} className="block py-1">
            <input
              type="checkbox"
              checked={value.includes(t.id)}
              onChange={e =>
                change(e.target.checked ? [...value, t.id] : value.filter(id => id !== t.id))
              }
            />{' '}
            {t.name}
          </label>
        ))}
    </fieldset>
  );
}
interface ListProps {
  org?: string;
  collection?: string;
  as?: string;
  create?: boolean;
  canAddExisting?: boolean;
}

export function useTermList({ org, collection, as }: ListProps, enabled = true) {
  const [following, follow] = useState(false);
  const [revision, refresh] = useState(0);
  const { data, error } = useTerms(org, collection, as, following, revision, enabled);
  return { data, error, following, follow, reload: () => refresh(x => x + 1) };
}

export function TermList(props: ListProps) {
  const list = useTermList(props);
  return <TermListView {...props} list={list} />;
}

export function TermListView({
  org,
  collection,
  as,
  create = false,
  canAddExisting = false,
  list,
}: ListProps & { list: ReturnType<typeof useTermList> }) {
  const { data, error, following, follow, reload } = list;
  const [query, search] = useState('');
  const [choosing, choose] = useState(false);
  const [adding, add] = useState(false);
  const [meta, setMeta] = useState<Fields>({
    name: '',
    description: '',
    badgeIds: [],
    unlisted: false,
  });
  const [picking, pick] = useState<Summary | null>(null);
  const [editing, edit] = useState('');
  const request = useRequest();
  const navigate = useNavigate();
  const move = (term: Summary, collectionId: string | null) =>
    request('/consumption-terms/' + term.id, {
      action: 'move',
      collectionId,
      revision: term.revision,
    });

  function menuFor(term: Summary) {
    const items: MenuItem[] = [];
    if (!org || as || (!create && !collection)) return items;
    if (collection && term.collectionId !== collection) return items;
    if (term.canMove) {
      if (!collection)
        items.push({
          label: term.collectionId ? 'Move to collection' : 'Add to collection',
          icon: 'plus',
          onClick: () => pick(term),
        });
      if (term.collectionId)
        items.push({
          label: 'Remove from collection',
          icon: 'trash',
          variant: 'danger',
          onClick: () => {
            void customConfirm(
              `Remove "${term.name}" from this collection? The consumption term will remain in the organization.`,
              {
                danger: true,
                confirmLabel: 'Remove',
              }
            ).then(
              async () => {
                try {
                  await move(term, null);
                  reload();
                  customAlert(`"${term.name}" removed from collection`, 'success');
                } catch (e) {
                  customAlert((e as Error).message, 'error');
                }
              },
              () => {}
            );
          },
        });
    }
    if (!collection && term.canEdit)
      items.push({ label: 'Manage badges', icon: 'tag', onClick: () => edit(term.id) });
    return items;
  }
  const matches = data?.filter(t => matchesTerm(t, query));
  const destination = canAddExisting && org && !as && collection;
  return (
    <section className="my-5 space-y-5 text-tp-ink">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="mr-auto flex items-center gap-2 text-xl font-semibold">
          Consumption Terms <BetaBadge />
        </h2>
        <input
          className={field}
          placeholder="Search agreements"
          aria-label="Search agreements"
          value={query}
          onChange={e => search(e.target.value)}
        />
        {!org && (
          <button className={button} aria-pressed={following} onClick={() => follow(!following)}>
            {following ? 'Show all' : 'Following'}
          </button>
        )}
        {destination && (
          <button type="button" className={primary} onClick={() => choose(true)}>
            + Add existing terms
          </button>
        )}
        {create && org && (
          <button className={adding ? button : primary} onClick={() => add(!adding)}>
            {adding ? 'Cancel' : '+ New consumption term'}
          </button>
        )}
      </div>
      {choosing && destination && org && (
        <AddExistingTerms
          org={org}
          onAdd={term => move(term, destination)}
          onClose={() => choose(false)}
          onAdded={() => {
            search('');
            reload();
          }}
        />
      )}
      {adding && org && (
        <div className="space-y-4 rounded-xl border border-tp-hairline p-5">
          <Metadata org={org} creating value={meta} change={setMeta} />
          <Editor
            cancel={() => add(false)}
            submit={async input => {
              const result = await request('/consumption-terms', {
                ...meta,
                ...input,

                organizationId: org,
                action: 'create',
              });
              navigate('/ct/' + result.id);
            }}
          />
        </div>
      )}
      {error ? (
        <p role="alert">{error}</p>
      ) : !matches ? (
        <p>Loading…</p>
      ) : !matches.length ? (
        <p className="py-10 text-center text-tp-steel">No consumption terms found.</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {matches.map(term => {
            const items = menuFor(term);
            return (
              <div key={term.id} className="group relative min-w-0">
                {editing === term.id ? (
                  <ManageTerm
                    summary={term}
                    close={saved => {
                      edit('');
                      if (saved) reload();
                    }}
                  />
                ) : (
                  <>
                    <TermCard term={term} />
                    {items.length > 0 && (
                      <div className="absolute right-4 top-5">
                        <CardMenu name={term.name} menuItems={items} />
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
      {picking && (
        <CollectionPicker
          organizationId={picking.organizationId}
          name={picking.name}
          currentId={picking.collectionId}
          onChoose={collection => move(picking, collection.id)}
          onClose={() => pick(null)}
          onAdded={() => {
            pick(null);
            reload();
          }}
        />
      )}
    </section>
  );
}
export default function ExploreTerms() {
  return (
    <main className="mx-auto max-w-7xl p-6">
      <BetaGate
        feature="consumption-terms"
        fallback={<p>Enable Beta features in Settings to explore consumption terms.</p>}
      >
        <TermList />
      </BetaGate>
    </main>
  );
}
