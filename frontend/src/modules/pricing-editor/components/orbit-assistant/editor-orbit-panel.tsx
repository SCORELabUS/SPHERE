import { useEffect, useRef, useState } from 'react';
import { MdAdd, MdAutoAwesome, MdClose } from 'react-icons/md';
import AiModelPicker from '../../../ai-models/components/ai-model-picker';
import AiModelSwitch from '../../../ai-models/components/ai-model-switch';
import { useFeatureModel } from '../../../ai-models/hooks/useAiModels';
import { ORBIT_FEATURE } from '../../../ai-models/utils/ai-models';
import HarveyChatInput from '../../../core/components/harvey-chat/harvey-chat-input';
import HarveyChatMessage from '../../../core/components/harvey-chat/harvey-chat-message';
import VoiceInputButton, { VoiceInputBar } from '../../../core/components/voice-input';
import { useDictation } from '../../../core/hooks/useDictation';
import { useVoiceSettings } from '../../../core/hooks/useVoiceSettings';
import BetaBadge from '../../../beta/components/beta-badge';
import { useBetaFeature } from '../../../beta/hooks/useBetaFeatures';
import OrbitAvatar from '../../../orbit/components/orbit-avatar';
import OrbitLogo from '../../../orbit/components/orbit-logo';
import { ORBIT_MARKDOWN_CLASSES } from '../../../orbit/utils/markdown';
import { useEditorOrbit } from '../../hooks/useEditorOrbit';
import { useEditorValue } from '../../hooks/useEditorValue';
import { usePricing2YamlLinter } from '../../hooks/usePricing2YamlLinter';
import type { EditorSuggestionInput } from '../../services/orbit-editor';
import OrbitPricingReviewCard from './orbit-pricing-review';
import OrbitProposalCard from './orbit-proposal-card';
import SuggestPricingForm from './suggest-pricing-form';

/** Starting points: they fill the message box, to be completed or sent as they are. */
const STARTERS = [
  { label: 'Add a plan', text: 'Add a plan called ' },
  { label: 'Add a feature', text: 'Add a feature called ' },
  { label: 'Add an add-on', text: 'Add an add-on called ' },
  { label: 'Order the features', text: 'Group the features that go together with tags and put them all in the recommended order.' },
  { label: 'Explain this pricing', text: 'Explain this pricing in a few sentences.' },
];

const PROBLEM_STARTERS = [
  { label: 'Explain the problems', text: 'Explain the problems the editor shows and how to fix them.' },
  { label: 'Fix the problems', text: 'Fix the problems the editor shows.' },
];

/**
 * ORBIT beside the pricing editor: a conversation about the document open in it.
 * It stays mounted once opened, so closing and reopening keeps the thread and
 * what was being typed.
 */
