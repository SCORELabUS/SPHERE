import { useState } from 'react';
import { FiCpu, FiLoader } from 'react-icons/fi';
import SphereSelect from '../../../core/components/SphereSelect';
import { useFeatureModel } from '../../hooks/useAiModels';
import { AI_MODELS_SETTINGS_PATH, SPHERE_MODEL_NAME, choiceKey, modelChoices } from '../../utils/ai-models';

const MANAGE = 'manage';

interface Props {
  /** The feature this chat runs on: only its model shows and changes here. */
  feature: string;
  /** While an answer is on its way: it finishes with the model it was asked to. */
  disabled?: boolean;
  className?: string;
}

/**
 * The model a chat answers with, to see and change from it (beta). Nothing shows until the
 * user's models are read.
 */
export default function AiModelPicker({ feature, disabled, className = '' }: Props) {
  const { settings, inUse, switching, choose } = useFeatureModel(feature);
  const [error, setError] = useState<string | null>(null);
  if (!settings || (!settings.available && !inUse)) return null;

  const choices = modelChoices(settings);
  // One whose key can no longer be read is not offered, but it shows while it is in use.
  if (inUse && !choices.some(option => choiceKey(option) === choiceKey(inUse))) choices.unshift(inUse);

  const change = (value: string) => {
    setError(null);
    if (value === MANAGE) {
      // In its own tab, so the conversation stays as it is.
      window.open(AI_MODELS_SETTINGS_PATH, '_blank', 'noopener');
      return;
    }
    choose(choices.find(option => choiceKey(option) === value) ?? null).catch(reason => setError((reason as Error).message));
  };

  return (
    <div className={`flex min-w-0 items-center gap-1.5 text-tp-steel ${className}`}>
      {switching ? (
        <FiLoader className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
      ) : (
        <FiCpu className="h-3.5 w-3.5 shrink-0" aria-hidden />
      )}
      <SphereSelect
        aria-label="AI model"
        value={choiceKey(inUse)}
        onValueChange={change}
        disabled={disabled || switching}
        className="cursor-pointer rounded-md border border-transparent px-1.5 py-1 text-[11px] text-tp-steel hover:bg-tp-surface hover:text-tp-ink"
      >
        <option value="">{SPHERE_MODEL_NAME}</option>
        {choices.map(option => (
          <option key={choiceKey(option)} value={choiceKey(option)}>
            {option.label}
          </option>
        ))}
        <option value={MANAGE}>{choices.length ? 'Manage AI models…' : 'Use your own model…'}</option>
      </SphereSelect>
      {error && (
        <span role="alert" className="truncate text-[11px] text-tp-severity-error" title={error}>
          {error}
        </span>
      )}
    </div>
  );
}
