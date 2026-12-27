import { useState } from 'react';
import { FiLoader } from 'react-icons/fi';
import { useFeatureModel } from '../../hooks/useAiModels';
import { AI_MODELS_SETTINGS_PATH, SPHERE_MODEL_NAME, choiceKey, otherChoices, type ModelChoice } from '../../utils/ai-models';

const MAX_SHOWN = 4;

interface Props {
  /** The feature whose model failed: only its model changes. */
  feature: string;
  /** Asks again, once the user picked another model. */
  onSwitched: () => void;
  /** Whether a model of the user's failed; otherwise SPHERE's reached its limit. */
  failed?: boolean;
  className?: string;
}

/**
 * Shown with an answer that did not come: the other models the user could ask, one click
 * away. The model only ever changes because the user picks one here.
 */
export default function AiModelSwitch({ feature: featureId, onSwitched, failed = true, className = '' }: Props) {
  const { settings, feature, inUse, switching, choose } = useFeatureModel(featureId);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!settings) return null;

  const options = otherChoices(settings, inUse);
  if (options.length === 0) return null;

  const pick = async (option: ModelChoice | null) => {
    setPicked(choiceKey(option));
    setError(null);
    try {
      await choose(option);
      onSwitched();
    } catch (reason) {
      setError((reason as Error).message);
    }
  };

  return (
    <div className={`mt-2 text-[12px] ${className}`}>
      <p className="mb-1.5 text-tp-steel">
        {failed && inUse ? `Switch ${feature?.name}’s model and try again:` : 'Ask one of your models instead:'}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        {options.slice(0, MAX_SHOWN).map(option => (
          <button
            key={choiceKey(option)}
            type="button"
            onClick={() => void pick(option)}
            disabled={switching}
            className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-lg border border-tp-hairline bg-tp-canvas px-2.5 py-1 font-medium text-tp-slate transition-colors hover:border-tp-primary/40 hover:text-tp-ink disabled:cursor-not-allowed disabled:opacity-50"
          >
            {switching && picked === choiceKey(option) && <FiLoader className="h-3 w-3 shrink-0 animate-spin" aria-hidden />}
            <span className="truncate">{option?.label ?? SPHERE_MODEL_NAME}</span>
          </button>
        ))}
        <a
          href={AI_MODELS_SETTINGS_PATH}
          target="_blank"
          rel="noopener noreferrer"
          className="cursor-pointer px-1 py-1 text-tp-link hover:underline"
        >
          Manage models
        </a>
      </div>
      {error && (
        <p role="alert" className="mt-1.5 text-tp-severity-error">
          {error}
        </p>
      )}
    </div>
  );
}
