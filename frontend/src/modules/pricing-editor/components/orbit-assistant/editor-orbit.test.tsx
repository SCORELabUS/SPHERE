import { useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrbitEditorReply } from '../../../orbit/types/orbit';
import { DEFAULT_EDITOR_PREFERENCES } from '../../hooks/useEditorPreferences';

// Stable across renders, as the real hooks are.
const state = vi.hoisted(() => ({
  authUser: { isAuthenticated: true } as { isAuthenticated: boolean },
  beta: true,
  orbit: {
    getStatus: (() => Promise.resolve({ available: true })) as () => Promise<{ available: boolean }>,
    sendEditorMessage: (() => Promise.resolve({ reply: '', proposal: null, notice: null })) as (input: unknown) => Promise<unknown>,
  },
}));
vi.mock('../../../auth/hooks/useAuth', () => ({ useAuth: () => ({ authUser: state.authUser }) }));
vi.mock('../../../beta/hooks/useBetaFeatures', () => ({ useBetaFeature: () => state.beta }));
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
  default: (props: { value: string; onChange: (v: string) => void; onSend: (v: string) => void; disabled?: boolean; busy?: boolean }) => (
    <div data-composer>
      <textarea value={props.value} disabled={props.disabled} onChange={event => props.onChange(event.target.value)} />
      <button type="button" className="cursor-pointer" disabled={props.disabled || props.busy} onClick={() => props.onSend(props.value)}>
        Send
      </button>
    </div>
  ),
}));

// The review listens for Escape on the window, which the node environment lacks.
vi.stubGlobal('window', new EventTarget());

const { DiffEditor } = await import('@monaco-editor/react');
const { EditorValueContext } = await import('../../contexts/editorValueContext');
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

    // Closed with a proposal left to review, the button says so.
    await ask(root, 'Add a PRO plan');
    await act(async () => button(root, 'Later').props.onClick());
    await act(async () => root.find(node => node.type === 'button' && node.props['aria-label'] === 'Close ORBIT').props.onClick());
    expect(bubbles(root).map(node => node.props['aria-label'])).toEqual(['Open ORBIT: a proposal waits for your review']);
    expect(bubbles(root)[0].props.className).toContain('cursor-pointer');
  });

  it('keeps the editor\'s alerts clear of the button and of the open panel', () => {
    expect(alertsClearOfOrbit({ enabled: false, open: false })).toBe('');
    expect(alertsClearOfOrbit({ enabled: true, open: false })).toBe('pb-24');
    expect(alertsClearOfOrbit({ enabled: true, open: true })).toBe('sm:right-[380px]');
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

    // Escape hides the review without deciding; the card opens it again.
    await act(async () => {
      window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
    });
    expect(root.findAllByType(DiffEditor)).toHaveLength(0);
    expect(proposalStatus(root)).toEqual(['pending']);
    await act(async () => button(root, 'Review').props.onClick());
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
    await act(async () => button(root, 'Later').props.onClick());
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
