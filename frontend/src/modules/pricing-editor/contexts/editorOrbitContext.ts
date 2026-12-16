import { createContext } from 'react';
import type { EditorOrbitMessage, EditorOrbitProposal } from '../services/orbit-editor';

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
  dismissError: () => void;
  /** Why a message cannot be sent right now, or null when it can. */
  blockedReason: string | null;
  /** Sends a message; false when it did not reach ORBIT, so the text can be kept. */
  send: (text: string) => Promise<boolean>;
  /** Starts over: the conversation lives only in the editor. */
  reset: () => void;
  pending: EditorOrbitPending | null;
  /** Whether the pending proposal is shown as a diff over the editor. */
  reviewOpen: boolean;
  setReviewOpen: (open: boolean) => void;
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
  dismissError: noop,
  blockedReason: null,
  send: () => Promise.resolve(false),
  reset: noop,
  pending: null,
  reviewOpen: false,
  setReviewOpen: noop,
  accept: noop,
  reject: noop,
  undo: noop,
  canUndo: () => false,
});
