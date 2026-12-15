import { useState } from 'react';
import {
  pricingVisibility,
  visibilityChangeBody,
  type PricingVisibilityChoice,
} from '../core/utils/pricing-visibility';
import customConfirm from '../core/utils/custom-confirm';
import ArtifactSettings from './ArtifactSettings';
import VersionsVisibilityModal from '../pricing/components/versions-visibility-modal';
import type { Term, Version } from './api';
import type { Act } from './Review';

export default function Settings({ term: t, v, act }: { term: Term; v: Version; act: Act }) {
  const [description, change] = useState(t.description);
  const [visible, show] = useState(false);
  const confirmChange = (
    message: string,
    confirmLabel: string,
    apply: () => void,
    danger = false
  ) => {
    void customConfirm(message, { confirmLabel, danger }).then(apply, () => {});
  };
  return (
    <>
      <ArtifactSettings
        entityPermissions={{ PUT: t.rights.edit, DELETE: t.rights.remove }}
        artifactId={t.id}
        artifactName={t.name}
        versions={t.versions}
        currentVersion={t.versions.length > 1 ? v : null}
        unlisted={t.unlisted}
        visibility={pricingVisibility(t.versions, t.unlisted)}
        noun="consumption term"
        linkKind="ct"
        nameLimit={120}
        visibilityDescriptions={{
          Public: 'Listed in search and on the organization page for beta users.',
          Unlisted: 'Beta users with the link can read it. It stays out of public listings.',
          Private: 'Only owners, admins and members with read permission can view it.',
        }}
        canReadAll={t.rights.read}
        additionalFields={
          <div className="mb-6">
            <label
              htmlFor="term-description"
              className="mb-1.5 block text-[11px] font-medium text-tp-steel"
            >
              Description
            </label>
            <div className="flex flex-col items-start gap-3 sm:flex-row">
              <textarea
                id="term-description"
                rows={3}
                maxLength={1000}
                value={description}
                onChange={e => change(e.target.value)}
                className="min-w-0 w-full rounded-lg border border-tp-input-border bg-tp-input-bg px-3 py-2 text-sm text-tp-ink outline-none focus:border-tp-primary"
              />
              <button
                disabled={description.trim() === t.description}
                onClick={() => act('settings', { description: description.trim() })}
                className="cursor-pointer shrink-0 rounded-lg border border-tp-hairline-strong bg-tp-canvas px-4 py-2 text-xs font-medium text-tp-ink hover:bg-tp-surface disabled:cursor-default disabled:opacity-40"
              >
                Save description
              </button>
            </div>
          </div>
        }
        onRename={name => act('settings', { name })}
        onShowVersionsVisibility={() => show(true)}
        onVisibilityChange={choice =>
          confirmChange(
            'Set all versions of ' + t.name + ' to ' + choice + '?',
            'Change visibility',
            () =>
              act('visibility', {
                allVersions: true,
                ...visibilityChangeBody(choice as PricingVisibilityChoice),
              })
          )
        }
        onDeleteCurrentVersion={() =>
          confirmChange(
            'Permanently delete version ' + v.version + ' of ' + t.name + '?',
            'Delete version',
            () => act('deleteVersion', { versionId: v.id }),
            true
          )
        }
        onDeleteArtifact={() =>
          confirmChange(
            'Permanently delete ' + t.name + ' and all its versions? This cannot be undone.',
            'Delete consumption term',
            () => act('delete'),
            true
          )
        }
      />
      {visible && (
        <VersionsVisibilityModal
          versions={t.versions}
          currentVersionId={v.id}
          unlisted={t.unlisted}
          onClose={() => show(false)}
        />
      )}
    </>
  );
}
