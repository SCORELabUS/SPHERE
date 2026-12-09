import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useOrbitApi } from '../../orbit/api/orbitApi';
import {
  EditorOrbitContext,
  type EditorOrbitAvailability,
  type EditorOrbitContextValue,
  type EditorOrbitPending,
} from '../contexts/editorOrbitContext';
import { lintPricing2Yaml } from '../services/pricing2yaml/linter';
import {
  acceptProposal,
  canUndoProposal,
  documentTooLarge,
  historyFrom,
  MAX_EDITOR_MESSAGE_CHARS,
  problemsFrom,
  type EditorOrbitMessage,
  type EditorProposalStatus,
} from '../services/orbit-editor';
import { useEditorValue } from './useEditorValue';

/** ORBIT's state in the pricing editor, as the editor's panels share it. */
export const useEditorOrbit = () => useContext(EditorOrbitContext);

let lastId = 0;
const newId = () => `orbit-editor-${Date.now().toString(36)}-${(lastId++).toString(36)}`;

/**
 * Keeps the editor's conversation with ORBIT. Each message is one request with
 * the document as it is now; a proposal is the whole document as ORBIT would
 * leave it, already validated by SPHERE, and it only reaches the editor when the
 * user accepts it while the editor still holds the document ORBIT read.
 */
