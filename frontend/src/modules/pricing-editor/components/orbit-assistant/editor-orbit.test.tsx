import { useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrbitEditorReply, OrbitPricingReview, OrbitSuggestionReply } from '../../../orbit/types/orbit';
import { DEFAULT_EDITOR_PREFERENCES } from '../../hooks/useEditorPreferences';
import { AiModelsContext } from '../../../ai-models/contexts/aiModelsContext';
import { OrbitRequestError } from '../../../orbit/utils/errors';
import { ALPHA, BETA, features, settings, uses } from '../../../../../test/fake-ai-models';

// Stable across renders, as the real hooks are.
const state = vi.hoisted(() => ({
  authUser: { isAuthenticated: true } as { isAuthenticated: boolean },
  beta: true,
  // Suggest a pricing has its own beta entry: off unless a test turns it on.
  suggestions: false,
  // So does voice input, on unless a test turns it off.
  voice: true,
  // Whether a dictation is writing into the message box.
  dictating: false,
  orbit: {
    getStatus: (() => Promise.resolve({ available: true })) as () => Promise<{ available: boolean }>,
    sendEditorMessage: (() => Promise.resolve({ reply: '', proposal: null, notice: null })) as (input: unknown) => Promise<unknown>,
    suggestEditorPricing: (() => Promise.resolve({ reply: '', proposal: null, notice: null, review: { before: null, after: null } })) as (
      input: unknown
    ) => Promise<unknown>,
  },
}));
vi.mock('../../../auth/hooks/useAuth', () => ({ useAuth: () => ({ authUser: state.authUser }) }));
vi.mock('../../../beta/hooks/useBetaFeatures', () => ({
  useBetaFeature: (feature: string) =>
    feature === 'orbit-pricing-suggestions' ? state.suggestions : feature === 'orbit-voice-input' ? state.beta && state.voice : state.beta,
}));
vi.mock('../../../orbit/api/orbitApi', () => ({ useOrbitApi: () => state.orbit }));
vi.mock('../../../core/hooks/useTheme', () => ({ useMode: () => ({ mode: 'light' }) }));
vi.mock('../../../orbit/components/orbit-avatar', () => ({ default: () => null }));
vi.mock('../../../orbit/components/orbit-logo', () => ({ default: () => null }));
vi.mock('@monaco-editor/react', () => ({ DiffEditor: function DiffEditor() { return null; } }));
// The bubbles and the message box, without their animations.
vi.mock('../../../core/components/harvey-chat/harvey-chat-message', () => ({
  default: ({ message, children }: { message: { role: string; content: string }; children?: React.ReactNode }) => (
    <div data-role={message.role}>
      <p>{message.content}</p>
      {children}
    </div>
  ),
}));
vi.mock('../../../core/components/harvey-chat/harvey-chat-input', () => ({
  default: (props: {
    value: string;
    onChange: (v: string) => void;
    onSend: (v: string) => void;
    disabled?: boolean;
    busy?: boolean;
    readOnly?: boolean;
    trailing?: React.ReactNode;
    footer?: React.ReactNode;
  }) => (
    <div data-composer>
      <textarea
        value={props.value}
        disabled={props.disabled}
        readOnly={props.readOnly}
        onChange={event => props.onChange(event.target.value)}
      />
      {props.trailing}
      <button type="button" className="cursor-pointer" disabled={props.disabled || props.busy} onClick={() => props.onSend(props.value)}>
        Send
      </button>
      <div data-footer>{props.footer}</div>
    </div>
  ),
}));

// Dictation, which hears one sentence when the microphone is clicked; it is tested on its own in core.
vi.mock('../../../core/hooks/useDictation', async () => {
  const { appendTranscript } = await import('../../../core/utils/voice-input');
  return {
    useDictation: (options: { value: string; onChange: (value: string) => void; onDone?: () => void }) => ({
      active: state.dictating,
      voice: {
        start: () => {
          options.onChange(appendTranscript(options.value, 'añade un plan PRO a 19,99'));
          options.onDone?.();
        },
      },
    }),
  };
});
vi.mock('../../../core/components/voice-input', () => ({
  default: (props: { voice: { start: () => void }; disabled?: boolean }) => (
    <button type="button" className="cursor-pointer" aria-label="Dictate a message" disabled={props.disabled} onClick={props.voice.start} />
  ),
  VoiceInputBar: (props: { badge?: React.ReactNode }) => <div data-voice-bar>{props.badge}</div>,
}));

