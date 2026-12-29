import { useEffect, useState } from 'react';
import { FiInfo, FiLoader } from 'react-icons/fi';
import { useAiModelsApi } from '../../ai-models/api/aiModelsApi';
import {
  CUSTOM_PRESET_ID,
  PROVIDER_PRESETS,
  baseUrlProblem,
  keyFields,
  originOf,
  presetOf,
  suggestedName,
  type AiProvider,
  type AiSettings,
  type KeyChoice,
} from '../../ai-models/utils/ai-models';
import { connectionOutcome, type TestOutcome } from '../../ai-models/utils/test-outcome';
import AiTestResult from './AiTestResult';

interface Props {
  /** The provider being edited, or null to add one. */
  editing: AiProvider | null;
  providers: readonly AiProvider[];
  onSaved: (settings: AiSettings) => void;
  onCancel: () => void;
  onDirtyChange: (dirty: boolean) => void;
}

const INPUT =
  'h-11 w-full rounded-md border border-tp-input-border bg-tp-input-bg px-3.5 text-sm text-tp-ink outline-none transition-colors focus:border-tp-primary focus:ring-1 focus:ring-tp-primary/20';
const LABEL = 'mb-1.5 block text-xs font-medium text-tp-steel';
const TEXT_BUTTON = 'cursor-pointer text-xs font-medium text-tp-link hover:underline';

/**
 * Connects a provider or edits one: its address and key. Its models are picked where they
 * are used. The key goes to SPHERE once and never comes back.
 */
