import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useFeatureModel } from '../../ai-models/hooks/useAiModels';
import { ORBIT_FEATURE } from '../../ai-models/utils/ai-models';
import { useOrbitApi } from '../../orbit/api/orbitApi';
import { HOURLY_LIMIT_REACHED, OrbitRequestError } from '../../orbit/utils/errors';
import type { OrbitEditorHistoryMessage, OrbitEditorReply, OrbitSuggestionBasis, OrbitSuggestionReply } from '../../orbit/types/orbit';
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
  suggestionInputProblem,
  suggestionMessage,
  type EditorOrbitMessage,
  type EditorProposalStatus,
  type EditorSuggestionInput,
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
export function useEditorOrbitState(enabled: boolean, suggestionsEnabled = false): EditorOrbitContextValue {
  const { editorValue, setEditorValue, editorMode, isDirty } = useEditorValue();
  const { getStatus, sendEditorMessage, suggestEditorPricing } = useOrbitApi();
  const canSuggest = enabled && suggestionsEnabled;

  const [open, setOpen] = useState(false);
  const [availability, setAvailability] = useState<EditorOrbitAvailability>('unknown');
  const [messages, setMessages] = useState<EditorOrbitMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<{ message: string; modelProblem: 'model' | 'limit' | null } | null>(null);
  const setError = useCallback((message: string | null) => setFailure(message === null ? null : { message, modelProblem: null }), []);
  const { inUseKey: modelInUse } = useFeatureModel(ORBIT_FEATURE);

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

  // Another model may be available where the last one was not.
  const askedForModelRef = useRef(modelInUse);
  useEffect(() => {
    if (modelInUse === null || askedForModelRef.current === modelInUse) return;
    const first = askedForModelRef.current === null;
    askedForModelRef.current = modelInUse;
    if (first || !statusAskedRef.current) return;
    getStatus()
      .then(status => askedForModelRef.current === modelInUse && setAvailability(status.available ? 'available' : 'unavailable'))
      .catch(() => undefined);
  }, [getStatus, modelInUse]);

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

  // Why a suggestion cannot be asked for: from scratch it needs no pricing in the editor.
  const suggestionBlockedReason = useCallback(
    (basis: OrbitSuggestionBasis): string | null => {
      if (!canSuggest) return 'Turn on beta features to get pricing suggestions from ORBIT.';
      if (availability === 'unavailable') return 'ORBIT is not available on this server right now.';
      if (visualChangesPending) return 'Save or discard your changes in the visual editor first.';
      if (basis === 'scratch') return null;
      if (!editorValue.trim()) return 'The editor is empty: start from your description instead.';
      return documentTooLarge(editorValue);
    },
    [canSuggest, availability, visualChangesPending, editorValue]
  );

  /**
   * One exchange with ORBIT: the user's message joins the thread, the request is
   * made with the document as it is now, and its answer (with a proposal for
   * that document) follows it. False when the request never got an answer.
   */
  const converse = useCallback(
    async (
      content: string,
      ask: (base: string, history: OrbitEditorHistoryMessage[]) => Promise<OrbitEditorReply & Partial<Pick<OrbitSuggestionReply, 'review'>>>
    ): Promise<boolean> => {
      const base = valueRef.current;
      // A proposal left unreviewed is not applied: the new message is about the document as it is.
      const earlier = messagesRef.current.map(item =>
        item.proposal?.status === 'pending' ? { ...item, proposal: { ...item.proposal, status: 'skipped' as const } } : item
      );
      const question: EditorOrbitMessage = { id: newId(), role: 'user', content };
      const request = ++requestRef.current;
      setMessages([...earlier, question]);
      setSending(true);
      setError(null);

      try {
        const answer = await ask(base, historyFrom(earlier));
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
          {
            id: newId(),
            role: 'assistant',
            content: answer.reply,
            proposal,
            notice: answer.notice,
            ...(answer.review ? { review: answer.review } : {}),
          },
        ]);
        return true;
      } catch (err) {
        if (request !== requestRef.current) return false;
        // The message never got an answer: it leaves the thread and goes back to the composer.
        setMessages(current => current.filter(item => item.id !== question.id));
        const reason = (err as Error).message || 'ORBIT could not answer';
        const modelFailed = err instanceof OrbitRequestError && err.modelFailed;
        setFailure({ message: reason, modelProblem: modelFailed ? 'model' : HOURLY_LIMIT_REACHED.test(reason) ? 'limit' : null });
        return false;
      } finally {
        if (request === requestRef.current) setSending(false);
      }
    },
    [setError]
  );

  const send = useCallback(
    async (text: string): Promise<boolean> => {
      const message = text.trim();
      if (!message || sending || blockedReason) return false;
      if (message.length > MAX_EDITOR_MESSAGE_CHARS) {
        setError(`Messages to ORBIT are at most ${MAX_EDITOR_MESSAGE_CHARS} characters.`);
        return false;
      }
      return converse(message, (base, history) =>
        sendEditorMessage({ yaml: base, message, history, problems: problemsFrom(lintPricing2Yaml(base).diagnostics) })
      );
    },
    [sending, blockedReason, converse, sendEditorMessage, setError]
  );

  const suggest = useCallback(
    async (input: EditorSuggestionInput): Promise<boolean> => {
      if (sending) return false;
      const problem = suggestionBlockedReason(input.basis) ?? suggestionInputProblem(input);
      if (problem) {
        setError(problem);
        return false;
      }
      return converse(suggestionMessage(input), (base, history) =>
        suggestEditorPricing({
          basis: input.basis,
          // From scratch the pricing in the editor only tells the line endings to keep.
          ...(input.basis === 'document' || (base.trim() && !documentTooLarge(base)) ? { yaml: base } : {}),
          description: input.description.trim(),
          ...(input.strategy ? { strategy: input.strategy } : {}),
          ...(input.costs.trim() ? { costs: input.costs.trim() } : {}),
          history,
        })
      );
    },
    [sending, suggestionBlockedReason, converse, suggestEditorPricing, setError]
  );

  const reset = useCallback(() => {
    requestRef.current++;
    setMessages([]);
    setSending(false);
    setError(null);
  }, [setError]);

  const accept = useCallback(() => {
    if (!pending) return;
    if (visualChangesPending) {
      setError('Save or discard your changes in the visual editor first.');
      return;
    }
    const outcome = acceptProposal(valueRef.current, pending.proposal);
    setStatus(pending.messageId, outcome.status);
    if (outcome.status === 'accepted') setEditorValue(outcome.value);
  }, [pending, visualChangesPending, setStatus, setEditorValue, setError]);

  const reject = useCallback(() => {
    if (!pending) return;
    setStatus(pending.messageId, 'rejected');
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
    error: failure?.message ?? null,
    modelProblem: failure?.modelProblem ?? null,
    dismissError: useCallback(() => setError(null), [setError]),
    blockedReason,
    send,
    canSuggest,
    suggestionBlockedReason,
    suggest,
    reset,
    pending,
    accept,
    reject,
    undo,
    canUndo,
  };
}
