import { useEffect, useState } from 'react';
import VisibilityOptions from '../pricing/components/visibility-options';
import Iconify from '../core/components/iconify';
import type { EntityPermissions } from '../organization/types/permissions';
import { PRICING_VISIBILITY_CHOICES } from '../core/utils/pricing-visibility';
import { permanentLinkUrl } from '../core/utils/permanent-link';

export interface ArtifactSettingsProps {
  noun: string;
  linkKind: 'ct' | 'p';
  nameLimit?: number;
  additionalFields?: React.ReactNode;
  canReadAll?: boolean;
  visibilityDescriptions: Partial<Record<string, string>>;
  entityPermissions: Pick<EntityPermissions, 'PUT' | 'DELETE'> | null;
  visibility: string;
  /** Left out of listings for who may not read its private versions. */
  unlisted?: boolean;
  /** For the permanent link an unlisted pricing is shared with. */
  artifactId?: string;
  artifactName: string;
  currentVersion: { version: string } | null;
  versions: { private: boolean }[];
  onVisibilityChange: (value: string) => void;
  onShowVersionsVisibility: () => void;
  onRename: (newName: string) => void;
  onDeleteCurrentVersion: () => void;
  onDeleteArtifact: () => void;
}

export default function ArtifactSettings({
  noun,
  linkKind,
  nameLimit,
  additionalFields,
  canReadAll = true,
  visibilityDescriptions,
  entityPermissions,
  visibility,
  unlisted = false,
  artifactId,
  artifactName,
  currentVersion,
  versions,
  onVisibilityChange,
  onShowVersionsVisibility,
  onRename,
  onDeleteCurrentVersion,
  onDeleteArtifact,
}: ArtifactSettingsProps) {
  const [nameValue, setNameValue] = useState(artifactName);
  const [copied, setCopied] = useState(false);
  const privateCount = versions.filter(v => v.private).length;
  // An unlisted pricing is reached through a link, not search: its permanent
  // link, while some version is visible to anyone who has it.
  const shareLink =
    unlisted && artifactId && privateCount < versions.length
      ? permanentLinkUrl(linkKind, artifactId)
      : null;

  async function copyShareLink() {
    if (!shareLink) return;
    try {
      await navigator.clipboard.writeText(shareLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt('Copy the permanent link', shareLink);
    }
  }

  useEffect(() => {
    setNameValue(artifactName);
  }, [artifactName]);

  function handleRename() {
    const newName = nameValue.trim();
    if (!newName || newName === artifactName) return;
    onRename(newName);
  }

  return (
    <div className="rounded-xl border border-tp-hairline bg-tp-canvas p-5">
      {entityPermissions?.PUT && (
        <div>
          <h3 className="mb-4 text-sm font-medium text-tp-ink">General</h3>

          <div className="mb-6">
            <label className="mb-1.5 block text-[11px] font-medium text-tp-steel">Name</label>
            <div className="flex items-center gap-3">
              <input
                aria-label="Name"
                maxLength={nameLimit}
                value={nameValue}
                onChange={e => setNameValue(e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-tp-input-border bg-tp-input-bg px-3 py-2 text-sm text-tp-ink outline-none transition-colors focus:border-tp-primary"
              />
              <button
                type="button"
                onClick={handleRename}
                disabled={!nameValue.trim() || nameValue === artifactName}
                className="cursor-pointer rounded-lg border border-tp-hairline-strong bg-tp-canvas px-4 py-2 text-xs font-medium text-tp-ink transition-colors hover:bg-tp-surface disabled:cursor-default disabled:opacity-40"
              >
                Rename
              </button>
            </div>
          </div>

          {additionalFields}
          {!canReadAll ? (
            <p className="text-xs text-tp-steel">
              Use the eye icon in Versions to change visibility for a version you can access.
            </p>
          ) : (
            <>
              <h3 className="mb-1 text-sm font-medium text-tp-ink">Visibility</h3>
              <p className="mb-2 text-xs text-tp-steel">
                {versions.length > 1
                  ? `This applies to all ${versions.length} versions of the ${noun}. To change a single version, use the eye icon in the Versions tab.`
                  : `This applies to the ${noun}.`}
              </p>
              {versions.length > 1 && (
                <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-tp-slate">
                  <span>
                    {versions.length - privateCount} {unlisted ? 'visible with the link' : 'public'}{' '}
                    · {privateCount} private
                    {visibility === 'Mixed' && ` (mixed · ${unlisted ? 'unlisted' : 'listed'})`}
                  </span>
                  <button
                    type="button"
                    onClick={onShowVersionsVisibility}
                    className="cursor-pointer font-medium text-tp-primary hover:underline"
                  >
                    View all versions
                  </button>
                </div>
              )}
              <div className="pl-4">
                <VisibilityOptions
                  value={visibility}
                  onChange={onVisibilityChange}
                  options={PRICING_VISIBILITY_CHOICES}
                  descriptions={visibilityDescriptions}
                />
              </div>
              {shareLink && (
                <div className="mt-4 rounded-lg bg-tp-surface p-3">
                  <p className="text-xs font-medium text-tp-ink">Link to share</p>
                  <p className="mt-0.5 text-[11px] text-tp-steel">
                    As it does not show in search, people reach it through this permanent link. It
                    opens the latest version they may see
                    {linkKind === 'p' ? ', also without signing in,' : ''} and keeps working if the{' '}
                    {noun} is renamed or moved.
                  </p>
                  <div className="mt-2 flex items-center gap-1.5 rounded-md border border-tp-input-border bg-tp-input-bg p-1">
                    <input
                      aria-label="Permanent link to share"
                      readOnly
                      value={shareLink}
                      onFocus={event => event.currentTarget.select()}
                      className="min-w-0 flex-1 bg-transparent px-1.5 py-1 text-xs text-tp-steel outline-none"
                    />
                    <button
                      type="button"
                      onClick={copyShareLink}
                      className="cursor-pointer shrink-0 rounded-md bg-tp-primary px-3 py-1.5 text-xs font-medium text-tp-on-primary transition-colors hover:bg-tp-primary-deep"
                    >
                      {copied ? 'Copied' : 'Copy link'}
                    </button>
                  </div>
                  <span className="sr-only" role="status">
                    {copied ? 'Permanent link copied' : ''}
                  </span>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {entityPermissions?.PUT && entityPermissions?.DELETE && (
        <hr className="my-6 border-tp-hairline" />
      )}

      {entityPermissions?.DELETE && (
        <div>
          <h3 className="mb-2 text-sm font-medium text-red-500">Danger Zone</h3>

          {currentVersion && (
            <div className="rounded-lg border border-red-500 p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-tp-ink">
                    Delete current version ({currentVersion.version})
                  </p>
                  <p className="mt-1 text-xs text-tp-steel">
                    Once you delete this version, there is no going back. Other versions will remain
                    intact.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onDeleteCurrentVersion}
                  className="cursor-pointer shrink-0 rounded-md border border-red-500 px-4 py-2 text-sm font-bold text-red-500 hover:bg-red-500 hover:text-white"
                >
                  Delete version
                </button>
              </div>
            </div>
          )}

          <div className="mt-4 rounded-lg border border-red-500 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-tp-ink">Delete this {noun}</p>
                <p className="mt-1 text-xs text-tp-steel">
                  Once you delete a {noun}, there is no going back. Please be certain.
                </p>
              </div>
              <button
                type="button"
                onClick={onDeleteArtifact}
                className="cursor-pointer shrink-0 rounded-md border border-red-500 px-4 py-2 text-sm font-bold text-red-500 hover:bg-red-500 hover:text-white"
              >
                Delete {noun}
              </button>
            </div>
          </div>
        </div>
      )}

      {!entityPermissions?.PUT && !entityPermissions?.DELETE && (
        <div className="flex flex-col items-center gap-2 py-10 text-tp-steel">
          <Iconify icon="mdi:lock-outline" width={36} />
          <p className="text-sm">You don't have any edit or delete permissions for this {noun}.</p>
        </div>
      )}
    </div>
  );
}