export function useEditorOrbitState(enabled: boolean): EditorOrbitContextValue {
  const { editorValue, setEditorValue, editorMode, isDirty } = useEditorValue();
  const { getStatus, sendEditorMessage } = useOrbitApi();

  const [open, setOpen] = useState(false);
  const [availability, setAvailability] = useState<EditorOrbitAvailability>('unknown');
  const [messages, setMessages] = useState<EditorOrbitMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);

  // Read inside callbacks that outlive a render (a reply arrives seconds later).
  const valueRef = useRef(editorValue);
  valueRef.current = editorValue;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  // A reply to a conversation that was started over is dropped.
  const requestRef = useRef(0);

  // Whether ORBIT is configured on this server, asked once, when the panel first opens.
  const statusAskedRef = useRef(false);
  useEffect(() => {
    if (!enabled || !open || statusAskedRef.current) return;
    statusAskedRef.current = true;
    getStatus()
      .then(status => setAvailability(status.available ? 'available' : 'unavailable'))
      // Unknown, not unavailable: the message itself will say what is wrong.
      .catch(() => setAvailability('unknown'));
  }, [enabled, open, getStatus]);

  const setStatus = useCallback((messageId: string, status: EditorProposalStatus) => {
    setMessages(current =>
      current.map(message =>
        message.id === messageId && message.proposal ? { ...message, proposal: { ...message.proposal, status } } : message
      )
    );
  }, []);

  // A proposal is made for one document: once the editor holds another one (the
  // user typed, imported, reset...), accepting it would undo those changes.
  useEffect(() => {
    setMessages(current => {
      let changed = false;
      const next = current.map(message => {
        if (message.proposal?.status !== 'pending' || message.proposal.base === editorValue) return message;
        changed = true;
        return { ...message, proposal: { ...message.proposal, status: 'stale' as const } };
      });
      return changed ? next : current;
    });
  }, [editorValue]);

  const pending = useMemo<EditorOrbitPending | null>(() => {
    const message = messages.find(candidate => candidate.proposal?.status === 'pending');
    return message?.proposal ? { messageId: message.id, proposal: message.proposal, notice: message.notice ?? null } : null;
  }, [messages]);

  const visualChangesPending = editorMode === 'visual' && isDirty;

  const blockedReason = useMemo(() => {
    if (!enabled) return 'Sign in and turn on beta features to use ORBIT in the editor.';
    if (availability === 'unavailable') return 'ORBIT is not available on this server right now.';
    if (visualChangesPending) return 'Save or discard your changes in the visual editor first.';
    if (!editorValue.trim()) return 'Write or import a pricing first: ORBIT works on the one in the editor.';
    return documentTooLarge(editorValue);
  }, [enabled, availability, visualChangesPending, editorValue]);

  const send = useCallback(
    async (text: string): Promise<boolean> => {
      const message = text.trim();
      if (!message || sending || blockedReason) return false;
      if (message.length > MAX_EDITOR_MESSAGE_CHARS) {
        setError(`Messages to ORBIT are at most ${MAX_EDITOR_MESSAGE_CHARS} characters.`);
        return false;
      }

      const base = valueRef.current;
      // A proposal left unreviewed is not applied: the new message is about the document as it is.
      const earlier = messagesRef.current.map(item =>
        item.proposal?.status === 'pending' ? { ...item, proposal: { ...item.proposal, status: 'skipped' as const } } : item
      );
      const question: EditorOrbitMessage = { id: newId(), role: 'user', content: message };
      const request = ++requestRef.current;
      setMessages([...earlier, question]);
      setReviewOpen(false);
      setSending(true);
      setError(null);

      try {
        const answer = await sendEditorMessage({
          yaml: base,
          message,
          history: historyFrom(earlier),
          problems: problemsFrom(lintPricing2Yaml(base).diagnostics),
        });
        if (request !== requestRef.current) return true;

        const proposal =
          answer.proposal && answer.proposal.yaml !== base
            ? {
                yaml: answer.proposal.yaml,
                base,
                changes: answer.proposal.changes,
                status: (valueRef.current === base ? 'pending' : 'stale') as EditorProposalStatus,
              }
            : undefined;
        setMessages(current => [
          ...current,
          { id: newId(), role: 'assistant', content: answer.reply, proposal, notice: answer.notice },
        ]);
        // The change is shown as soon as it arrives: reviewing it is the next step.
        if (proposal?.status === 'pending') setReviewOpen(true);
        return true;
      } catch (err) {
        if (request !== requestRef.current) return false;
        // The message never got an answer: it leaves the thread and goes back to the composer.
        setMessages(current => current.filter(item => item.id !== question.id));
        setError((err as Error).message || 'ORBIT could not answer');
        return false;
      } finally {
        if (request === requestRef.current) setSending(false);
      }
    },
    [sending, blockedReason, sendEditorMessage]
  );

  const reset = useCallback(() => {
    requestRef.current++;
    setMessages([]);
    setSending(false);
    setError(null);
    setReviewOpen(false);
  }, []);

  const accept = useCallback(() => {
    if (!pending) return;
    if (visualChangesPending) {
      setError('Save or discard your changes in the visual editor first.');
      return;
    }
    const outcome = acceptProposal(valueRef.current, pending.proposal);
    setStatus(pending.messageId, outcome.status);
    if (outcome.status === 'accepted') setEditorValue(outcome.value);
    setReviewOpen(false);
  }, [pending, visualChangesPending, setStatus, setEditorValue]);

  const reject = useCallback(() => {
    if (!pending) return;
    setStatus(pending.messageId, 'rejected');
    setReviewOpen(false);
  }, [pending, setStatus]);

  const canUndo = useCallback(
    (messageId: string) => {
      const proposal = messages.find(message => message.id === messageId)?.proposal;
      return !!proposal && !visualChangesPending && canUndoProposal(editorValue, proposal);
    },
    [messages, editorValue, visualChangesPending]
  );

  const undo = useCallback(
    (messageId: string) => {
      const proposal = messagesRef.current.find(message => message.id === messageId)?.proposal;
      if (!proposal || visualChangesPending || !canUndoProposal(valueRef.current, proposal)) return;
      setStatus(messageId, 'undone');
      setEditorValue(proposal.base);
    },
    [visualChangesPending, setStatus, setEditorValue]
  );

  return {
    enabled,
    open: enabled && open,
    setOpen,
    availability,
    messages,
    sending,
    error,
    dismissError: useCallback(() => setError(null), []),
    blockedReason,
    send,
    reset,
    pending,
    reviewOpen: reviewOpen && pending !== null,
    setReviewOpen,
    accept,
    reject,
    undo,
    canUndo,
  };
}
