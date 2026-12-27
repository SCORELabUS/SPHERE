import { useEffect, useState } from 'react';
import { FiLoader } from 'react-icons/fi';
import SphereSelect from '../../core/components/SphereSelect';
import { supportProblem, type UserModelSupport } from '../../harvey/user-model';
import { useAiModelsApi } from '../../ai-models/api/aiModelsApi';
import { useAiModels } from '../../ai-models/hooks/useAiModels';
import type { ProviderCatalogs } from '../../ai-models/hooks/useProviderCatalogs';
import {
  presetOf,
  providerOf,
  reasoningLevels,
  reasoningName,
  type AiFeature,
  type AiSettings,
  type Reasoning,
} from '../../ai-models/utils/ai-models';
import { trialOutcome, type TestOutcome } from '../../ai-models/utils/test-outcome';
import AiModelField from './AiModelField';
import AiTestResult from './AiTestResult';

interface Props {
  feature: AiFeature;
  settings: AiSettings;
  catalogs: ProviderCatalogs;
  /** Whether the service behind it can use the user's models here; null while it is asked. */
  support: UserModelSupport | null;
  onAddProvider: () => void;
  onDirtyChange: (featureId: string, dirty: boolean) => void;
}

interface Choice {
  providerId: string;
  model: string;
  reasoning: Reasoning;
}

const NOTHING: Choice = { providerId: '', model: '', reasoning: 'default' };
const choiceOf = ({ providerId, model, reasoning }: Choice): Choice => ({ providerId, model, reasoning });

const SELECT =
  'h-11 w-full cursor-pointer rounded-md border border-tp-input-border bg-tp-input-bg px-3.5 text-sm text-tp-ink';
const LABEL = 'mb-1.5 block text-xs font-medium text-tp-steel';

/**
 * One of SPHERE's features and the model it uses: SPHERE's, or a provider, model and
 * reasoning of the user's. Going back to SPHERE's keeps the choice, one click away.
 */