export default function EditorOrbitPanel() {
  const orbit = useEditorOrbit();
  const voiceBeta = useBetaFeature('orbit-voice-input');
  const voice = useVoiceSettings().enabled && voiceBeta;
  const { inUse: ownModel } = useFeatureModel(ORBIT_FEATURE);
  // What was asked last, to ask it again of another model.
  const lastRequestRef = useRef<{ text: string } | { suggestion: EditorSuggestionInput } | null>(null);
  const [mounted, setMounted] = useState(false);
  const [draft, setDraft] = useState('');
  // Suggest a pricing: whether its form shows, what was typed in it, and whether the request on its way is one.
  const [suggesting, setSuggesting] = useState(false);
  const [suggestion, setSuggestion] = useState<EditorSuggestionInput | null>(null);
  const [designing, setDesigning] = useState(false);
  const composerRef = useRef<HTMLDivElement>(null);
  const threadEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!orbit.open) return;
    setMounted(true);
    // After the panel shows, so the focus does not jump before it is laid out.
    const timer = setTimeout(() => composerRef.current?.querySelector('textarea')?.focus(), 60);
    return () => clearTimeout(timer);
  }, [orbit.open]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView?.({ block: 'end' });
  }, [orbit.messages.length, orbit.sending]);

  // What is dictated goes after what is typed, to review and send by hand.
  const dictation = useDictation({
    value: draft,
    onChange: setDraft,
    onDone: () => {
      const textarea = composerRef.current?.querySelector('textarea');
      textarea?.focus();
      setTimeout(() => textarea?.setSelectionRange(textarea.value.length, textarea.value.length), 0);
    },
    enabled: voice,
  });

  if (!orbit.enabled || !mounted) return null;

  const fill = (text: string) => {
    setDraft(text);
    const textarea = composerRef.current?.querySelector('textarea');
    if (!textarea) return;
    textarea.focus();
    // The caret goes after the text once React has written it.
    setTimeout(() => textarea.setSelectionRange(text.length, text.length), 0);
  };

  const openSuggestion = () => {
    // Starts from the pricing in the editor when there is one ORBIT can read.
    const documentReady = orbit.suggestionBlockedReason('document') === null;
    setSuggestion(current =>
      current
        ? { ...current, basis: current.basis === 'document' && !documentReady ? 'scratch' : current.basis }
        : { basis: documentReady ? 'document' : 'scratch', description: '', strategy: null, costs: '' }
    );
    setSuggesting(true);
  };

  const submitSuggestion = async (input: EditorSuggestionInput) => {
    lastRequestRef.current = { suggestion: input };
    // The thread shows while ORBIT works; the form comes back, as it was, if the request fails.
    setSuggesting(false);
    setDesigning(true);
    if (!(await orbit.suggest(input))) setSuggesting(true);
  };

  const send = async (text: string, again = false) => {
    lastRequestRef.current = { text };
    setDesigning(false);
    // Asked again, what was typed meanwhile stays.
    setDraft(current => (again && current !== text ? current : ''));
    // A message that did not reach ORBIT goes back to the box, to try again.
    if (!(await orbit.send(text))) setDraft(current => current || text);
  };

  const askAgain = () => {
    const last = lastRequestRef.current;
    if (!last) return;
    void ('text' in last ? send(last.text, true) : submitSuggestion(last.suggestion));
  };

  return (
    <aside
      aria-label="ORBIT in the editor"
      hidden={!orbit.open}
      // Beside the editor from md up. Narrower, it covers the editor, and while a proposal waits it keeps to the
      // lower part so the diff shows above it.
      className={`absolute inset-0 z-40 flex min-h-0 w-full shrink-0 flex-col border-tp-hairline bg-tp-canvas md:static md:z-auto md:w-[380px] md:border-l ${
        orbit.pending ? 'max-md:top-[45%] max-md:border-t max-md:shadow-elevation-4' : ''
      }`}
    >
      <header className="flex items-center justify-between gap-2 border-b border-tp-hairline bg-tp-surface px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <OrbitAvatar size="md" busy={orbit.sending} />
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 font-display text-sm font-normal text-tp-ink">
              ORBIT
              <BetaBadge />
            </h2>
            <p className="truncate text-[11px] text-tp-steel">
              {orbit.sending ? 'Working on it…' : 'Proposes changes to this pricing'}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {orbit.canSuggest ? (
            <PanelButton label="Suggest a pricing" onClick={() => (suggesting ? setSuggesting(false) : openSuggestion())} pressed={suggesting}>
              <MdAutoAwesome size={16} />
            </PanelButton>
          ) : null}
          <PanelButton label="New conversation" onClick={orbit.reset} disabled={orbit.messages.length === 0 && !orbit.sending}>
            <MdAdd size={17} />
          </PanelButton>
          <PanelButton label="Close ORBIT" onClick={() => orbit.setOpen(false)}>
            <MdClose size={17} />
          </PanelButton>
        </div>
      </header>

      {orbit.availability === 'unavailable' ? (
        <div className="border-b border-tp-severity-warning-border bg-tp-severity-warning-bg px-3.5 py-2 text-[12px] text-tp-ink-tint">
          ORBIT is not available on this server right now.
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-4" aria-live="polite">
        {suggesting && suggestion ? (
          <SuggestPricingForm
            draft={suggestion}
            onDraftChange={update => setSuggestion(current => (current ? update(current) : current))}
            onSubmit={input => void submitSuggestion(input)}
            onClose={() => setSuggesting(false)}
          />
        ) : orbit.messages.length === 0 && !orbit.sending ? (
          <Welcome
            onPick={fill}
            disabled={orbit.blockedReason !== null}
            onSuggest={orbit.canSuggest ? openSuggestion : undefined}
            suggestDisabled={orbit.suggestionBlockedReason('scratch') !== null}
          />
        ) : (
          <div className="flex flex-col gap-4">
            {orbit.messages.map(message => (
              <HarveyChatMessage
                key={message.id}
                message={{ id: message.id, role: message.role, content: message.content, createdAt: '' }}
                assistantName="ORBIT"
                assistantInitial={<OrbitLogo className="h-[18px] w-[18px]" />}
                contentClassName={ORBIT_MARKDOWN_CLASSES}
              >
                {message.role === 'assistant' && (message.proposal || message.notice) ? (
                  <OrbitProposalCard
                    message={message}
                    onAccept={orbit.accept}
                    onReject={orbit.reject}
                    onUndo={() => orbit.undo(message.id)}
                    canUndo={orbit.canUndo(message.id)}
                  />
                ) : null}
                {message.role === 'assistant' && message.review ? <OrbitPricingReviewCard review={message.review} /> : null}
              </HarveyChatMessage>
            ))}
            {orbit.sending ? (
              <div role="status" className="flex items-center gap-2 text-[12px] text-tp-steel">
                <OrbitAvatar size="sm" busy />
                {designing ? 'Designing a pricing with the method…' : 'Reading the pricing…'}
              </div>
            ) : null}
          </div>
        )}
        <div ref={threadEndRef} />
      </div>

      {orbit.error ? (
        <div role="alert" className="flex items-start gap-2 border-t border-tp-severity-error-border bg-tp-severity-error-bg px-3.5 py-2 text-[12px] text-tp-ink-tint">
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            {orbit.error}
            {orbit.modelProblem ? <AiModelSwitch feature={ORBIT_FEATURE} failed={orbit.modelProblem === 'model'} onSwitched={askAgain} /> : null}
          </div>
          <button
            type="button"
            onClick={orbit.dismissError}
            aria-label="Dismiss"
            className="cursor-pointer rounded p-0.5 text-tp-steel transition-colors hover:bg-tp-hairline-soft hover:text-tp-ink"
          >
            <MdClose size={14} />
          </button>
        </div>
      ) : null}

      <div ref={composerRef}>
        {orbit.blockedReason && orbit.availability !== 'unavailable' ? (
          <p className="border-t border-tp-hairline px-3.5 pt-2 text-[11px] text-tp-steel">{orbit.blockedReason}</p>
        ) : null}
        <HarveyChatInput
          value={draft}
          onChange={setDraft}
          onSend={text => void send(text)}
          disabled={orbit.blockedReason !== null}
          // While dictating, the box shows what is heard: it is not edited or sent until the text is in.
          busy={orbit.sending || dictation.active}
          readOnly={dictation.active}
          showHint={false}
          below={<AiModelPicker feature={ORBIT_FEATURE} disabled={orbit.sending} className="mt-1" />}
          placeholder={orbit.sending ? 'ORBIT is answering. You can type your next message…' : 'Ask ORBIT to change or explain this pricing…'}
          disabledPlaceholder={orbit.availability === 'unavailable' ? 'ORBIT is not available right now' : 'ORBIT cannot read this pricing yet'}
          trailing={voice ? <VoiceInputButton voice={dictation.voice} disabled={orbit.blockedReason !== null} /> : null}
          footer={voice ? <VoiceInputBar voice={dictation.voice} badge={<BetaBadge />} /> : null}
        />
        <p className="-mt-1.5 px-3.5 pb-2.5 text-[10px] leading-snug text-tp-muted">
          ORBIT only proposes: nothing changes until you accept.{' '}
          {ownModel ? 'It answers with your own model, outside your hourly ORBIT limit.' : 'Each message counts toward your ORBIT limit.'}
        </p>
      </div>
    </aside>
  );
}

function Welcome({
  onPick,
  disabled,
  onSuggest,
  suggestDisabled,
}: {
  onPick: (text: string) => void;
  disabled: boolean;
  onSuggest?: () => void;
  suggestDisabled: boolean;
}) {
  const { editorValue, preferences } = useEditorValue();
  // Linted again only while this shows, to offer the problem starters when there are problems.
  const lint = usePricing2YamlLinter(editorValue, preferences);
  const starters = lint.errors + lint.warnings > 0 ? [...PROBLEM_STARTERS, ...STARTERS] : STARTERS;

  return (
    <div className="flex flex-col items-center gap-3 px-2 pt-6 text-center">
      <OrbitAvatar size="lg" />
      <div>
        <p className="font-display text-base text-tp-ink">Work on this pricing with ORBIT</p>
        <p className="mt-1 text-[12px] leading-relaxed text-tp-steel">
          Ask for a change, such as a new plan or a different price, or why the editor shows a problem. Changes show as a diff you accept or reject.
        </p>
      </div>
      {onSuggest ? (
        <button
          type="button"
          onClick={onSuggest}
          disabled={suggestDisabled}
          className="flex w-full cursor-pointer items-start gap-2.5 rounded-xl border border-tp-primary/30 bg-tp-surface px-3 py-2.5 text-left transition-colors hover:border-tp-primary/60 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <MdAutoAwesome className="mt-0.5 h-4 w-4 shrink-0 text-tp-primary" aria-hidden />
          <span className="min-w-0">
            <span className="flex items-center gap-2 text-[12px] font-semibold text-tp-ink">
              Suggest a pricing
              <BetaBadge />
            </span>
            <span className="mt-0.5 block text-[11px] leading-snug text-tp-steel">
              Describe your product: ORBIT suggests plans, features, limits, add-ons and prices, or what to change in this pricing.
            </span>
          </span>
        </button>
      ) : null}
      <div className="flex flex-wrap justify-center gap-1.5">
        {starters.map(starter => (
          <button
            key={starter.label}
            type="button"
            onClick={() => onPick(starter.text)}
            disabled={disabled}
            className="cursor-pointer rounded-full border border-tp-hairline-strong bg-tp-canvas px-3 py-1 text-[12px] text-tp-ink transition-colors hover:border-tp-primary/40 hover:bg-tp-surface disabled:cursor-not-allowed disabled:opacity-50"
          >
            {starter.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function PanelButton({
  label,
  onClick,
  disabled,
  pressed,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition-colors hover:bg-tp-hairline-soft hover:text-tp-ink disabled:cursor-not-allowed disabled:opacity-40 ${
        pressed ? 'bg-tp-hairline-soft text-tp-primary' : 'text-tp-steel'
      }`}
    >
      {children}
    </button>
  );
}
