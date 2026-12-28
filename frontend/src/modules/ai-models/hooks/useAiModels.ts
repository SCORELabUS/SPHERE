import { useCallback, useContext, useMemo } from 'react';
import { AiModelsContext } from '../contexts/aiModelsContext';
import { choiceKey, featureOf, modelInUse, type ModelChoice } from '../utils/ai-models';

/** The user's AI providers and the model of every feature, shared by Settings and the chats. */
export const useAiModels = () => useContext(AiModelsContext);

/** The model one feature uses, to show and change in its chat. */
export function useFeatureModel(featureId: string) {
  const { settings, switching, assign } = useAiModels();
  const inUse = useMemo(() => modelInUse(settings, featureId), [settings, featureId]);
  /** Null goes back to SPHERE's model. The feature keeps its reasoning. */
  const choose = useCallback(
    (picked: Pick<ModelChoice, 'providerId' | 'model'> | null) =>
      assign({ feature: featureId, providerId: picked?.providerId ?? null, ...(picked ? { model: picked.model } : {}) }),
    [assign, featureId]
  );
  return {
    settings,
    feature: featureOf(settings, featureId),
    /** The user's model, or null while it is SPHERE's. */
    inUse,
    /** Changes with the model that answers; null until it is known. */
    inUseKey: settings ? choiceKey(inUse) : null,
    switching: switching === featureId,
    choose,
  };
}
