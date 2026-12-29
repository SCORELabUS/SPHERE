import { createContext } from 'react';
import type { AssignmentDraft } from '../api/aiModelsApi';
import type { AiSettings } from '../utils/ai-models';

export interface AiModelsContextValue {
  /** The user is signed in with beta features on. */
  enabled: boolean;
  /** The user's providers and what each feature uses, once read; null before, or when they could not be. */
  settings: AiSettings | null;
  loadError: string | null;
  /** The feature whose model is being changed. */
  switching: string | null;
  /** Changes the model of one feature; the rest keep theirs. */
  assign: (draft: AssignmentDraft) => Promise<void>;
  /** Takes in the settings a change answered with. */
  apply: (settings: AiSettings) => void;
  reload: () => Promise<void>;
}

export const NO_AI_MODELS: AiModelsContextValue = {
  enabled: false,
  settings: null,
  loadError: null,
  switching: null,
  assign: async () => undefined,
  apply: () => undefined,
  reload: async () => undefined,
};

export const AiModelsContext = createContext<AiModelsContextValue>(NO_AI_MODELS);
