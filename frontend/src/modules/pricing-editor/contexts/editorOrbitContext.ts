import { createContext } from 'react';
import type { OrbitSuggestionBasis } from '../../orbit/types/orbit';
import type { EditorOrbitMessage, EditorOrbitProposal, EditorSuggestionInput } from '../services/orbit-editor';

export type EditorOrbitAvailability = 'unknown' | 'available' | 'unavailable';

/** ORBIT's proposal waiting for the user's review, with the message that brought it. */
export interface EditorOrbitPending {
  messageId: string;
  proposal: EditorOrbitProposal;
  notice: string | null;
}

export interface EditorOrbitContextValue {
  /** Signed in with the beta feature on: otherwise nothing of ORBIT shows in the editor. */
  enabled: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  availability: EditorOrbitAvailability;
  messages: EditorOrbitMessage[];
  sending: boolean;
  error: string | null;
  /** Why another AI model is worth offering for the request that failed: the user's own did not answer, or SPHERE's reached its hourly limit. */
  modelProblem: 'model' | 'limit' | null;
  dismissError: () => void;
  /** Why a message cannot be sent right now, or null when it can. */
  blockedReason: string | null;
  /** Sends a message; false when it did not reach ORBIT, so the text can be kept. */
  send: (text: string) => Promise<boolean>;
  /** Whether Suggest a pricing is offered (beta feature `orbit-pricing-suggestions`). */
  canSuggest: boolean;
  /** Why a suggestion from the editor's pricing or from scratch cannot be asked for, or null when it can. */
  suggestionBlockedReason: (basis: OrbitSuggestionBasis) => string | null;
  /** Asks for a suggested pricing; false when it did not reach ORBIT, so the form can be kept. */
  suggest: (input: EditorSuggestionInput) => Promise<boolean>;
  /** Starts over: the conversation lives only in the editor. */
  reset: () => void;
  /** The proposal waiting for Accept or Reject, shown as a diff over the editor until then. */
  pending: EditorOrbitPending | null;
  accept: () => void;
  reject: () => void;
  undo: (messageId: string) => void;
  canUndo: (messageId: string) => boolean;
}

const noop = () => {};

export const EditorOrbitContext = createContext<EditorOrbitContextValue>({
  enabled: false,
  open: false,
  setOpen: noop,
  availability: 'unknown',
  messages: [],
  sending: false,
  error: null,
  modelProblem: null,
  dismissError: noop,
  blockedReason: null,
  send: () => Promise.resolve(false),
  canSuggest: false,
  suggestionBlockedReason: () => null,
  suggest: () => Promise.resolve(false),
  reset: noop,
  pending: null,
  accept: noop,
  reject: noop,
  undo: noop,
  canUndo: () => false,
});
