import SphereSelect from '../core/components/SphereSelect';
import { ArtifactHeader } from './ArtifactHeader';
import { TermVersions, download, downloadAll, copyVersion } from './TermVersions';
import PricingCardTabs from '../pricing/components/pricing-card-tabs';
import NewVersionMenu from '../pricing/components/new-version-menu';
import { ArtifactDownloadMenu } from '../pricing/components/get-pricing-menu';
import MarkdownUpload from '../core/components/markdown-upload';
import { Helmet } from 'react-helmet-async';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import MarkdownView from '../core/components/markdown-view';

import BetaGate from '../beta/components/beta-gate';
import BetaBadge from '../beta/components/beta-badge';
import { ArtifactForkModal } from '../pricing/components/fork-pricing-modal';
import { useData, useRequest, type Term, type Version } from './api';
import { Editor, button, field, primary, Badge, badgeColor } from './forms';
import Settings from './Settings';
import { Requests } from './Review';

function Anonymous({ token }: { token: string }) {
  const { data, error } = useData<{ versions: Version[] }>('/anonymous-terms/' + token);
  const [index, select] = useState(0);
  if (!data) return <p>{error || 'Loading…'}</p>;
  return (
    <>
      <SphereSelect
        className={field}
        value={index}
        aria-label="Version"
        onValueChange={choice => select(+choice)}
      >
        {data.versions.map((v, i) => (
          <option key={i} value={i}>
            {v.version}
          </option>
        ))}
      </SphereSelect>
      <MarkdownView className="mt-6" content={data.versions[index].content} semanticTables />
    </>
  );
}