export default function AiFeatureRow({ feature, settings, catalogs, support, onAddProvider, onDirtyChange }: Props) {
  const { assign, switching } = useAiModels();
  const api = useAiModelsApi();
  /** What is being chosen, before it is saved. */
  const [draft, setDraft] = useState<Choice | null>(null);
  const [testing, setTesting] = useState(false);
  const [outcome, setOutcome] = useState<TestOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);

  const saved = providerOf(settings, feature.assignment?.providerId) ? feature.assignment : null;
  const own = saved?.own === true;
  const open = own || draft !== null;
  const current = draft ?? (saved ? choiceOf(saved) : NOTHING);
  const provider = providerOf(settings, current.providerId);
  const catalog = provider && catalogs.catalogOf(provider);
  const models = catalog?.state === 'listed' ? catalog.models : [];
  const levels = provider ? reasoningLevels(provider, current.model, models) : [];
  const complete = provider !== null && current.model.trim() !== '';
  const dirty =
    draft !== null &&
    (!own || draft.providerId !== saved.providerId || draft.model.trim() !== saved.model || draft.reasoning !== saved.reasoning);
  const problem = support && supportProblem(feature.id, support);
  const busy = switching === feature.id;
  const fieldId = `ai-model-${feature.id}`;

  useEffect(() => onDirtyChange(feature.id, dirty), [onDirtyChange, feature.id, dirty]);
  useEffect(() => () => onDirtyChange(feature.id, false), [onDirtyChange, feature.id]);

  const change = (next: Choice) => {
    setOutcome(null);
    setError(null);
    setDraft(next);
  };
  const pickProvider = (providerId: string) => {
    const picked = providerOf(settings, providerId);
    if (!picked) return;
    catalogs.load(picked);
    const reasoning = picked.reasoning.some(level => level === current.reasoning) ? current.reasoning : 'default';
    change(saved?.providerId === providerId ? choiceOf(saved) : { providerId, model: picked.models[0] ?? '', reasoning });
  };
  const pickModel = (model: string) => {
    const offered = provider ? reasoningLevels(provider, model, models) : [];
    const reasoning = offered.some(level => level === current.reasoning) ? current.reasoning : 'default';
    change({ ...current, model, reasoning });
  };

  // The only provider there is needs no picking, also when it has just been added from here.
  const onlyProvider = settings.providers.length === 1 ? settings.providers[0].id : '';
  const waiting = draft !== null && !draft.providerId;
  useEffect(() => {
    if (waiting && onlyProvider) pickProvider(onlyProvider);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when there comes to be one
  }, [waiting, onlyProvider]);

  const applyChoice = async (choice: Choice | null) => {
    setError(null);
    setOutcome(null);
    try {
      await assign({ feature: feature.id, ...(choice ? { ...choice, model: choice.model.trim() } : { providerId: null }) });
      setDraft(null);
    } catch (reason) {
      setError((reason as Error).message);
    }
  };
  const toggle = () => {
    if (own) return applyChoice(null);
    if (draft) return setDraft(null);
    if (saved) return applyChoice(choiceOf(saved));
    return change(NOTHING);
  };
  const test = async () => {
    setTesting(true);
    setOutcome(null);
    setError(null);
    try {
      const trial = await api.testAssignment({ feature: feature.id, ...current, model: current.model.trim() });
      setOutcome(trialOutcome(trial, feature, current.reasoning));
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="px-6 py-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="min-w-0">
          <p className="text-sm font-medium text-tp-ink">{feature.name}</p>
          <p className="mt-0.5 text-xs text-tp-steel">{feature.description}</p>
        </div>
        <div className="flex shrink-0 flex-row-reverse items-center justify-between gap-3 sm:flex-col sm:items-end sm:gap-1">
          <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-tp-ink">
            {busy && <FiLoader className="h-3.5 w-3.5 animate-spin text-tp-steel" aria-hidden />}
            <span className="whitespace-nowrap">SPHERE’s model</span>
            <button
              type="button"
              role="switch"
              aria-checked={!open}
              aria-label={`Use SPHERE’s model for ${feature.name}`}
              onClick={() => void toggle()}
              disabled={busy || (!open && support === 'no') || (!open && !settings.available)}
              className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-60 ${
                open ? 'bg-tp-hairline-strong' : 'bg-tp-primary'
              }`}
            >
              <span
                className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                  open ? '' : 'translate-x-5'
                }`}
              />
            </button>
          </label>
          <p className="text-[11px] text-tp-steel sm:text-right">
            {own ? 'Your provider’s limits apply' : open ? 'In use until you pick one of yours' : feature.limit ? `Limit: ${feature.limit}` : 'No set limit'}
          </p>
        </div>
      </div>

      {problem && <p className="mt-2 text-xs text-tp-severity-warning">{problem}</p>}

      {open && settings.providers.length === 0 && (
        <p className="mt-4 text-xs text-tp-steel">
          You have no providers yet.{' '}
          <button type="button" onClick={onAddProvider} className="cursor-pointer font-medium text-tp-link hover:underline">
            Connect one
          </button>{' '}
          to choose its model here.
        </p>
      )}

      {open && settings.providers.length > 0 && (
        // The provider's models are asked for once they are about to be needed.
        <div className="mt-4 grid gap-4 md:grid-cols-[1fr_1.6fr_1fr]" onFocus={() => provider && catalogs.load(provider)}>
          <div className="min-w-0">
            <span className={LABEL}>Provider</span>
            <SphereSelect
              aria-label={`Provider for ${feature.name}`}
              value={current.providerId}
              onValueChange={pickProvider}
              disabled={busy}
              className={SELECT}
            >
              {!provider && (
                <option value="" disabled>
                  Choose one
                </option>
              )}
              {settings.providers.map(option => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </SphereSelect>
          </div>
          <AiModelField
            id={fieldId}
            value={current.model}
            onChange={pickModel}
            options={models}
            needsTools={feature.needs.includes('tools')}
            placeholder={`e.g. ${presetOf(provider?.type ?? '')?.modelHint ?? 'gpt-6-luna'}`}
            hint={
              catalog?.state === 'loading' ? (
                <span className="inline-flex items-center gap-1.5">
                  <FiLoader className="h-3 w-3 animate-spin" aria-hidden /> Asking for the provider’s models…
                </span>
              ) : catalog?.state === 'failed' ? (
                `${catalog.message} You can type the model.`
              ) : models.length ? (
                `${models.length} models: pick one or type it.`
              ) : null
            }
          />
          <div className="min-w-0">
            <span className={LABEL}>Reasoning</span>
            <SphereSelect
              aria-label={`Reasoning for ${feature.name}`}
              value={current.reasoning}
              onValueChange={reasoning => change({ ...current, reasoning: reasoning as Reasoning })}
              disabled={busy || levels.length === 0}
              className={SELECT}
            >
              <option value="default">{reasoningName('default')}</option>
              {[...new Set([...levels, ...(current.reasoning === 'default' ? [] : [current.reasoning])])].map(level => (
                <option key={level} value={level}>
                  {reasoningName(level)}
                </option>
              ))}
            </SphereSelect>
            {provider && levels.length === 0 && <p className="mt-1.5 text-xs text-tp-steel">This model has no levels to choose.</p>}
          </div>
        </div>
      )}

      {outcome && <AiTestResult outcome={outcome} className="mt-4" />}
      {error && (
        <p role="alert" className="mt-4 text-xs text-tp-severity-error">
          {error}
        </p>
      )}

      {open && settings.providers.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {(dirty || !own) && (
            <button
              type="button"
              onClick={() => void applyChoice(current)}
              disabled={!complete || busy || testing}
              className="cursor-pointer rounded-md bg-tp-primary px-4 py-2 text-xs font-medium text-tp-on-primary transition-colors hover:bg-tp-primary-deep disabled:cursor-not-allowed disabled:opacity-40"
            >
              {own ? 'Save' : `Use it for ${feature.name}`}
            </button>
          )}
          <button
            type="button"
            onClick={() => void test()}
            disabled={!complete || busy || testing}
            aria-label={`Test the model for ${feature.name}`}
            className="flex cursor-pointer items-center gap-1.5 rounded-md border border-tp-hairline-strong px-4 py-2 text-xs font-medium text-tp-ink transition-colors hover:bg-tp-surface disabled:cursor-not-allowed disabled:opacity-40"
          >
            {testing && <FiLoader className="h-3 w-3 animate-spin" />} Test
          </button>
          {draft !== null && (
            <button
              type="button"
              onClick={() => {
                setDraft(null);
                setOutcome(null);
                setError(null);
              }}
              className="cursor-pointer px-2 py-2 text-xs font-medium text-tp-steel hover:text-tp-ink"
            >
              Cancel
            </button>
          )}
        </div>
      )}
    </div>
  );
}
