import { motion } from 'framer-motion';
import { FiGlobe, FiLink, FiLock, FiCheck, FiUploadCloud, FiX } from 'react-icons/fi';
import { toDatetimeLocalValue } from '../pricing-editor/utils/publish-metadata';

export type Visibility = 'Public' | 'Unlisted' | 'Private';
interface VisibilityChoice {
  value: Visibility;
  label: string;
  description: string;
  icon: typeof FiGlobe;
}
const PUBLIC_CHOICE: VisibilityChoice = {
  value: 'Public',
  label: 'Public',
  description: 'Visible in Explore',
  icon: FiGlobe,
};
const UNLISTED_CHOICE: VisibilityChoice = {
  value: 'Unlisted',
  label: 'Unlisted',
  description: 'Anyone with the link',
  icon: FiLink,
};
const PRIVATE_CHOICE: VisibilityChoice = {
  value: 'Private',
  label: 'Private',
  description: 'Organization only',
  icon: FiLock,
};
/** A new pricing picks any of the three; a new version only whether it is private (the listing is its pricing's). */
const NEW_PRICING_CHOICES = [PUBLIC_CHOICE, UNLISTED_CHOICE, PRIVATE_CHOICE];
export const versionChoices = (unlisted?: boolean): VisibilityChoice[] => [
  unlisted ? { ...UNLISTED_CHOICE, value: 'Public' } : PUBLIC_CHOICE,
  PRIVATE_CHOICE,
];

export function PublishDialog({
  name,
  version,
  onClose,
  children,
}: {
  name?: string;
  version?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-3 pt-[8dvh] backdrop-blur-sm sm:p-4 sm:pt-[10dvh]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="publish-artifact-title"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        transition={{ duration: 0.2, ease: 'easeOut' }}
        className="flex max-h-[calc(92dvh-0.75rem)] w-full max-w-[42rem] flex-col overflow-hidden rounded-2xl border border-tp-hairline bg-tp-canvas shadow-elevation-4 sm:max-h-[calc(90dvh-1rem)]"
        onClick={event => event.stopPropagation()}
      >
        <header className="relative shrink-0 overflow-hidden border-b border-tp-hairline bg-tp-surface px-5 py-3.5 sm:px-6">
          <div className="absolute -right-8 -top-12 h-32 w-32 rounded-full bg-tp-primary/10 blur-2xl" />
          <div className="relative flex items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-tp-primary text-tp-on-primary shadow-sm">
                <FiUploadCloud className="h-[18px] w-[18px]" />
              </span>
              <div className="min-w-0">
                <h2
                  id="publish-artifact-title"
                  className="font-display text-lg font-semibold leading-tight text-tp-ink"
                >
                  Publish to SPHERE
                </h2>
                {name ? (
                  <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-tp-steel">
                    <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
                      <FiCheck className="h-2.5 w-2.5" />
                    </span>
                    <span className="truncate">
                      <span className="font-medium text-tp-ink">{name}</span> · {version} · ready to
                      publish
                    </span>
                  </p>
                ) : null}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close publish dialog"
              className="cursor-pointer rounded-lg p-2 text-tp-steel transition-colors hover:bg-tp-canvas hover:text-tp-ink"
            >
              <FiX className="h-5 w-5" />
            </button>
          </div>
        </header>

        {children}
      </motion.div>
    </motion.div>
  );
}
export function VersionDetails({
  versionName,
  onVersionNameChange,
  versionDetected,
  baseVersion,
  versionError,
  releaseAt,
  onReleaseAtChange,
  releaseAtEdited,
  releaseError,
}: {
  versionName: string;
  onVersionNameChange: (value: string) => void;
  versionDetected: boolean;
  baseVersion?: string;
  versionError: string;
  releaseAt: string;
  onReleaseAtChange: (value: string) => void;
  releaseAtEdited: boolean;
  releaseError: string;
}) {
  const inputClass =
    'h-10 w-full rounded-md border border-tp-hairline-strong bg-tp-canvas px-3 text-sm text-tp-ink outline-none transition-colors placeholder:text-tp-muted focus:border-tp-primary focus:ring-2 focus:ring-tp-primary/10';
  return (
    <fieldset className="space-y-3">
      <legend className="mb-1.5 text-sm text-tp-slate">Version details</legend>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-tp-slate">Version name</span>
        <input
          value={versionName}
          onChange={event => onVersionNameChange(event.target.value)}
          placeholder={baseVersion ? `e.g. a new name after ${baseVersion}` : 'e.g. 2.0.0'}
          aria-invalid={Boolean(versionError)}
          className={inputClass}
        />
        {versionError ? (
          <span className="mt-1 block text-xs text-red-600">{versionError}</span>
        ) : (
          <span className="mt-1 block text-xs text-tp-muted">
            {versionDetected
              ? `Taken from the version you set in the editor (the pricing started at ${baseVersion}).`
              : versionName
                ? ''
                : `The version was not changed from ${baseVersion}. Name this new version.`}
          </span>
        )}
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-tp-slate">Release date</span>
        <input
          type="datetime-local"
          value={releaseAt}
          max={toDatetimeLocalValue(new Date())}
          onChange={event => onReleaseAtChange(event.target.value)}
          className={inputClass}
        />
        {releaseError ? (
          <span className="mt-1 block text-xs text-red-600">{releaseError}</span>
        ) : (
          <span className="mt-1 block text-xs text-tp-muted">
            {releaseAtEdited
              ? 'The release date and time you chose.'
              : 'Set to today, to the moment you publish, so this becomes the latest version. Change it if needed.'}
          </span>
        )}
      </label>
    </fieldset>
  );
}
export function VisibilityPicker({
  value,
  onChange,
  hint,
  choices = NEW_PRICING_CHOICES,
}: {
  value: Visibility;
  onChange: (visibility: Visibility) => void;
  hint?: string;
  choices?: VisibilityChoice[];
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm text-tp-slate">Visibility</legend>
      <div
        className={`grid gap-1 rounded-xl bg-tp-surface p-1 ${choices.length === 3 ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-2'}`}
      >
        {choices.map(option => {
          const Icon = option.icon;
          const selected = value === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(option.value)}
              className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-all ${selected ? 'border-tp-primary/30 bg-tp-canvas text-tp-ink shadow-sm' : 'border-transparent text-tp-steel hover:text-tp-ink'}`}
            >
              <Icon className={`h-4 w-4 shrink-0 ${selected ? 'text-tp-primary' : ''}`} />
              <span>
                <span className="block text-xs font-medium">{option.label}</span>
                <span className="block text-[10px] text-tp-muted">{option.description}</span>
              </span>
            </button>
          );
        })}
      </div>
      {hint ? <p className="mt-1.5 text-xs text-amber-700">{hint}</p> : null}
    </fieldset>
  );
}