function TermDetail({ id }: { id: string }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [counter, reload] = useState(0);
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const [mode, setMode] = useState('');
  const [upload, setUpload] = useState<string>();
  const request = useRequest();
  const path = '/consumption-terms/' + id;
  const { data: t, error: loadError } = useData<Term>(path, counter);
  const { data: parent } = useData<Term>(
    t?.origin ? '/consumption-terms/' + t.origin.id : '',
    counter
  );
  if (!t) return <p>{loadError || 'Loading…'}</p>;
  const v = t.versions.find(item => item.id === params.get('version')) ?? t.versions[0];
  const base = t.versions.find(item => !item.private);
  const parentBase = parent?.versions.find(item => !item.private);
  const settings = t.rights.edit || t.rights.remove;
  const selected = params.get('tab');
  const tab =
    selected === 'versions' || selected === 'pull-requests' || (settings && selected === 'settings')
      ? selected
      : 'overview';
  const show = (label: string, version = v.id) => {
    setMode('');
    fail('');
    setParams({ tab: label, version });
  };
  const publish = (content?: string) => {
    setUpload(content);
    setMode('publish');
  };
  const run = async (action: string, input: Record<string, unknown> = {}) => {
    wait(true);
    fail('');
    try {
      const upstream = action === 'upstream';
      const result = await request(upstream ? '/consumption-terms/' + parent?.id : path, {
        ...input,
        action: upstream ? 'propose' : action,
        revision: upstream ? parent?.revision : t.revision,
      });
      if (upstream) navigate('/ct/' + parent?.id + '?tab=pull-requests');
      else if (action === 'delete')
        navigate('/orgs/' + t.organizationId + '?tab=consumption-terms');
      else {
        if (action === 'publish') show('overview', result.versionId);
        if (action === 'merge' || action === 'deleteVersion') setParams({});
        if (action === 'propose') show('pull-requests');
        if (action !== 'share' && action !== 'revoke') setMode('');
        reload(c => c + 1);
      }
    } finally {
      wait(false);
    }
  };
  const act = (action: string, input?: Record<string, unknown>) => {
    void run(action, input).catch(e => fail(e.message));
  };
  return (
    <fieldset disabled={busy} className="min-w-0 text-tp-ink">
      <Helmet>
        <title>SPHERE - {t.name}</title>
      </Helmet>
      <div className="mb-6">
        <ArtifactHeader
          name={t.name}
          orgDisplayName={t.organizationName}
          orgPath={'/orgs/' + t.organizationId + '?tab=consumption-terms'}
          collectionName={t.collection?.name}
          collectionPath={
            t.collection
              ? '/collections/' +
                t.organizationId +
                '/' +
                t.collection.slug +
                '?tab=consumption-terms'
              : undefined
          }
          versions={t.versions}
          currentVersion={v}
          versionLabel="Consumption term version"
          onVersion={id => show(tab, id)}
          isFollowing={t.following}
          isTogglingFollow={busy}
          handleToggleFollow={() => act(t.following ? 'unfollow' : 'follow')}
          onFork={() => setMode('fork')}
          badge={<BetaBadge />}
          origin={
            <>
              {t.origin && (
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <Link
                    className="text-tp-primary underline"
                    to={'/ct/' + t.origin.id + '?version=' + t.origin.versionId}
                  >
                    Forked from {t.origin.name}
                  </Link>
                  {parentBase && t.rights.publish && !v.private && (
                    <button className={button} onClick={() => setMode('upstream')}>
                      Propose {v.version} to parent
                    </button>
                  )}
                </div>
              )}
            </>
          }
        >
          {t.rights.publish && (
            <NewVersionMenu onCodeEditor={() => publish()} onUploadFile={() => setMode('upload')} />
          )}
          <ArtifactDownloadMenu
            id={id}
            kind="ct"
            noun="consumption term"
            format="Markdown"
            onCopyVersionLink={() => copyVersion(t, v)}
            onDownloadCurrent={() => download(t, v)}
            onDownloadAll={() => downloadAll(t)}
            onAnonymousLink={t.rights.edit ? () => setMode('share') : undefined}
          />
        </ArtifactHeader>
        {(t.description || t.badges.length > 0 || v.private || t.unlisted) && (
          <div className="mt-4 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {(v.private || t.unlisted) && (
                <span className="rounded-md bg-tp-surface px-2 py-1 text-xs text-tp-steel">
                  {v.private ? 'Private' : 'Unlisted'}
                </span>
              )}
              {t.badges.map((name, i) => (
                <Badge key={name} name={name} color={t.badgeColors?.[i] ?? badgeColor(name, i)} />
              ))}
            </div>
            {t.description && (
              <p className="max-w-3xl break-words text-sm leading-relaxed text-tp-steel">
                {t.description}
              </p>
            )}
          </div>
        )}
      </div>
      <PricingCardTabs
        tab={tab}
        setTab={label => show(label)}
        showPricingTools={false}
        showPullRequests
        showSettingsTab={settings}
        openPullRequests={t.proposals.filter(p => p.state === 'open').length}
      />
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {mode === 'upload' ? (
        <div className="space-y-4">
          <MarkdownUpload onFile={file => publish(file.content)} />
          <button className={button} onClick={() => setMode('')}>
            Cancel
          </button>
        </div>
      ) : mode === 'share' ? (
        <div className="space-y-3 rounded-xl border border-tp-hairline bg-tp-canvas p-5 text-sm">
          <h3 className="font-medium">Anonymous link</h3>
          <p>
            Anyone with the link can read the Markdown. Check for identifying information before
            sharing.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              disabled={v.private}
              className={primary}
              onClick={() => act('share', { versionId: v.id })}
            >
              Share {v.version}
            </button>
            <button disabled={!base} className={button} onClick={() => act('share')}>
              Share all public versions
            </button>
            <button className={button} onClick={() => setMode('')}>
              Cancel
            </button>
          </div>
          {t.links?.map(link => (
            <div key={link.token} className="flex flex-wrap items-center gap-2">
              {link.versionId
                ? t.versions.find(item => item.id === link.versionId)?.version
                : 'All public'}
              <input
                aria-label="Anonymous link"
                readOnly
                onFocus={e => e.target.select()}
                className={field + ' grow'}
                value={location.origin + import.meta.env.BASE_URL + 'at/' + link.token}
              />
              <button className={button} onClick={() => act('revoke', { token: link.token })}>
                Revoke
              </button>
            </div>
          ))}
        </div>
      ) : mode === 'fork' ? (
        <ArtifactForkModal<{ id: string }>
          name={t.name}
          noun="consumption term"
          allowRename
          onClose={() => setMode('')}
          onFork={(organizationId, name) =>
            request('/consumption-terms', {
              action: 'fork',
              sourceId: id,
              versionId: v.id,
              organizationId,
              name,
            })
          }
          onSuccess={result => navigate('/ct/' + result.id)}
        />
      ) : mode ? (
        <Editor
          destination={mode === 'publish' ? { term: t, source: v } : undefined}
          initialPrivate={v.private}
          key={mode + v.id + (upload ?? '')}
          proposal={mode !== 'publish'}
          initial={
            mode === 'propose'
              ? base?.content
              : mode === 'publish'
                ? (upload ?? v.content)
                : v.content
          }
          cancel={() => setMode('')}
          submit={input =>
            run(mode, {
              ...input,
              baseId: mode === 'upstream' ? parentBase?.id : base?.id,
              ...(mode === 'upstream' ? { sourceId: id, versionId: v.id } : {}),
            })
          }
        />
      ) : tab === 'overview' ? (
        <MarkdownView
          className="rounded-xl border border-tp-hairline bg-tp-canvas p-5 sm:p-8"
          content={v.content}
          semanticTables
        />
      ) : tab === 'versions' ? (
        <TermVersions
          term={t}
          current={v}
          parent={parent}
          act={act}
          select={id => show('versions', id)}
          open={id => show('overview', id)}
          edit={id => {
            show('versions', id);
            publish();
          }}
        />
      ) : tab === 'pull-requests' ? (
        <Requests term={t} act={act} propose={() => setMode('propose')} />
      ) : (
        <Settings key={t.revision} term={t} v={v} act={act} />
      )}
    </fieldset>
  );
}

export default function TermPage() {
  const { id, token } = useParams();
  return (
    <main className="mx-auto max-w-7xl px-4 py-6 md:px-8">
      {token ? (
        <Anonymous key={token} token={token} />
      ) : (
        <BetaGate
          feature="consumption-terms"
          fallback={<p>Enable Beta features in Settings to open consumption terms.</p>}
        >
          <TermDetail key={id} id={id!} />
        </BetaGate>
      )}
    </main>
  );
}