// The components reach for window, which the node environment lacks.
vi.stubGlobal('window', new EventTarget());

const { DiffEditor } = await import('@monaco-editor/react');
const { EditorValueContext } = await import('../../contexts/editorValueContext');
const { saveVoiceSettings } = await import('../../../core/utils/voice-settings');
const { EditorOrbitButton, EditorOrbitPanel, EditorOrbitProvider, OrbitButtonSpace, OrbitProposalReview, alertsClearOfOrbit } = await import('./index');

type Node = ReactTestRenderer['root'];
const textOf = (node: Node): string => node.children.map(child => (typeof child === 'string' ? child : textOf(child))).join('');
const buttons = (root: Node, label: string) => root.findAll(node => node.type === 'button' && textOf(node).trim() === label);
const button = (root: Node, label: string) => {
  const found = buttons(root, label);
  expect(found, `button "${label}"`).toHaveLength(1);
  return found[0];
};
/** ORBIT's floating button, found by what it says to a screen reader: it shows only its logo. */
const bubbles = (root: Node) =>
  root.findAll(node => node.type === 'button' && String(node.props['aria-label'] ?? '').startsWith('Open ORBIT'));
const spaces = (root: Node) => root.findAll(node => node.type === 'div' && node.props['data-orbit-button-space'] !== undefined);

const PRICING = `saasName: Petclinic
syntaxVersion: "3.1"
version: "1.0"
createdAt: "2025-09-19"
currency: EUR
plans:
  BASIC:
    price: 0
`;
const WITH_PRO = `${PRICING}  PRO:
    price: 19.99
`;

const editor = { value: '', set: (() => {}) as (value: string) => void };

function Harness({ initial, mode = 'code', dirty = false }: { initial: string; mode?: 'code' | 'visual'; dirty?: boolean }) {
  const [editorValue, setEditorValue] = useState(initial);
  editor.value = editorValue;
  editor.set = setEditorValue;
  const noop = () => {};
  return (
    <EditorValueContext.Provider
      value={{
        editorValue,
        setEditorValue,
        preferences: DEFAULT_EDITOR_PREFERENCES,
        setEditorPreference: noop,
        editorMode: mode,
        setEditorMode: noop,
        isDirty: dirty,
        setIsDirty: noop,
        pendingVisualDraft: null,
        setPendingVisualDraft: noop,
        saveDraft: noop,
        sourcePricing: null,
        setSourcePricing: noop,
      }}
    >
      <EditorOrbitProvider>
        <EditorOrbitButton />
        <EditorOrbitPanel />
        <OrbitProposalReview />
        <OrbitButtonSpace />
      </EditorOrbitProvider>
    </EditorValueContext.Provider>
  );
}

async function renderEditor(props: { initial?: string; mode?: 'code' | 'visual'; dirty?: boolean } = {}) {
  let view: ReactTestRenderer;
  await act(async () => {
    view = create(<Harness initial={props.initial ?? PRICING} mode={props.mode} dirty={props.dirty} />);
  });
  return view!.root;
}

async function openPanel(root: Node) {
  await act(async () => {
    const found = bubbles(root);
    expect(found, 'ORBIT\'s button').toHaveLength(1);
    found[0].props.onClick();
  });
}

async function ask(root: Node, text: string) {
  await act(async () => {
    root.findByType('textarea').props.onChange({ target: { value: text } });
  });
  await act(async () => {
    await button(root, 'Send').props.onClick();
  });
}

const replyWith = (answer: OrbitEditorReply) => vi.fn(async () => answer);
const proposalStatus = (root: Node) => root.findAll(node => node.props['data-proposal-status'] !== undefined).map(node => node.props['data-proposal-status']);

afterEach(() => {
  state.authUser = { isAuthenticated: true };
  state.beta = true;
  state.suggestions = false;
  state.voice = true;
  state.dictating = false;
  saveVoiceSettings({ enabled: true });
  state.orbit.getStatus = () => Promise.resolve({ available: true });
});