export default function AiProviderForm({ editing, providers, onSaved, onCancel, onDirtyChange }: Props) {
  const api = useAiModelsApi();
  const [type, setType] = useState(editing?.type ?? '');
  const [baseUrl, setBaseUrl] = useState(editing?.baseUrl ?? '');
  const [name, setName] = useState(editing?.name ?? '');
  const [key, setKey] = useState<KeyChoice>(editing?.apiKey ? { kind: 'stored' } : { kind: 'none' });
  const [outcome, setOutcome] = useState<TestOutcome | null>(null);
  const [busy, setBusy] = useState<'saving' | 'testing' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const preset = presetOf(type);
  const others = providers.filter(provider => provider.id !== editing?.id);
  const urlProblem = baseUrl.trim() ? baseUrlProblem(baseUrl) : null;
  const addressReady = Boolean(baseUrl.trim()) && !urlProblem;
  const sameAddress = originOf(editing?.baseUrl ?? '') === originOf(baseUrl);
  // A stored key never goes to another address: it has to be entered again there.
  const keyAgain = key.kind === 'stored' && addressReady && !sameAddress;
  const needsKey = Boolean(preset && !preset.keyless);
  const typedKey = key.kind === 'typed' && key.value.trim() !== '';
  // Emptying the box while replacing a key is not removing it.
  const keyMissing = key.kind !== 'stored' && !typedKey && (needsKey || key.kind === 'typed');
  const complete = addressReady && !keyAgain && !keyMissing;
  const connected = editing ? undefined : others.find(provider => originOf(provider.baseUrl) === originOf(baseUrl) && addressReady);

  const dirty = editing
    ? type !== editing.type ||
      baseUrl.trim() !== editing.baseUrl ||
      name.trim() !== editing.name ||
      (editing.apiKey ? key.kind !== 'stored' : typedKey)
    : Boolean(name.trim() || typedKey);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const changed = () => {
    setOutcome(null);
    setError(null);
  };
  const changeKey = (next: KeyChoice) => {
    changed();
    setKey(next);
  };
  const pickType = (id: string) => {
    if (id === type) return;
    changed();
    setType(id);
    const nextUrl = presetOf(id)?.baseUrl ?? '';
    setBaseUrl(nextUrl);
    setKey(editing?.apiKey && originOf(nextUrl) === originOf(editing.baseUrl) ? { kind: 'stored' } : { kind: 'none' });
  };

  const run = async (what: 'saving' | 'testing', action: () => Promise<void>) => {
    setBusy(what);
    changed();
    try {
      await action();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const test = () =>
    run('testing', async () => {
      const lender = key.kind === 'stored' && editing ? { providerId: editing.id } : {};
      setOutcome(connectionOutcome(await api.checkProvider({ baseUrl: baseUrl.trim(), ...lender, ...keyFields(key) })));
    });
  const placeholder = suggestedName(type, baseUrl, others.map(provider => provider.name));
  const save = () =>
    run('saving', async () => {
      const draft = { name: name.trim() || placeholder, type: type || CUSTOM_PRESET_ID, baseUrl: baseUrl.trim(), ...keyFields(key) };
      onSaved(await (editing ? api.editProvider(editing.id, draft) : api.addProvider(draft)));
    });

  const showUrl = !preset || preset.keyless || baseUrl.trim() !== preset.baseUrl;

  return (
    <div className="rounded-[12px] border border-tp-hairline bg-tp-canvas p-6">
      <h4 className="mb-4 text-sm font-medium text-tp-ink">{editing ? `Edit ${editing.name}` : 'Add a provider'}</h4>

      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Provider">
        {[...PROVIDER_PRESETS, { id: CUSTOM_PRESET_ID, label: 'Other' }].map(option => {
          const active = type === option.id;
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => pickType(option.id)}
              className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                active ? 'border-tp-primary bg-tp-primary/10 text-tp-ink' : 'border-tp-hairline-strong text-tp-steel hover:text-tp-ink'
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>

      {type !== '' && (
        <>
          <div className="mt-5 grid gap-4">
            {showUrl && (
              <div>
                <label htmlFor="ai-provider-url" className={LABEL}>
                  Base URL
                </label>
                <input
                  id="ai-provider-url"
                  type="text"
                  spellCheck={false}
                  value={baseUrl}
                  onChange={event => {
                    changed();
                    setBaseUrl(event.target.value);
                  }}
                  placeholder="https://api.example.com/v1"
                  aria-invalid={Boolean(urlProblem) || undefined}
                  className={INPUT}
                />
                <p className={`mt-1.5 text-xs ${urlProblem ? 'text-tp-severity-error' : 'text-tp-steel'}`}>
                  {urlProblem ?? 'Any OpenAI-compatible API: SPHERE calls <base URL>/chat/completions'}
                </p>
              </div>
            )}

            <div>
              <label htmlFor="ai-provider-key" className={LABEL}>
                API key {needsKey ? '' : '(if it needs one)'}
              </label>
              {key.kind === 'stored' && !keyAgain ? (
                <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md border border-tp-hairline bg-tp-surface px-3.5 py-2 text-sm">
                  <span className="min-w-0 truncate text-tp-ink">
                    Saved key {editing?.apiKey?.last4 ? <span className="font-mono">••••{editing.apiKey.last4}</span> : null}
                  </span>
                  <span className="flex items-center gap-3">
                    <button type="button" onClick={() => changeKey({ kind: 'typed', value: '' })} className={TEXT_BUTTON}>
                      Replace
                    </button>
                    {!needsKey && (
                      <button
                        type="button"
                        onClick={() => changeKey({ kind: 'none' })}
                        className="cursor-pointer text-xs font-medium text-tp-severity-error hover:underline"
                      >
                        Remove
                      </button>
                    )}
                  </span>
                </div>
              ) : (
                <input
                  id="ai-provider-key"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={key.kind === 'typed' ? key.value : ''}
                  onChange={event =>
                    changeKey(event.target.value || (editing?.apiKey && sameAddress) ? { kind: 'typed', value: event.target.value } : { kind: 'none' })
                  }
                  placeholder={preset && needsKey ? `Your ${preset.label} API key` : 'Optional'}
                  className={INPUT}
                />
              )}
              {keyAgain && (
                <p className="mt-1.5 flex flex-wrap items-center gap-x-3 text-xs text-tp-severity-warning">
                  A saved key only goes to the address it was given for: enter the one for this address.
                  {!needsKey && (
                    <button type="button" onClick={() => changeKey({ kind: 'none' })} className={TEXT_BUTTON}>
                      It needs no key
                    </button>
                  )}
                </p>
              )}
              {key.kind === 'stored' && editing?.apiKey?.readable === false && (
                <p className="mt-1.5 text-xs text-tp-severity-warning">SPHERE can no longer read this key. Replace it to use the provider.</p>
              )}
              {key.kind !== 'stored' && editing?.apiKey && sameAddress && (
                <p className="mt-1.5 text-xs text-tp-steel">
                  {key.kind === 'none' && !needsKey ? 'The saved key goes when you save. ' : ''}
                  <button type="button" onClick={() => changeKey({ kind: 'stored' })} className={TEXT_BUTTON}>
                    Keep the saved key
                  </button>
                </p>
              )}
              {connected && (
                <p className="mt-1.5 text-xs text-tp-steel">
                  {connected.name} is already connected to this address, for as many of its models as you want: add another only for a
                  different key.
                </p>
              )}
            </div>

            <div>
              <label htmlFor="ai-provider-name" className={LABEL}>
                Name (optional)
              </label>
              <input
                id="ai-provider-name"
                type="text"
                maxLength={60}
                value={name}
                onChange={event => {
                  setError(null);
                  setName(event.target.value);
                }}
                placeholder={placeholder || 'How you will know it'}
                className={INPUT}
              />
            </div>
          </div>

          {preset?.note && (
            <p className="mt-4 flex items-start gap-2 text-xs text-tp-steel">
              <FiInfo className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {preset.note}
            </p>
          )}

          {outcome && <AiTestResult outcome={outcome} className="mt-4" />}
          {error && (
            <p role="alert" className="mt-4 text-xs text-tp-severity-error">
              {error}
            </p>
          )}
        </>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        {type !== '' && (
          <>
            <button
              type="button"
              onClick={() => void save()}
              disabled={!complete || busy !== null || (editing !== null && !dirty)}
              className="flex cursor-pointer items-center gap-2 rounded-md bg-tp-primary px-4 py-2.5 text-sm font-medium text-tp-on-primary transition-all hover:bg-tp-primary-deep disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy === 'saving' && <FiLoader className="h-4 w-4 animate-spin" />}
              {editing ? 'Save changes' : 'Save provider'}
            </button>
            <button
              type="button"
              onClick={() => void test()}
              disabled={!complete || busy !== null}
              className="flex cursor-pointer items-center gap-2 rounded-md border border-tp-hairline-strong px-4 py-2.5 text-sm font-medium text-tp-ink transition-colors hover:bg-tp-surface disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy === 'testing' && <FiLoader className="h-4 w-4 animate-spin" />}
              Test connection
            </button>
          </>
        )}
        <button type="button" onClick={onCancel} className="cursor-pointer px-2 py-2.5 text-sm font-medium text-tp-steel hover:text-tp-ink">
          Cancel
        </button>
      </div>
    </div>
  );
}
