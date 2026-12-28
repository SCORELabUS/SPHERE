import { useCallback, useRef } from 'react';
import { useAiModelsApi } from '../../ai-models/api/aiModelsApi';
import { useAiModels } from '../../ai-models/hooks/useAiModels';
import { AMINT_FEATURE, HARVEY_FEATURE, modelInUse } from '../../ai-models/utils/ai-models';
import type { ChatRequest } from '../types/types';
import { supportProblem } from '../user-model';
import { HarveyError, chatWithAgent, readsPages, userModelSupport } from '../utils';

/** A question one of the user's own models did not answer, so the chat offers another for that feature. */
export class OwnModelError extends Error {
  constructor(message: string, public readonly feature: string) {
    super(message);
  }
}

/**
 * Asks HARVEY with the models the user chose (beta feature `ai-models`): one for HARVEY
 * itself and one for A-MINT, which reads the pricing pages a question brings. Either may be
 * SPHERE's. What is meant for the user's model is never sent to a version that would use
 * SPHERE's instead, and a question that fails is not asked again of another model: it
 * throws an `OwnModelError`.
 */
export function useHarveyModel() {
  const { enabled, settings, reload } = useAiModels();
  const api = useAiModelsApi();
  const apiRef = useRef(api);
  apiRef.current = api;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const ask = useCallback(
    async (request: ChatRequest) => {
      if (!enabled) return chatWithAgent(request);
      const features = readsPages(request) ? [HARVEY_FEATURE, AMINT_FEATURE] : [HARVEY_FEATURE];
      const { sessions } = await apiRef.current.openSessions(features);
      const tokens: Record<string, string> = {};
      for (const feature of features) {
        const token = sessions[feature]?.token;
        // Changed in another tab: the chat shows the one that answers.
        if (Boolean(token) !== Boolean(modelInUse(settingsRef.current, feature))) void reload();
        if (!token) continue;
        const problem = supportProblem(feature, await userModelSupport(feature));
        if (problem) throw new OwnModelError(problem, feature);
        tokens[feature] = token;
      }
      try {
        return await chatWithAgent(request, tokens);
      } catch (error) {
        const failed = (error instanceof HarveyError && error.feature) || HARVEY_FEATURE;
        if (tokens[failed]) throw new OwnModelError((error as Error).message, failed);
        throw error;
      }
    },
    [enabled, reload]
  );

  return { ask };
}