describe('ORBIT in the pricing editor', () => {
  it('shows nothing without the beta feature or a session', async () => {
    state.beta = false;
    const withoutBeta = await renderEditor();
    expect(withoutBeta.findAllByType('button')).toHaveLength(0);
    expect(spaces(withoutBeta)).toHaveLength(0);
    state.beta = true;
    state.authUser = { isAuthenticated: false };
    expect((await renderEditor()).findAllByType('button')).toHaveLength(0);
  });

  it('opens from a floating button that never covers the panel, and leaves room to scroll past it', async () => {
    state.orbit.sendEditorMessage = replyWith({ reply: 'Added PRO.', proposal: { yaml: WITH_PRO, changes: 1 }, notice: null });
    const root = await renderEditor();
    // In the bottom-right corner, as on every other page, with blank space under the preview.
    expect(bubbles(root).map(node => node.props['aria-label'])).toEqual(['Open ORBIT']);
    expect(root.findAll(node => node.type === 'div' && String(node.props.className).includes('fixed bottom-6 right-6'))).toHaveLength(1);
    expect(spaces(root)).toHaveLength(1);
    expect(spaces(root)[0].props['aria-hidden']).toBe('true');

    // It steps aside while the panel is open, so it never covers the message box.
    await openPanel(root);
    expect(bubbles(root)).toHaveLength(0);
    expect(root.findAllByType('textarea')).toHaveLength(1);

    // Closed with a proposal left to review, the button says so, and the diff stays over the editor.
    await ask(root, 'Add a PRO plan');
    await act(async () => root.find(node => node.type === 'button' && node.props['aria-label'] === 'Close ORBIT').props.onClick());
    expect(bubbles(root).map(node => node.props['aria-label'])).toEqual(['Open ORBIT: a proposal waits for your review']);
    expect(root.findAllByType(DiffEditor)).toHaveLength(1);
    expect(bubbles(root)[0].props.className).toContain('cursor-pointer');
  });

  it('offers another model when the user\'s does not answer, and asks it the same once picked', async () => {
    const assign = vi.fn<(draft: unknown) => Promise<void>>(async () => undefined);
    const models = {
      enabled: true,
      settings: settings({ providers: [ALPHA, BETA], features: features({ orbit: uses(ALPHA) }) }),
      loadError: null,
      switching: null,
      assign,
      apply: () => undefined,
      reload: async () => undefined,
    };
    const sendEditorMessage = vi.fn<(input: unknown) => Promise<OrbitEditorReply>>(async () => {
      if (assign.mock.calls.length === 0) {
        throw new OrbitRequestError('Your model "Alpha" did not answer: the provider rejected the API key.', 'AI_MODEL_FAILED');
      }
      return { reply: 'From Beta', proposal: null, notice: null };
    });
    state.orbit.sendEditorMessage = sendEditorMessage;
    let view: ReactTestRenderer;
    await act(async () => {
      view = create(
        <AiModelsContext.Provider value={models}>
          <Harness initial={PRICING} />
        </AiModelsContext.Provider>
      );
    });
    const root = view!.root;
    await openPanel(root);
    expect(textOf(root)).toContain('outside your hourly ORBIT limit');
    await ask(root, 'Explain it');
    expect(textOf(root)).toContain('the provider rejected the API key');
    expect(sendEditorMessage).toHaveBeenCalledTimes(1);

    await act(async () => void (await button(root, 'Beta · openai/gpt-oss-120b').props.onClick()));
    expect(assign).toHaveBeenCalledWith({ feature: 'sphere/orbit', providerId: 'beta', model: 'openai/gpt-oss-120b' });
    expect(sendEditorMessage).toHaveBeenCalledTimes(2);
    expect(sendEditorMessage.mock.calls[1]).toMatchObject([{ message: 'Explain it' }]);
    expect(textOf(root)).toContain('From Beta');
    expect(root.findByType('textarea').props.value).toBe('');
  });

  it('keeps the editor\'s alerts clear of the button and of the open panel', () => {
    expect(alertsClearOfOrbit({ enabled: false, open: false })).toBe('');
    expect(alertsClearOfOrbit({ enabled: true, open: false })).toBe('pb-24');
    expect(alertsClearOfOrbit({ enabled: true, open: true })).toBe('md:right-[380px]');
  });

  it('sends the document, the message and the problems, and asks for the status once', async () => {
    const getStatus = vi.fn(async () => ({ available: true }));
    const sendEditorMessage = replyWith({ reply: 'BASIC is free.', proposal: null, notice: null });
    Object.assign(state.orbit, { getStatus, sendEditorMessage });
    const broken = PRICING.replace('price: 0', 'price: free');
    const root = await renderEditor({ initial: broken });
    await openPanel(root);
    await ask(root, 'Why does the editor complain?');

    expect(getStatus).toHaveBeenCalledTimes(1);
    expect(sendEditorMessage).toHaveBeenCalledTimes(1);
    const input = (sendEditorMessage.mock.calls[0] as unknown[])[0] as Record<string, any>;
    expect(input.yaml).toBe(broken);
    expect(input.message).toBe('Why does the editor complain?');
    expect(input.history).toEqual([]);
    expect(input.problems.length).toBeGreaterThan(0);
    expect(input.problems[0]).toEqual({ line: expect.any(Number), severity: 'error', message: expect.any(String) });
    expect(root.findAll(node => node.props['data-role'] === 'assistant').map(textOf)).toEqual(['BASIC is free.']);
    // An answer without a change opens no review.
    expect(root.findAllByType(DiffEditor)).toHaveLength(0);

    for (const clickable of root.findAllByType('button')) expect(clickable.props.className).toContain('cursor-pointer');
  });

  it('writes what is dictated into the message box, to review and send by hand', async () => {
    const sendEditorMessage = replyWith({ reply: 'Added PRO.', proposal: null, notice: null });
    state.orbit.sendEditorMessage = sendEditorMessage;
    const root = await renderEditor();
    await openPanel(root);
    await act(async () => {
      root.findByType('textarea').props.onChange({ target: { value: 'Hola,' } });
    });

    const dictate = root.find(node => node.type === 'button' && node.props['aria-label'] === 'Dictate a message');
    await act(async () => dictate.props.onClick());

    expect(root.findByType('textarea').props.value).toBe('Hola, añade un plan PRO a 19,99');
    expect(sendEditorMessage).not.toHaveBeenCalled();
    await act(async () => {
      await button(root, 'Send').props.onClick();
    });
    expect(sendEditorMessage).toHaveBeenCalledTimes(1);
    expect(((sendEditorMessage.mock.calls[0] as unknown[])[0] as { message: string }).message).toBe('Hola, añade un plan PRO a 19,99');
    // The dictation's bar sits inside the box, under the text.
    const footer = root.find(node => node.props['data-footer'] !== undefined);
    expect(footer.findAll(node => node.props['data-voice-bar'] !== undefined)).toHaveLength(1);
  });

  it('neither lets the box be edited nor sent while it is being dictated', async () => {
    state.dictating = true;
    const root = await renderEditor();
    await openPanel(root);

    expect(root.findByType('textarea').props.readOnly).toBe(true);
    expect(button(root, 'Send').props.disabled).toBe(true);
  });

  it.each([
    ['without its beta feature', () => (state.voice = false)],
    ['when voice input is turned off in this browser', () => saveVoiceSettings({ enabled: false })],
  ])('offers no microphone %s', async (_when, turnOff) => {
    turnOff();
    const root = await renderEditor();
    await openPanel(root);

    expect(root.findAll(node => node.type === 'button' && node.props['aria-label'] === 'Dictate a message')).toHaveLength(0);
    expect(root.findAll(node => node.props['data-voice-bar'] !== undefined)).toHaveLength(0);
  });

  it('shows a proposal as a diff and only changes the editor when it is accepted', async () => {
    state.orbit.sendEditorMessage = replyWith({ reply: 'Added PRO.', proposal: { yaml: WITH_PRO, changes: 1 }, notice: null });
    const root = await renderEditor();
    await openPanel(root);
    await ask(root, 'Add a PRO plan at 19.99');

    const diff = root.findByType(DiffEditor);
    expect(diff.props).toMatchObject({ original: PRICING, modified: WITH_PRO, language: 'yaml' });
    expect(diff.props.options).toMatchObject({ readOnly: true, originalEditable: false });
    expect(editor.value).toBe(PRICING);
    expect(proposalStatus(root)).toEqual(['pending']);
    // The diff stays until the proposal is accepted or rejected: nothing hides it in between.
    expect(buttons(root, 'Review')).toHaveLength(0);
    expect(buttons(root, 'Later')).toHaveLength(0);
    await act(async () => {
      window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
    });
    expect(root.findAllByType(DiffEditor)).toHaveLength(1);

    // Accept in the review: the editor takes the proposal and the review closes.
    const accepts = buttons(root, 'Accept');
    expect(accepts).toHaveLength(2);
    await act(async () => accepts[1].props.onClick());
    expect(editor.value).toBe(WITH_PRO);
    expect(root.findAllByType(DiffEditor)).toHaveLength(0);
    expect(proposalStatus(root)).toEqual(['accepted']);

    // Undo puts the document back while the editor still holds the proposal.
    await act(async () => button(root, 'Undo').props.onClick());
    expect(editor.value).toBe(PRICING);
    expect(proposalStatus(root)).toEqual(['undone']);
    expect(buttons(root, 'Undo')).toHaveLength(0);
  });

  it('below md, keeps the panel to the lower part while a proposal waits, with the diff above it', async () => {
    state.orbit.sendEditorMessage = replyWith({ reply: 'Added PRO.', proposal: { yaml: WITH_PRO, changes: 1 }, notice: null });
    const root = await renderEditor();
    await openPanel(root);
    const panel = () => root.find(node => node.type === 'aside' && node.props['aria-label'] === 'ORBIT in the editor');
    const diff = () => root.find(node => node.type === 'section' && node.props['aria-label'] === "Review ORBIT's proposed change");
    // Beside the editor from md; below it, over the whole editor while nothing waits.
    expect(panel().props.className).toContain('md:w-[380px]');
    expect(panel().props.className).not.toContain('max-md:top-[45%]');

    await ask(root, 'Add a PRO plan');
    expect(panel().props.className).toContain('max-md:top-[45%]');
    expect(diff().props.className).toContain('max-md:bottom-[55%]');

    // With the panel closed, the diff takes the whole editor; once decided, the panel takes it all again.
    await act(async () => root.find(node => node.type === 'button' && node.props['aria-label'] === 'Close ORBIT').props.onClick());
    expect(diff().props.className).not.toContain('max-md:bottom-[55%]');
    await openPanel(root);
    await act(async () => buttons(root, 'Reject')[0].props.onClick());
    expect(root.findAllByType(DiffEditor)).toHaveLength(0);
    expect(panel().props.className).not.toContain('max-md:top-[45%]');
  });

  it('leaves the editor as it is when the proposal is rejected, and tells ORBIT in the next message', async () => {
    const sendEditorMessage = vi
      .fn()
      .mockResolvedValueOnce({ reply: 'Added PRO.', proposal: { yaml: WITH_PRO, changes: 1 }, notice: 'The document still does not pass validation: x' })
      .mockResolvedValueOnce({ reply: 'Fine.', proposal: null, notice: null });
    state.orbit.sendEditorMessage = sendEditorMessage;
    const root = await renderEditor();
    await openPanel(root);
    await ask(root, 'Add a PRO plan');

    expect(textOf(root)).toContain('The document still does not pass validation: x');
    // In the card this time; the review has the same button.
    expect(buttons(root, 'Reject')).toHaveLength(2);
    await act(async () => buttons(root, 'Reject')[0].props.onClick());
    expect(editor.value).toBe(PRICING);
    expect(proposalStatus(root)).toEqual(['rejected']);

    await ask(root, 'Never mind');
    expect(sendEditorMessage.mock.calls[1][0].history).toEqual([
      { role: 'user', content: 'Add a PRO plan' },
      { role: 'assistant', content: 'Added PRO.\n\n(The user rejected this change.)' },
    ]);
  });

  it('never applies a proposal to a document that changed after ORBIT read it', async () => {
    state.orbit.sendEditorMessage = replyWith({ reply: 'Added PRO.', proposal: { yaml: WITH_PRO, changes: 1 }, notice: null });
    const root = await renderEditor();
    await openPanel(root);
    await ask(root, 'Add a PRO plan');

    const typed = `${PRICING}# my note\n`;
    await act(async () => editor.set(typed));
    expect(proposalStatus(root)).toEqual(['stale']);
    expect(root.findAllByType(DiffEditor)).toHaveLength(0);
    expect(buttons(root, 'Accept')).toHaveLength(0);
    expect(editor.value).toBe(typed);
  });

  it('marks an unreviewed proposal as not applied when another message is sent', async () => {
    const sendEditorMessage = vi
      .fn()
      .mockResolvedValueOnce({ reply: 'Added PRO.', proposal: { yaml: WITH_PRO, changes: 1 }, notice: null })
      .mockResolvedValueOnce({ reply: 'OK.', proposal: null, notice: null });
    state.orbit.sendEditorMessage = sendEditorMessage;
    const root = await renderEditor();
    await openPanel(root);
    await ask(root, 'Add a PRO plan');
    await ask(root, 'Actually, explain the pricing');

    expect(proposalStatus(root)).toEqual(['skipped']);
    expect(root.findAllByType(DiffEditor)).toHaveLength(0);
    expect(sendEditorMessage.mock.calls[1][0].yaml).toBe(PRICING);
    expect(sendEditorMessage.mock.calls[1][0].history[1].content).toBe('Added PRO.\n\n(The user has not applied this change.)');
  });

  it('puts a message that did not reach ORBIT back in the box, with the reason', async () => {
    state.orbit.sendEditorMessage = vi.fn(async () => {
      throw new Error('TOO MANY REQUESTS: You have sent 10 messages to ORBIT in the last hour.');
    });
    const root = await renderEditor();
    await openPanel(root);
    await ask(root, 'Add a PRO plan');

    expect(root.findByType('textarea').props.value).toBe('Add a PRO plan');
    expect(root.findAll(node => node.props['data-role'] === 'user')).toHaveLength(0);
    expect(textOf(root.findByProps({ role: 'alert' }))).toContain('10 messages to ORBIT in the last hour');
  });

  it('waits for unsaved visual changes, and says so', async () => {
    const sendEditorMessage = vi.fn();
    state.orbit.sendEditorMessage = sendEditorMessage;
    const root = await renderEditor({ mode: 'visual', dirty: true });
    await openPanel(root);

    expect(textOf(root)).toContain('Save or discard your changes in the visual editor first.');
    expect(root.findByType('textarea').props.disabled).toBe(true);
    await ask(root, 'Add a PRO plan');
    expect(sendEditorMessage).not.toHaveBeenCalled();
  });

  it('says when ORBIT is not configured on the server', async () => {
    state.orbit.getStatus = async () => ({ available: false });
    const root = await renderEditor();
    await openPanel(root);
    expect(textOf(root)).toContain('ORBIT is not available on this server right now.');
    expect(root.findByType('textarea').props.disabled).toBe(true);
  });
});

