import { useState } from 'react';
import { FiEdit2, FiLoader, FiTrash2, FiX } from 'react-icons/fi';
import { useAiModelsApi } from '../../ai-models/api/aiModelsApi';
import type { ProviderCatalogs } from '../../ai-models/hooks/useProviderCatalogs';
import { featuresUsing, hostOf, listed, type AiProvider, type AiSettings } from '../../ai-models/utils/ai-models';
import { connectionOutcome, type TestOutcome } from '../../ai-models/utils/test-outcome';
import AiTestResult from './AiTestResult';

interface Props {
  provider: AiProvider;
  settings: AiSettings;
  catalogs: ProviderCatalogs;
  /** Missing where no key can be stored. */
  onEdit?: () => void;
  onChanged: (settings: AiSettings) => void;
  onRemoved: (settings: AiSettings) => void;
}

const ICON_BUTTON = 'cursor-pointer rounded-md p-2 text-tp-steel transition-colors hover:bg-tp-surface hover:text-tp-ink';

/** One of the user's providers: its address, its key's last characters, what uses it and its models at hand. */
export default function AiProviderCard({ provider, settings, catalogs, onEdit, onChanged, onRemoved }: Props) {
  const api = useAiModelsApi();
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState<'testing' | 'changing' | null>(null);
  const [outcome, setOutcome] = useState<TestOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { name, apiKey, models } = provider;
  const users = listed(featuresUsing(settings, provider.id).map(feature => feature.name));
  const keyText = !apiKey ? 'No key' : apiKey.last4 ? `••••${apiKey.last4}` : 'Key saved';

  const change = async (action: () => Promise<AiSettings>, done: (next: AiSettings) => void) => {
    setBusy('changing');
    setError(null);
    try {
      done(await action());
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const test = async () => {
    setBusy('testing');
    setOutcome(null);
    setOutcome(connectionOutcome(await catalogs.check(provider)));
    setBusy(null);
  };

  return (
    <div className="px-6 py-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-tp-ink">{name}</p>
          <p className="truncate text-xs text-tp-steel">
            {hostOf(provider.baseUrl)} <span className="ml-2 font-mono">{keyText}</span>
          </p>
          <p className="mt-0.5 text-xs text-tp-steel">{users ? `Used by ${users}` : 'Not in use'}</p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void test()}
            disabled={busy !== null}
            aria-label={`Test ${name}`}
            className="flex cursor-pointer items-center gap-1.5 rounded-md border border-tp-hairline-strong px-3 py-1.5 text-xs font-medium text-tp-ink transition-colors hover:bg-tp-surface disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy === 'testing' && <FiLoader className="h-3 w-3 animate-spin" />} Test
          </button>
          {onEdit && (
            <button type="button" onClick={onEdit} aria-label={`Edit ${name}`} title="Edit" className={ICON_BUTTON}>
              <FiEdit2 className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setRemoving(true)}
            aria-label={`Remove ${name}`}
            title="Remove"
            className={`${ICON_BUTTON} hover:text-tp-severity-error`}
          >
            <FiTrash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {apiKey && !apiKey.readable && (
        <p className="mt-1.5 text-xs text-tp-severity-warning">SPHERE can no longer read its key: edit it to enter it again.</p>
      )}

      {models.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5" aria-label={`Models of ${name} at hand`} role="group">
          <span className="text-[11px] text-tp-steel">In the chats:</span>
          {models.map(model => (
            <span
              key={model}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-tp-hairline bg-tp-surface px-2 py-0.5 text-[11px] text-tp-ink"
            >
              <span className="truncate">{model}</span>
              {featuresUsing(settings, provider.id, model).length === 0 && (
                <button
                  type="button"
                  onClick={() => void change(() => api.editProvider(provider.id, { models: models.filter(other => other !== model) }), onChanged)}
                  disabled={busy !== null}
                  aria-label={`Stop offering ${model}`}
                  title="Stop offering it in the chats"
                  className="cursor-pointer rounded-full text-tp-steel hover:text-tp-ink disabled:cursor-not-allowed"
                >
                  <FiX className="h-3 w-3" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {outcome && <AiTestResult outcome={outcome} className="mt-3" />}
      {error && (
        <p role="alert" className="mt-3 text-xs text-tp-severity-error">
          {error}
        </p>
      )}

      {removing && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-md border border-tp-severity-error-border bg-tp-severity-error-bg px-4 py-3">
          <p className="min-w-0 flex-1 basis-60 text-xs text-tp-ink">
            Remove {name} and its key?{users ? ` It is used by ${users}, which will go back to SPHERE’s model.` : ''}
          </p>
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              onClick={() => setRemoving(false)}
              className="cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium text-tp-steel hover:text-tp-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void change(() => api.removeProvider(provider.id), onRemoved)}
              disabled={busy !== null}
              className="cursor-pointer rounded-md bg-tp-severity-error px-3 py-1.5 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              Remove
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
