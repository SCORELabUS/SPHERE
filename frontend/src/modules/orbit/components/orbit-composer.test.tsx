import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrbitChat } from '../hooks/useOrbitChat';

const state = vi.hoisted(() => ({ voice: true, heard: 'añade un plan llamado profesional', dictating: false }));

vi.mock('../../beta/hooks/useBetaFeatures', () => ({
  useBetaFeature: (feature: string) => (feature === 'orbit-voice-input' ? state.voice : false),
}));
// Dictation hears one sentence when the microphone is clicked; it is tested on its own in core.
vi.mock('../../core/hooks/useDictation', async () => {
  const { appendTranscript } = await import('../../core/utils/voice-input');
  return {
    useDictation: (options: { value: string; onChange: (value: string) => void; onDone?: () => void }) => ({
      active: state.dictating,
      voice: {
        start: () => {
          options.onChange(appendTranscript(options.value, state.heard));
          options.onDone?.();
        },
      },
    }),
  };
});
vi.mock('../../core/components/voice-input', () => ({
  default: (props: { voice: { start: () => void }; disabled?: boolean }) => (
    <button type="button" className="cursor-pointer" aria-label="Dictate a message" disabled={props.disabled} onClick={props.voice.start} />
  ),
  VoiceInputBar: (props: { badge?: ReactNode }) => <div data-voice-bar>{props.badge}</div>,
}));
// The message box without its animations.
vi.mock('../../core/components/harvey-chat/harvey-chat-input', () => ({
  default: (props: {
    value: string;
    onChange: (v: string) => void;
    onSend: (v: string) => void;
    disabled?: boolean;
    busy?: boolean;
    readOnly?: boolean;
    leading?: ReactNode;
    trailing?: ReactNode;
    footer?: ReactNode;
  }) => (
    <div>
      {props.leading}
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

const { default: OrbitComposer } = await import('./orbit-composer');
const { saveVoiceSettings } = await import('../../core/utils/voice-settings');

type Node = ReactTestRenderer['root'];
const textOf = (node: Node): string => node.children.map(child => (typeof child === 'string' ? child : textOf(child))).join('');
const microphones = (root: Node) => root.findAll(node => node.type === 'button' && node.props['aria-label'] === 'Dictate a message');
const voiceBars = (root: Node) => root.findAll(node => node.props['data-voice-bar'] !== undefined);

function chatWith(overrides: Partial<OrbitChat> = {}) {
  return { availability: 'available', isSending: false, activity: null, send: vi.fn(async () => undefined), reportError: vi.fn(), ...overrides } as unknown as OrbitChat & {
    send: ReturnType<typeof vi.fn>;
  };
}

async function render(chat: OrbitChat) {
  let view!: ReactTestRenderer;
  await act(async () => {
    view = create(<OrbitComposer chat={chat} />);
  });
  return view.root;
}

afterEach(() => {
  state.voice = true;
  state.dictating = false;
  saveVoiceSettings({ enabled: true });
});

describe('Voice input in the ORBIT chat', () => {
  it('offers a microphone only with its beta feature, with its bar inside the box, marked as beta', async () => {
    state.voice = false;
    const without = await render(chatWith());
    expect(microphones(without)).toHaveLength(0);
    expect(voiceBars(without)).toHaveLength(0);

    state.voice = true;
    const root = await render(chatWith());
    expect(microphones(root)).toHaveLength(1);
    // The bar goes in the box's footer, under the text, never over it.
    const footer = root.find(node => node.props['data-footer'] !== undefined);
    expect(footer.findAll(node => node.props['data-voice-bar'] !== undefined)).toHaveLength(1);
    expect(textOf(voiceBars(root)[0])).toBe('Beta');
  });

  it('goes at once when voice input is turned off in this browser', async () => {
    const root = await render(chatWith());
    expect(microphones(root)).toHaveLength(1);

    await act(async () => saveVoiceSettings({ enabled: false }));

    expect(microphones(root)).toHaveLength(0);
    expect(voiceBars(root)).toHaveLength(0);
  });

  it('writes what is dictated after what is typed, and sends nothing until the user does', async () => {
    const chat = chatWith();
    const root = await render(chat);
    await act(async () => root.findByType('textarea').props.onChange({ target: { value: 'Hola ORBIT,' } }));

    await act(async () => microphones(root)[0].props.onClick());

    expect(root.findByType('textarea').props.value).toBe('Hola ORBIT, añade un plan llamado profesional');
    expect(chat.send).not.toHaveBeenCalled();

    const send = root.find(node => node.type === 'button' && textOf(node) === 'Send');
    await act(async () => send.props.onClick());
    expect(chat.send).toHaveBeenCalledWith('Hola ORBIT, añade un plan llamado profesional', null);
  });

  it('neither lets the box be edited nor sent while it is being dictated', async () => {
    state.dictating = true;
    const chat = chatWith();
    const root = await render(chat);

    expect(root.findByType('textarea').props.readOnly).toBe(true);
    expect(root.find(node => node.type === 'button' && textOf(node) === 'Send').props.disabled).toBe(true);
    expect(chat.send).not.toHaveBeenCalled();
  });

  it('keeps the microphone off while ORBIT is not available', async () => {
    const root = await render(chatWith({ availability: 'unavailable' } as Partial<OrbitChat>));

    expect(microphones(root)[0].props.disabled).toBe(true);
  });
});