const review = (statuses: Record<string, OrbitPricingReview['checks'][number]['status']>, findings: Record<string, string> = {}): OrbitPricingReview => ({
  plans: [
    { name: 'BASIC', price: 0, unit: 'month' },
    { name: 'PRO', price: 19.99, unit: 'month' },
  ],
  addOns: [],
  commonFeatures: [],
  keyFeatures: [],
  growingLimits: [],
  unreachableFeatures: [],
  configurationSpace: { size: 2, exact: true },
  checks: Object.entries(statuses).map(([id, status]) => ({
    id,
    title: `Check ${id}`,
    status,
    findings: findings[id] ? [{ severity: 'suggestion' as const, message: findings[id] }] : [],
  })),
});

const suggestion = (answer: Partial<OrbitSuggestionReply> = {}): OrbitSuggestionReply => ({
  reply: 'Two plans: BASIC is free and PRO adds the reports.',
  proposal: { yaml: WITH_PRO, changes: 1 },
  notice: null,
  review: {
    before: review({ 'plan-structure': 'warn', billing: 'tip' }),
    after: review({ 'plan-structure': 'tip', 'tier-inclusion': 'skip', billing: 'tip' }, { billing: 'Offer annual billing.' }),
  },
  ...answer,
});

const field = (root: Node, name: string) => root.find(node => (node.type === 'textarea' || node.type === 'input' || node.type === 'select') && node.props.name === name && node.props.type !== 'radio');
const basisOption = (root: Node, value: string) => root.find(node => node.type === 'input' && node.props.type === 'radio' && node.props.value === value);
/** The welcome's Suggest a pricing, found by how its text starts: it also has a badge and a line of help. */
const welcomeSuggest = (root: Node) =>
  root.findAll(node => node.type === 'button' && node.props['aria-label'] === undefined && textOf(node).startsWith('Suggest a pricing'));
