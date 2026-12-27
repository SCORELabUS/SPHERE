import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeCaches } from '../../../../test/fake-model-cache';
import { DEFAULT_VOICE_SETTINGS, modelPlan } from '../../core/utils/speech-model';
import { forgetCapabilities, modelStoreChanged } from '../../core/utils/speech-model-store';
import { VOICE_SETTINGS_KEY, getVoiceSettings, saveVoiceSettings } from '../../core/utils/voice-settings';

const release = vi.hoisted(() => vi.fn());
vi.mock('../../core/utils/speech-transcriber', () => ({
  getSpeechTranscriber: () => ({ release }),
  isVoiceInputSupported: () => true,
}));
// Plain elements: the animations need a browser.
vi.mock('framer-motion', () => {
  const plain = (Tag: 'button' | 'div') =>
    function Plain(props: Record<string, unknown>) {
      const { onClick, role, className, type, children } = props;
      const own = { onClick, role, className, type, 'aria-checked': props['aria-checked'], 'aria-label': props['aria-label'] };
      return <Tag {...(own as object)}>{children as ReactNode}</Tag>;
    };
  return { motion: { button: plain('button'), div: plain('div') } };
});

const { default: VoiceInputSection } = await import('./VoiceInputSection');

type Node = ReactTestRenderer['root'];
const textOf = (node: Node): string => node.children.map(child => (typeof child === 'string' ? child : textOf(child))).join('');
const radio = (root: Node, value: string) => root.find(node => node.type === 'input' && node.props.value === value);
const rows = (root: Node) => root.findAll(node => node.type === 'li' && node.props['data-stored-model'] !== undefined);
const setItem = vi.fn();
const CPU = { webgpu: false, shaderF16: false };
let store: ReturnType<typeof fakeCaches>;

async function render() {
  let view!: ReactTestRenderer;
  await act(async () => {
    view = create(<VoiceInputSection />);
  });
  await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
  return view.root;
}

beforeEach(() => {
  store = fakeCaches();
  release.mockClear();
  setItem.mockClear();
  vi.stubGlobal('caches', store.caches);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem });
  vi.stubGlobal('navigator', { userAgent: 'Windows' });
  forgetCapabilities();
  saveVoiceSettings(DEFAULT_VOICE_SETTINGS);
});
afterEach(() => vi.unstubAllGlobals());

describe('Settings → AI models → Voice input', () => {
  it('says it is for this browser, what each model weighs and that nothing is stored yet', async () => {
    const root = await render();
    const text = textOf(root);

    expect(text).toContain('These settings are for this browser only');
    expect(text).toContain('your audio never leaves this device');
    expect(text).toContain('with no provider or key');
    expect(text).toContain('Automatic (recommended)');
    expect(text).toContain('Whisper Base here, about 80 MB');
    expect(text).toContain('about 46 MB');
    expect(text).toContain('Nothing: no AI model takes space here.');
    expect(radio(root, 'auto').props.checked).toBe(true);
    for (const clickable of [...root.findAllByType('button'), ...root.findAllByType('label')]) {
      expect(clickable.props.className).toContain('cursor-pointer');
    }
  });

  it('turns voice input off in this browser and frees the model from memory', async () => {
    const root = await render();
    const toggle = root.find(node => node.type === 'button' && node.props.role === 'switch');
    expect(toggle.props['aria-checked']).toBe(true);

    await act(async () => toggle.props.onClick());

    expect(getVoiceSettings().enabled).toBe(false);
    expect(setItem).toHaveBeenLastCalledWith(VOICE_SETTINGS_KEY, '{"enabled":false,"model":"auto"}');
    expect(release).toHaveBeenCalledTimes(1);
    expect(root.find(node => node.type === 'button' && node.props.role === 'switch').props['aria-checked']).toBe(false);
  });

  it('keeps the model picked, and warns when Whisper Base may be too much', async () => {
    vi.stubGlobal('navigator', { deviceMemory: 2, hardwareConcurrency: 2 });
    const root = await render();
    const warnings = () => root.findAll(node => node.props['data-model-warning'] !== undefined);
    expect(textOf(root)).toContain('Whisper Tiny here, about 46 MB');
    expect(warnings()).toHaveLength(0);

    await act(async () => radio(root, 'base').props.onChange());

    expect(getVoiceSettings().model).toBe('base');
    expect(radio(root, 'base').props.checked).toBe(true);
    expect(textOf(warnings()[0])).toContain('Whisper Base may be too much for this device');
    expect(textOf(warnings()[0])).toContain('will not change it for another one without telling you');
  });

  it('shows what each model takes and deletes it, out of memory first', async () => {
    store.store(modelPlan('base', CPU).setups[0]);
    const root = await render();
    expect(rows(root)).toHaveLength(1);
    expect(textOf(rows(root)[0])).toBe('Whisper Base76 MBDelete');
    expect(textOf(root)).toContain('102 MB in all, with the 26 MB of the engine');

    release.mockImplementationOnce(() => expect(store.entries.size).toBeGreaterThan(0));
    await act(async () => rows(root)[0].findByType('button').props.onClick());
    await act(async () => new Promise(resolve => setTimeout(resolve, 0)));

    expect(release).toHaveBeenCalledTimes(1);
    expect(store.entries.size).toBe(0);
    expect(rows(root)).toHaveLength(0);
    expect(textOf(root)).toContain('Whisper Base was deleted. SPHERE will ask before downloading it again.');

    // Downloaded again from a message box of the page: the list follows and the note goes.
    store.store(modelPlan('base', CPU).setups[0]);
    await act(async () => modelStoreChanged());
    await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
    expect(rows(root)).toHaveLength(1);
    expect(textOf(root)).not.toContain('was deleted');
  });

  it('tells a download cut short from a whole model', async () => {
    const setup = modelPlan('tiny', CPU).setups[0];
    store.put(`https://huggingface.co/${setup.model}/resolve/main/tokenizer.json`, 2_480_466);
    const root = await render();

    expect(textOf(rows(root)[0])).toContain('Whisper Tiny2 MB, incomplete: SPHERE asks before downloading the rest');
  });
});
