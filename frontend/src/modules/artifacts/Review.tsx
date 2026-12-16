import { useState } from 'react';
import { diffComm } from 'node-diff3';
import MarkdownView from '../core/components/markdown-view';
import type { Term } from './api';
import { Editor, button, field, primary } from './forms';

import {
  RequestFilters,
  EmptyRequests,
  type PullRequestFilter,
} from '../pricing/components/pricing-pull-requests/pull-request-list';
import { formatDistanceToNow } from 'date-fns';
import { FiChevronRight, FiGitPullRequest } from 'react-icons/fi';
import { RequestChip } from '../pricing/components/pricing-pull-requests/state-chip';
import Pagination from '../pricing/components/pagination';

function status(p: Term['proposals'][number]) {
  return p.state === 'open' || p.state === 'merged' ? p.state : 'closed';
}
export function Requests({ term, act, propose }: { term: Term; act: Act; propose: () => void }) {
  const [filter, setFilter] = useState<PullRequestFilter>('open');
  const [page, setPage] = useState(1);
  const counts = { open: 0, merged: 0, closed: 0 };
  for (const p of term.proposals) counts[status(p)]++;
  const items = term.proposals.filter(p => filter === 'all' || status(p) === filter).reverse();
  const pages = Math.max(1, Math.ceil(items.length / 20));
  const current = Math.min(page, pages);
  const base = term.versions.find(v => !v.private);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <RequestFilters
          counts={counts}
          filter={filter}
          onFilterChange={f => {
            setFilter(f);
            setPage(1);
          }}
        />
        <button className={primary + ' h-8 text-xs'} disabled={!base} onClick={propose}>
          <FiGitPullRequest />
          Propose changes
        </button>
      </div>
      {!base && (
        <p className="text-xs text-tp-steel">A public version is required for pull requests.</p>
      )}
      {!term.rights.publish && (
        <p className="text-xs text-tp-steel">You see the pull requests you opened.</p>
      )}
      {!items.length ? (
        <EmptyRequests filter={filter} />
      ) : (
        <div className="divide-y divide-tp-hairline rounded-xl border border-tp-hairline bg-tp-canvas">
          {items.slice((current - 1) * 20, current * 20).map(p => (
            <Review key={p.number + '-' + term.revision} p={p} term={term} act={act} />
          ))}
        </div>
      )}
      <Pagination currentPage={current} totalPages={pages} onPageChange={setPage} />
    </div>
  );
}
type Block = { common: string[] } | { buffer1: string[]; buffer2: string[] };
export function Changes({ before, after }: { before: string; after: string }) {
  const a = before.split('\n'),
    b = after.split('\n');
  const blocks: Block[] =
    a.length * b.length > 4000000 ? [{ buffer1: a, buffer2: b }] : diffComm(a, b);
  return (
    <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-tp-hairline p-4 text-xs leading-6">
      {blocks.map((block, i) =>
        'common' in block ? (
          <span key={i} className="block text-tp-steel">
            {block.common.join('\n')}
          </span>
        ) : (
          <span key={i}>
            {block.buffer1.map((line, j) => (
              <del key={j} className="block bg-red-50 text-red-900">
                − {line}
              </del>
            ))}
            {block.buffer2.map((line, j) => (
              <ins key={j} className="block bg-green-50 text-green-900 no-underline">
                + {line}
              </ins>
            ))}
          </span>
        )
      )}
    </pre>
  );
}

export type Act = (action: string, input?: Record<string, unknown>) => void;
export function Review({ term, p, act }: { term: Term; p: Term['proposals'][number]; act: Act }) {
  const [editing, setEditing] = useState(false);
  const [text, edit] = useState(p.preview?.content ?? p.content);
  const [version, setVersion] = useState('');
  const [hidden, hide] = useState(term.versions[0].private);
  const target = term.versions.find(v => v.id === p.preview?.targetId);
  const number = p.number;
  return (
    <details className="group">
      <summary className="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-tp-surface">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-tp-steel tabular-nums">#{number}</span>
            <strong className="min-w-0 break-words font-semibold">{p.title}</strong>
          </div>
          <p className="mt-1 text-xs text-tp-steel">
            {[
              p.own ? 'You' : null,
              p.base ? 'based on ' + p.base : null,
              p.createdAt ? 'opened ' + formatDistanceToNow(new Date(p.createdAt)) + ' ago' : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        {p.state === 'merged' ? (
          <RequestChip label="Merged" icon="merged" tone="success" />
        ) : p.state !== 'open' ? (
          <RequestChip
            label={p.state === 'withdrawn' ? 'Withdrawn' : 'Rejected'}
            icon="closed"
            tone="neutral"
          />
        ) : !p.preview ? (
          <RequestChip label="Base unavailable" icon="no-public-version" tone="warning" />
        ) : p.preview.conflict ? (
          <RequestChip label="Conflicts" icon="conflicts" tone="danger" />
        ) : (
          <RequestChip label="Can merge" icon="can-merge" tone="success" />
        )}
        <FiChevronRight className="hidden h-4 w-4 shrink-0 text-tp-muted group-open:rotate-90 sm:block" />
      </summary>
      <div className="p-4 space-y-4">
        {p.editable && (
          <button className={button} onClick={() => setEditing(true)}>
            Edit proposal
          </button>
        )}
        {editing && (
          <Editor
            proposal
            initialLabel={p.title}
            initial={p.content}
            cancel={() => setEditing(false)}
            submit={async input => act('editProposal', { ...input, number })}
          />
        )}
        {p.reason && <p>{p.reason}</p>}
        {target ? (
          <Changes before={target.content} after={p.content} />
        ) : (
          <MarkdownView content={p.content} semanticTables />
        )}
        {p.state === 'open' && (
          <>
            {p.preview?.conflict && (
              <label className="grid gap-2">
                Resolve conflicting lines and remove the markers
                <textarea
                  className={field + ' font-mono'}
                  rows={14}
                  value={text}
                  onChange={e => edit(e.target.value)}
                />
              </label>
            )}
            {target && (
              <details>
                <summary className="cursor-pointer">Preview result</summary>
                <MarkdownView content={text} semanticTables />
              </details>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {term.rights.publish && (
                <>
                  {target && (
                    <>
                      <input
                        aria-label="Merged version"
                        className={field}
                        placeholder="New version"
                        value={version}
                        onChange={e => setVersion(e.target.value)}
                      />
                      <label>
                        <input
                          type="checkbox"
                          checked={hidden}
                          onChange={e => hide(e.target.checked)}
                        />{' '}
                        Private
                      </label>
                      <button
                        className={button}
                        disabled={!version.trim()}
                        onClick={() =>
                          act('merge', { number, content: text, version, private: hidden })
                        }
                      >
                        Merge pull request
                      </button>
                    </>
                  )}
                  <button
                    className={button}
                    onClick={() => {
                      const reason = prompt('Reason for closing (optional)');
                      if (reason !== null) act('reject', { number, reason });
                    }}
                  >
                    Reject
                  </button>
                </>
              )}
              {p.own && (
                <>
                  {target && !target.private && (
                    <button
                      className={button}
                      onClick={() => act('update', { number, content: text })}
                    >
                      Update with latest
                    </button>
                  )}
                  <button className={button} onClick={() => act('withdraw', { number })}>
                    Withdraw
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </details>
  );
}