const suggestForm = (root: Node) => root.findAll(node => node.type === 'form' && node.props['aria-label'] === 'Suggest a pricing');

async function fillSuggestion(root: Node, values: { description?: string; basis?: string; strategy?: string; costs?: string }) {
  await act(async () => {
    if (values.description !== undefined) field(root, 'description').props.onChange({ target: { value: values.description } });
  });
  await act(async () => {
    if (values.basis) basisOption(root, values.basis).props.onChange();
    if (values.strategy !== undefined) field(root, 'strategy').props.onChange({ target: { value: values.strategy } });
    if (values.costs !== undefined) field(root, 'costs').props.onChange({ target: { value: values.costs } });
  });
}

async function submitSuggestion(root: Node) {
  await act(async () => {
    suggestForm(root)[0].props.onSubmit({ preventDefault: () => {} });
  });
}

describe('Suggest a pricing in the editor', () => {
  it('is only offered with its beta feature', async () => {
    const root = await renderEditor();
    await openPanel(root);
    expect(welcomeSuggest(root)).toHaveLength(0);
    expect(root.findAll(node => node.type === 'button' && node.props['aria-label'] === 'Suggest a pricing')).toHaveLength(0);
  });

  it('sends the description, the strategy and the costs, and shows the proposal with the method\'s checks', async () => {
    state.suggestions = true;
    const suggestEditorPricing = vi.fn(async () => suggestion());
    state.orbit.suggestEditorPricing = suggestEditorPricing;
    const root = await renderEditor();
    await openPanel(root);

    // From the welcome; it starts from the pricing in the editor.
    await act(async () => welcomeSuggest(root)[0].props.onClick());
    expect(suggestForm(root)).toHaveLength(1);
    expect(basisOption(root, 'document').props.checked).toBe(true);

    // Nothing goes without a description.
    await submitSuggestion(root);
    expect(suggestEditorPricing).not.toHaveBeenCalled();
    expect(textOf(root)).toContain('Describe your product first.');

    await fillSuggestion(root, { description: '  A clinic app for vets, without a mobile app.  ', strategy: 'penetration', costs: '20 €/month' });
    await submitSuggestion(root);

    expect(suggestEditorPricing).toHaveBeenCalledTimes(1);
    expect((suggestEditorPricing.mock.calls[0] as unknown[])[0]).toEqual({
      basis: 'document',
      yaml: PRICING,
      description: 'A clinic app for vets, without a mobile app.',
      strategy: 'penetration',
      costs: '20 €/month',
      history: [],
    });
    // The form gives way to the conversation.
    expect(suggestForm(root)).toHaveLength(0);
    const asked = textOf(root.find(node => node.props['data-role'] === 'user'));
    expect(asked).toContain('Suggest how to change this pricing for my product.');
    expect(asked).toContain('Pricing strategy: penetration.');
    expect(textOf(root)).toContain('Suggested pricing');

    // The checks of the proposal, worst first, with what changed since the pricing in the editor.
    const card = root.find(node => node.props['data-orbit-review'] !== undefined);
    expect(card.props.open).toBe(false);
    expect(textOf(card)).toContain('2 tips');
    expect(textOf(card)).toContain('2 plans · 0 add-ons · 2 possible subscriptions');
    expect(card.findAll(node => node.props['data-check'] !== undefined).map(node => [node.props['data-check'], node.props['data-status']])).toEqual([
      ['plan-structure', 'tip'],
      ['billing', 'tip'],
    ]);
    expect(textOf(card)).toContain('(was: warning)');
    expect(textOf(card)).toContain('Offer annual billing.');

    // Reviewed and accepted like any proposal.
    expect(root.findByType(DiffEditor).props).toMatchObject({ original: PRICING, modified: WITH_PRO });
    await act(async () => buttons(root, 'Accept')[1].props.onClick());
    expect(editor.value).toBe(WITH_PRO);

    for (const clickable of root.findAllByType('button')) expect(clickable.props.className).toContain('cursor-pointer');
  });

  it('shows the checks of the tags and the order of the features, and how many tags there are', async () => {
    state.suggestions = true;
    const grouped = {
      ...review({ 'plan-structure': 'warn', 'feature-tags': 'pass', 'feature-order': 'pass' }, { 'plan-structure': '6 plans may overwhelm customers.' }),
      tags: [
        { tag: 'Data', features: 3 },
        { tag: 'Security', features: 2 },
      ],
      featureOrder: null,
    };
    const before = review(
      { 'plan-structure': 'warn', 'feature-tags': 'tip', 'feature-order': 'tip' },
      { 'feature-order': 'sso (boolean, 1 plan) comes before notes (usage limit, 2 plans).' }
    );
    state.orbit.suggestEditorPricing = vi.fn(async () => suggestion({ review: { before, after: grouped } }));
    const root = await renderEditor();
    await openPanel(root);
    await act(async () => welcomeSuggest(root)[0].props.onClick());
    await fillSuggestion(root, { description: 'A clinic app.' });
    await submitSuggestion(root);

    const card = root.find(node => node.props['data-orbit-review'] !== undefined);
    expect(textOf(card)).toContain('2 plans · 0 add-ons · 2 tags · 2 possible subscriptions');
    const check = (id: string) => card.find(node => node.props['data-check'] === id);
    expect(check('feature-order').props['data-status']).toBe('pass');
    expect(textOf(check('feature-order'))).toContain('(was: tip)');
    expect(textOf(check('feature-tags'))).toContain('(was: tip)');
    expect(textOf(check('plan-structure'))).toContain('6 plans may overwhelm customers.');
  });

  it('opens the checks when the proposal has features no customer can have, and names them', async () => {
    state.suggestions = true;
    const missing = 'No plan or add-on includes pdfExport, excelExport, so no customer can have them.';
    state.orbit.suggestEditorPricing = vi.fn(async () =>
      suggestion({ review: { before: null, after: review({ 'feature-coverage': 'warn', billing: 'pass' }, { 'feature-coverage': missing }) } })
    );
    const root = await renderEditor();
    await openPanel(root);
    await act(async () => welcomeSuggest(root)[0].props.onClick());
    await fillSuggestion(root, { description: 'A clinic app.' });
    await submitSuggestion(root);

    const card = root.find(node => node.props['data-orbit-review'] !== undefined);
    expect(card.props.open).toBe(true);
    expect(textOf(card)).toContain('1 warning');
    expect(textOf(card.find(node => node.props['data-check'] === 'feature-coverage'))).toContain(missing);
  });

  it('offers to group and order the features, in words the user can change before sending them', async () => {
    const root = await renderEditor();
    await openPanel(root);
    await act(async () => buttons(root, 'Order the features')[0].props.onClick());
    expect(root.findAll(node => node.type === 'textarea').map(node => node.props.value)).toContain(
      'Group the features that go together with tags and put them all in the recommended order.'
    );
  });

  it('starts from scratch when the editor is empty, and keeps the form when the request fails', async () => {
    state.suggestions = true;
    const suggestEditorPricing = vi
      .fn()
      .mockRejectedValueOnce(new Error('You have sent 10 messages to ORBIT in the last hour'))
      .mockResolvedValueOnce(suggestion({ review: { before: null, after: review({ 'plan-structure': 'pass' }) } }));
    state.orbit.suggestEditorPricing = suggestEditorPricing;
    const root = await renderEditor({ initial: '' });
    await openPanel(root);

    // The header button opens it too, even though the chat needs a pricing first.
    await act(async () => root.find(node => node.type === 'button' && node.props['aria-label'] === 'Suggest a pricing').props.onClick());
    expect(basisOption(root, 'scratch').props.checked).toBe(true);
    expect(basisOption(root, 'document').props.disabled).toBe(true);

    await fillSuggestion(root, { description: 'A note-taking app for teams.' });
    await submitSuggestion(root);
    expect(textOf(root.findByProps({ role: 'alert' }))).toContain('10 messages to ORBIT in the last hour');
    expect(suggestForm(root)).toHaveLength(1);
    expect(field(root, 'description').props.value).toBe('A note-taking app for teams.');
    expect(root.findAll(node => node.props['data-role'] === 'user')).toHaveLength(0);

    await submitSuggestion(root);
    expect((suggestEditorPricing.mock.calls[1] as unknown[])[0]).toEqual({
      basis: 'scratch',
      description: 'A note-taking app for teams.',
      history: [],
    });
    expect(textOf(root.find(node => node.props['data-role'] === 'user'))).toContain('Suggest a pricing for my product from scratch.');
    expect(root.find(node => node.props['data-orbit-review'] !== undefined).findAll(node => node.props['data-check'] !== undefined)).toHaveLength(1);
  });

  it('tells ORBIT about the suggestion when the conversation goes on', async () => {
    state.suggestions = true;
    state.orbit.suggestEditorPricing = vi.fn(async () => suggestion());
    const sendEditorMessage = replyWith({ reply: 'Done.', proposal: null, notice: null });
    state.orbit.sendEditorMessage = sendEditorMessage;
    const root = await renderEditor();
    await openPanel(root);
    await act(async () => welcomeSuggest(root)[0].props.onClick());
    await fillSuggestion(root, { description: 'A clinic app.', basis: 'scratch' });
    await submitSuggestion(root);
    await act(async () => buttons(root, 'Reject')[0].props.onClick());

    await act(async () => {
      root.find(node => node.type === 'textarea' && node.props.name === undefined).props.onChange({ target: { value: 'Make PRO cheaper' } });
    });
    await act(async () => {
      await button(root, 'Send').props.onClick();
    });
    const history = (sendEditorMessage.mock.calls[0] as unknown[])[0] as { history: Array<{ role: string; content: string }> };
    expect(history.history[0].content).toContain('Suggest a pricing for my product from scratch.');
    expect(history.history[0].content).toContain('A clinic app.');
    expect(history.history[1].content).toContain('(The user rejected this change.)');
  });
});
