import { useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeCaches } from '../../../../../test/fake-model-cache';
import { useDictation } from '../../hooks/useDictation';
import { DEFAULT_VOICE_SETTINGS, modelPlan } from '../../utils/speech-model';
import { forgetCapabilities } from '../../utils/speech-model-store';
import type { SpeechTranscriber, TranscriberStatus } from '../../utils/speech-transcriber';
import { VoiceCancelled, VoiceInputError, type DownloadProgress } from '../../utils/voice-input';
import { getVoiceSettings, saveVoiceSettings } from '../../utils/voice-settings';
import type { LoadPlan } from '../../utils/whisper-engine';
import VoiceInputButton, { VoiceInputBar } from './index';

/**
 * The microphone, the audio worklet and the speech model are all simulated: a test hands
 * samples over as the worklet would, and the transcriber answers with text, as the Whisper
 * worker would. The audio context runs at 16 kHz, so nothing is resampled. The browser holds
 * the model from the start, unless a test empties it.
 */

const RATE = 16_000;
const speech = (seconds: number) => {
  const samples = new Float32Array(Math.round(RATE * seconds));
  for (let i = 0; i < samples.length; i++) samples[i] = 0.2 * Math.sin(i / 8);
  return samples;
};

const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

const env = {
  track: { stop: vi.fn() },
  getUserMedia: vi.fn(),
  addModule: vi.fn(),
  contexts: [] as FakeAudioContext[],
  nodes: [] as FakeWorkletNode[],
  store: fakeCaches(),
};
/** The device the tests run on: no GPU, and it does not tell its memory. */
const CPU = { webgpu: false, shaderF16: false };
const MB = 1_048_576;

class FakeAudioContext {
  sampleRate = RATE;
  audioWorklet = { addModule: env.addModule };
  resume = vi.fn(async () => undefined);
  close = vi.fn(async () => undefined);
  source = { connect: vi.fn(), disconnect: vi.fn() };
  constructor() {
    env.contexts.push(this);
  }
  createMediaStreamSource() {
    return this.source;
  }
}

class FakeWorkletNode {
  port: { onmessage: ((event: { data: Float32Array }) => void) | null } = { onmessage: null };
  disconnect = vi.fn();
  constructor(
    readonly context: unknown,
    readonly name: string,
    readonly options: Record<string, unknown>
  ) {
    env.nodes.push(this);
  }
}

type Device = 'wasm' | 'webgpu';

function fakeTranscriber({ texts = ['Añade un plan llamado profesional'], device = 'wasm' as Device } = {}) {
  let finishLoad: () => void = () => undefined;
  let failLoad: (error: Error) => void = () => undefined;
  let reportProgress: (progress: DownloadProgress) => void = () => undefined;
  let call = 0;
  let status: TranscriberStatus = { model: null, state: 'none' };
  const transcriber = {
    load: vi.fn(
      (plan: LoadPlan, onProgress?: (progress: DownloadProgress) => void) =>
        new Promise<{ model: string; device: Device }>((resolve, reject) => {
          const { model } = plan.setups[0];
          if (status.model !== model) status = { model, state: 'loading' };
          reportProgress = progress => onProgress?.(progress);
          finishLoad = () => {
            status = { model, state: 'loaded' };
            resolve({ model, device });
          };
          failLoad = error => {
            status = { model: null, state: 'none' };
            reject(error);
          };
        })
    ),
    status: vi.fn(() => status),
    release: vi.fn(() => failLoad(new VoiceCancelled())),
    // Each pass hears a little more: the texts come in order, the last one repeating.
    transcribe: vi.fn<(audio: Float32Array, languages: readonly string[]) => Promise<{ text: string; language: string; ms: number }>>(
      async () => ({ text: texts[Math.min(call++, texts.length - 1)], language: 'es', ms: 900 })
    ),
  };
  return {
    transcriber: transcriber as SpeechTranscriber & typeof transcriber,
    finishLoad: () => finishLoad(),
    failLoad: (error: Error) => failLoad(error),
    reportProgress: (progress: DownloadProgress) => reportProgress(progress),
  };
}

/** A message box as ORBIT's: the text, the microphone beside it and the bar under it. */
function Box({
  initial,
  transcriber,
  disabled,
  maxSeconds,
  enabled,
  onDone,
}: {
  initial: string;
  transcriber: SpeechTranscriber;
  disabled?: boolean;
  maxSeconds?: number;
  enabled?: boolean;
  onDone: () => void;
}) {
  const [value, setValue] = useState(initial);
  const dictation = useDictation({ value, onChange: setValue, onDone, transcriber, maxSeconds, enabled });
  return (
    <div>
      <textarea data-box value={value} readOnly={dictation.active} onChange={event => setValue(event.target.value)} />
      <VoiceInputButton voice={dictation.voice} disabled={disabled} />
      <VoiceInputBar voice={dictation.voice} badge={<span data-badge>Beta</span>} />
    </div>
  );
}

type Node = ReactTestRenderer['root'];
const textOf = (node: Node): string => node.children.map(child => (typeof child === 'string' ? child : textOf(child))).join('');
const mic = (root: Node) => root.find(node => node.type === 'button' && node.props['data-voice-phase'] !== undefined);
const phaseOf = (root: Node) => mic(root).props['data-voice-phase'] as string;
const box = (root: Node) => root.find(node => node.type === 'textarea');
const barOf = (root: Node) => {
  const found = root.findAll(node => node.type === 'div' && node.props['data-voice-bar'] !== undefined);
  return found.length ? found[0] : null;
};
const barText = (root: Node) => {
  const bar = barOf(root);
  return bar ? textOf(bar) : null;
};
const waveBars = (root: Node) => root.findAll(node => node.type === 'span' && node.props.style?.height !== undefined);
const byLabel = (root: Node, label: string) => root.find(node => node.type === 'button' && node.props['aria-label'] === label);
const tipOf = (root: Node) => {
  const found = root.findAll(node => node.type === 'p' && node.props['data-system-dictation'] !== undefined);
  return found.length ? textOf(found[0]) : null;
};
const named = (root: Node, text: string | RegExp) =>
  root.find(node => node.type === 'button' && (typeof text === 'string' ? textOf(node) === text : text.test(textOf(node))));
const reportOf = (root: Node) => textOf(root.find(node => node.type === 'pre' && node.props['data-voice-report'] !== undefined));
const errorOf = (root: Node) => root.find(node => node.props['data-voice-error'] !== undefined).props['data-voice-error'] as string;
const useDevice = (userAgent: string) => vi.stubGlobal('navigator', { ...navigator, userAgent });

/** Lets the promises in flight (microphone, worklet, model, passes) settle. */
const settle = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 0));
  });

/** Waits past the live loop's next look for new audio (every 100 ms), which stopping waits for too. */
const nextLook = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 150));
    for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 0));
  });

/** The microphone hears `samples`, handed over by the worklet. */
const hear = (samples: Float32Array) =>
  act(() => {
    env.nodes[env.nodes.length - 1].port.onmessage?.({ data: samples });
  });

async function render(props: { transcriber: SpeechTranscriber; initial?: string; disabled?: boolean; maxSeconds?: number }) {
  const onDone = vi.fn();
  let view!: ReactTestRenderer;
  await act(async () => {
    view = create(<Box initial={props.initial ?? ''} onDone={onDone} {...props} />);
  });
  return { view, root: view.root, onDone };
}

async function click(button: Node) {
  await act(async () => {
    (button.props.onClick as () => void)();
  });
}

beforeEach(() => {
  env.track = { stop: vi.fn() };
  env.contexts = [];
  env.nodes = [];
  env.store = fakeCaches();
  env.store.store(modelPlan('base', CPU).setups[0]);
  forgetCapabilities();
  vi.stubGlobal('caches', env.store.caches);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
  saveVoiceSettings(DEFAULT_VOICE_SETTINGS);
  env.addModule = vi.fn(async () => undefined);
  env.getUserMedia = vi.fn(async () => ({ getTracks: () => [env.track] }));
  vi.stubGlobal('window', Object.assign(new EventTarget(), { isSecureContext: true }));
  vi.stubGlobal('navigator', {
    userAgent: WINDOWS,
    languages: ['es-ES', 'es', 'en-US'],
    language: 'es-ES',
    mediaDevices: { getUserMedia: env.getUserMedia },
  });
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.stubGlobal('AudioWorkletNode', FakeWorkletNode);
  vi.stubGlobal('OfflineAudioContext', class {});
  vi.stubGlobal('Worker', class {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Voice input', () => {
  it('suggests the system dictation where the browser cannot transcribe', async () => {
    vi.stubGlobal('WebAssembly', undefined);
    const model = fakeTranscriber();
    const { root, onDone } = await render({ transcriber: model.transcriber, initial: 'Hola' });

    await click(mic(root));

    expect(phaseOf(root)).toBe('error');
    expect(barOf(root)?.props.role).toBe('alert');
    expect(barText(root)).toContain('This browser cannot transcribe speech here.');
    // Trying again would not help.
    expect(root.findAll(node => node.type === 'button' && textOf(node) === 'Try again')).toHaveLength(0);
    expect(tipOf(root)).toBe('Windows can type what you say: click in the message box and press Win + H.');
    expect(root.findAllByType('kbd').map(textOf)).toEqual(['Win', 'H']);
    // Nothing was recorded or loaded, and the box keeps its text.
    expect(env.getUserMedia).not.toHaveBeenCalled();
    expect(model.transcriber.load).not.toHaveBeenCalled();
    expect(box(root).props.value).toBe('Hola');
    expect(onDone).not.toHaveBeenCalled();
  });

  it('records, shows the waveform in the box and writes the text after what was typed, without sending it', async () => {
    const model = fakeTranscriber();
    const { root, onDone } = await render({ transcriber: model.transcriber, initial: 'Hola,' });
    expect(mic(root).props['aria-label']).toBe('Dictate a message');
    expect(mic(root).props.className).toContain('cursor-pointer');
    expect(barOf(root)).toBeNull();

    let allow: () => void = () => undefined;
    env.getUserMedia.mockImplementationOnce(() => new Promise(resolve => (allow = () => resolve({ getTracks: () => [env.track] }))));
    await click(mic(root));
    await settle();
    // The model is in the browser, so nothing is asked; it loads while the user speaks.
    expect(model.transcriber.load).toHaveBeenCalledTimes(1);
    expect(model.transcriber.load.mock.calls[0][0]).toEqual({ setups: modelPlan('base', CPU).setups, stored: true });
    expect(barText(root)).toContain('Allow the microphone to start');
    allow();
    await settle();

    expect(phaseOf(root)).toBe('recording');
    expect(mic(root).props['aria-pressed']).toBe(true);
    expect(env.getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({ channelCount: 1, echoCancellation: true, noiseSuppression: true }),
    });
    // The worklet is a sink: it plays nothing back.
    expect(env.nodes[0].options).toMatchObject({ numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1 });
    // Inside the box, under the text: the waveform, the time against the limit and the Beta badge.
    const bar = barOf(root)!;
    expect(bar.props.role).toBe('status');
    expect(bar.findAll(node => node.props['data-waveform'] !== undefined)).toHaveLength(1);
    expect(waveBars(root)).toHaveLength(48);
    expect(textOf(bar)).toContain('Listening: 0:00 / 1:00');
    expect(bar.findAll(node => node.props['data-badge'] !== undefined)).toHaveLength(1);
    expect(byLabel(root, 'Discard the recording').props.className).toContain('cursor-pointer');
    expect(box(root).props.readOnly).toBe(true);

    hear(speech(2));
    model.finishLoad();
    // Clicked without letting promises settle, to see the state in between.
    act(() => (mic(root).props.onClick as () => void)());
    // The microphone goes as soon as recording stops.
    expect(env.track.stop).toHaveBeenCalled();
    expect(env.contexts[0].close).toHaveBeenCalled();
    expect(phaseOf(root)).toBe('transcribing');
    expect(barText(root)).toContain('Transcribing…');
    await settle();

    // On the CPU the text comes once, when the recording stops.
    expect(model.transcriber.transcribe).toHaveBeenCalledTimes(1);
    const [audio, languages] = model.transcriber.transcribe.mock.calls[0];
    expect(audio).toHaveLength(2 * RATE);
    expect(languages).toEqual(['es', 'en']);
    expect(box(root).props.value).toBe('Hola, Añade un plan llamado profesional');
    expect(box(root).props.readOnly).toBe(false);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(phaseOf(root)).toBe('idle');
    expect(barOf(root)).toBeNull();
  });

  it('writes the text while the user speaks on a computer whose GPU runs the model', async () => {
    const model = fakeTranscriber({
      device: 'webgpu',
      texts: ['Añade un plan', 'Añade un plan llamado profesional'],
    });
    const { root, onDone } = await render({ transcriber: model.transcriber, initial: 'Hola.' });

    await click(mic(root));
    await settle();
    hear(speech(1));
    model.finishLoad();
    await settle();

    // The first second is read at once.
    expect(model.transcriber.transcribe).toHaveBeenCalledTimes(1);
    expect(box(root).props.value).toBe('Hola. Añade un plan');
    expect(box(root).props.readOnly).toBe(true);
    expect(phaseOf(root)).toBe('recording');
    expect(onDone).not.toHaveBeenCalled();
    expect(root.find(node => node.props['data-waveform'] !== undefined).props.title).toBe('The text appears as you speak');

    // Then again with what came since; a second of audio is too little to settle the language.
    hear(speech(1));
    await nextLook();
    expect(model.transcriber.transcribe).toHaveBeenCalledTimes(2);
    expect(model.transcriber.transcribe.mock.calls[1][0]).toHaveLength(2 * RATE);
    expect(model.transcriber.transcribe.mock.calls[1][1]).toEqual(['es', 'en']);
    expect(box(root).props.value).toBe('Hola. Añade un plan llamado profesional');

    // The last pass heard it all: stopping writes it at once, with no further pass.
    await click(mic(root));
    await nextLook();
    expect(model.transcriber.transcribe).toHaveBeenCalledTimes(2);
    expect(box(root).props.value).toBe('Hola. Añade un plan llamado profesional');
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(phaseOf(root)).toBe('idle');
  });

  it('reads what the last live pass did not hear when the recording stops', async () => {
    const model = fakeTranscriber({ device: 'webgpu', texts: ['Añade un plan', 'Añade un plan anual'] });
    const { root } = await render({ transcriber: model.transcriber });

    await click(mic(root));
    await settle();
    hear(speech(1));
    model.finishLoad();
    await settle();
    expect(box(root).props.value).toBe('Añade un plan');

    // Half a second more is not enough for another pass while recording, but it is read at the end.
    hear(speech(0.5));
    await click(mic(root));
    await nextLook();

    expect(model.transcriber.transcribe).toHaveBeenCalledTimes(2);
    expect(model.transcriber.transcribe.mock.calls[1][0]).toHaveLength(1.5 * RATE);
    expect(box(root).props.value).toBe('Añade un plan anual');
  });

  it('puts the box back as it was when the recording is discarded', async () => {
    const model = fakeTranscriber({ device: 'webgpu', texts: ['Añade un plan'] });
    const { root, onDone } = await render({ transcriber: model.transcriber, initial: 'Hola' });

    await click(mic(root));
    await settle();
    hear(speech(1));
    model.finishLoad();
    await settle();
    expect(box(root).props.value).toBe('Hola Añade un plan');

    hear(speech(1));
    await click(byLabel(root, 'Discard the recording'));
    await nextLook();

    expect(phaseOf(root)).toBe('idle');
    expect(env.track.stop).toHaveBeenCalled();
    expect(box(root).props.value).toBe('Hola');
    expect(box(root).props.readOnly).toBe(false);
    // No pass runs after it.
    expect(model.transcriber.transcribe).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('waits for the model to be ready before transcribing', async () => {
    const model = fakeTranscriber();
    const { root } = await render({ transcriber: model.transcriber });

    await click(mic(root));
    await settle();
    hear(speech(2));
    await click(mic(root));
    await settle();
    expect(barText(root)).toContain('Transcribing…');
    expect(model.transcriber.transcribe).not.toHaveBeenCalled();

    model.finishLoad();
    await settle();
    expect(box(root).props.value).toBe('Añade un plan llamado profesional');
  });

  it('shows what a GPU that refuses the model makes it download for the CPU', async () => {
    const model = fakeTranscriber();
    const { root } = await render({ transcriber: model.transcriber });

    await click(mic(root));
    await settle();
    await act(async () => model.reportProgress({ loaded: 5 * MB, total: 50 * MB }));

    expect(root.find(node => node.props.role === 'progressbar').props['aria-valuenow']).toBe(10);
    expect(barText(root)).toContain('5 MB of 50 MB');
  });

  it('explains a blocked microphone, with no tip, and goes back to idle when dismissed', async () => {
    env.getUserMedia.mockRejectedValueOnce(new DOMException('Permission denied', 'NotAllowedError'));
    const { root } = await render({ transcriber: fakeTranscriber().transcriber, initial: 'Hola' });

    await click(mic(root));
    await settle();

    expect(phaseOf(root)).toBe('error');
    expect(barOf(root)?.props.role).toBe('alert');
    expect(barText(root)).toContain('Microphone access is blocked.');
    expect(reportOf(root)).toContain('SPHERE voice input: permission while opening the microphone');
    expect(reportOf(root)).toContain('NotAllowedError: Permission denied');
    expect(tipOf(root)).toBeNull();
    expect(box(root).props.value).toBe('Hola');
    expect(box(root).props.readOnly).toBe(false);

    await click(byLabel(root, 'Dismiss'));
    expect(phaseOf(root)).toBe('idle');
    expect(barOf(root)).toBeNull();
  });

  it('says nothing was heard for a silent recording, without asking the model', async () => {
    const model = fakeTranscriber();
    const { root } = await render({ transcriber: model.transcriber });

    await click(mic(root));
    await settle();
    hear(new Float32Array(2 * RATE));
    await click(mic(root));
    await settle();

    expect(barText(root)).toContain('Nothing was heard');
    expect(model.transcriber.transcribe).not.toHaveBeenCalled();
    expect(box(root).props.value).toBe('');
  });

  it('stops recording as soon as the model fails to start, with what to do and the details to copy', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText }, onLine: true });
    const model = fakeTranscriber();
    const { root } = await render({ transcriber: model.transcriber });

    await click(mic(root));
    await settle();
    expect(phaseOf(root)).toBe('recording');
    model.failLoad(new VoiceInputError('model', 'Error: Unsupported model'));
    await settle();

    expect(phaseOf(root)).toBe('error');
    expect(env.track.stop).toHaveBeenCalled();
    expect(env.nodes[0].port.onmessage).toBeNull();
    expect(barText(root)).toContain('The AI model was downloaded but did not start in this browser.');
    expect(tipOf(root)).toContain('Win + H');
    expect(model.transcriber.transcribe).not.toHaveBeenCalled();
    expect(reportOf(root)).toContain('SPHERE voice input: model while loading the model');
    expect(reportOf(root)).toContain('Model: onnx-community/whisper-base\nError: Error: Unsupported model\nOnline: yes');

    await click(named(root, 'Copy details'));
    expect(writeText).toHaveBeenCalledWith(reportOf(root));

    await click(named(root, 'Try again'));
    await settle();
    expect(model.transcriber.load).toHaveBeenCalledTimes(2);
    expect(phaseOf(root)).toBe('recording');
  });

  it('offers Whisper Tiny when Whisper Base does not fit, and only changes to it when asked', async () => {
    const model = fakeTranscriber();
    const { root } = await render({ transcriber: model.transcriber });
    await click(mic(root));
    await settle();
    model.failLoad(new VoiceInputError('memory', 'RangeError: Out of memory'));
    await settle();

    expect(barText(root)).toContain('There is not enough free memory to run the AI model.');
    expect(getVoiceSettings().model).toBe('auto');

    await click(named(root, 'Use Whisper Tiny'));
    await settle();
    expect(getVoiceSettings().model).toBe('tiny');
    // It is not in the browser: it asks first.
    expect(phaseOf(root)).toBe('asking');
    expect(model.transcriber.load).toHaveBeenCalledTimes(1);
  });

  it('says the microphone could not be listened to when the audio worklet does not load', async () => {
    env.addModule.mockRejectedValueOnce(new DOMException('Blocked', 'AbortError'));
    const { root } = await render({ transcriber: fakeTranscriber().transcriber });

    await click(mic(root));
    await settle();

    expect(errorOf(root)).toBe('capture');
    expect(env.track.stop).toHaveBeenCalled();
    expect(barText(root)).toContain('The browser could not listen to the microphone.');
    expect(reportOf(root)).toContain('AbortError: Blocked');
    expect(tipOf(root)).toContain('Win + H');
  });

  it('on a phone, asks for whisper-tiny, writes only at the end and points to the keyboard microphone', async () => {
    useDevice(ANDROID);
    env.store.store(modelPlan('tiny', CPU).setups[0]);
    const model = fakeTranscriber({ device: 'webgpu' });
    const { root } = await render({ transcriber: model.transcriber });

    await click(mic(root));
    await settle();
    expect(model.transcriber.load.mock.calls[0][0].setups[0].model).toBe('onnx-community/whisper-tiny');
    hear(speech(1.5));
    model.finishLoad();
    await settle();
    // No live passes on a phone, even with a GPU: they would drain the battery.
    expect(model.transcriber.transcribe).not.toHaveBeenCalled();
    expect(root.find(node => node.props['data-waveform'] !== undefined).props.title).toBe('The text appears when you stop');

    await click(mic(root));
    await settle();
    expect(model.transcriber.transcribe).toHaveBeenCalledTimes(1);
    expect(box(root).props.value).toBe('Añade un plan llamado profesional');

    const failing = fakeTranscriber();
    const { root: other } = await render({ transcriber: failing.transcriber });
    await click(mic(other));
    await settle();
    failing.failLoad(new VoiceInputError('model'));
    await settle();
    expect(tipOf(other)).toBe('Your phone can type what you say: tap the microphone on the keyboard.');
  });

  it('stops by itself at the time limit and transcribes what was said', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const model = fakeTranscriber();
    model.transcriber.load.mockResolvedValueOnce({ model: 'onnx-community/whisper-base', device: 'wasm' });
    const { root } = await render({ transcriber: model.transcriber, maxSeconds: 2 });

    await click(mic(root));
    await settle();
    hear(speech(2));
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(barText(root)).toContain('0:01 / 0:02');
    // The waveform takes a reading every 80 ms: the newest bar, on the right, is the voice.
    const bars = waveBars(root);
    expect(bars[bars.length - 1].props.style.height).not.toBe('12%');
    expect(bars[0].props.style.height).toBe('12%');

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(env.track.stop).toHaveBeenCalled();
    await settle();

    expect(box(root).props.value).toBe('Añade un plan llamado profesional');
    expect(phaseOf(root)).toBe('idle');
  });

  it('cannot start while its message box is disabled', async () => {
    const { root } = await render({ transcriber: fakeTranscriber().transcriber, disabled: true });

    expect(mic(root).props.disabled).toBe(true);
  });

  it('lets the microphone go when the message box goes away', async () => {
    const model = fakeTranscriber({ device: 'webgpu' });
    const { view, root } = await render({ transcriber: model.transcriber });

    await click(mic(root));
    await settle();
    hear(speech(1));
    await act(async () => view.unmount());
    model.finishLoad();
    await settle();

    expect(env.track.stop).toHaveBeenCalled();
    expect(env.contexts[0].close).toHaveBeenCalled();
    expect(model.transcriber.transcribe).not.toHaveBeenCalled();
  });

  it('drops a recording when voice input is turned off', async () => {
    const model = fakeTranscriber();
    const { view, root } = await render({ transcriber: model.transcriber, initial: 'Hola' });
    await click(mic(root));
    await settle();

    await act(async () => view.update(<Box initial="Hola" transcriber={model.transcriber} enabled={false} onDone={() => undefined} />));

    expect(env.track.stop).toHaveBeenCalled();
    expect(phaseOf(root)).toBe('idle');
    expect(box(root).props.value).toBe('Hola');
  });
});

describe('Downloading the model', () => {
  const radios = (root: Node) => root.findAll(node => node.type === 'input' && node.props.type === 'radio');
  const pick = (root: Node, size: string) =>
    act(() => (radios(root).find(radio => radio.props.value === size)!.props.onChange as () => void)());

  beforeEach(() => {
    env.store = fakeCaches();
    vi.stubGlobal('caches', env.store.caches);
  });

  it('asks first: which model, how much, that the audio stays here and where to delete it', async () => {
    const model = fakeTranscriber();
    const { root } = await render({ transcriber: model.transcriber, initial: 'Hola' });

    await click(mic(root));
    await settle();

    expect(phaseOf(root)).toBe('asking');
    const text = barText(root)!;
    expect(text).toContain('Download an AI model to this browser?');
    expect(text).toContain('your audio never leaves this device');
    expect(text).toContain('Whisper Base · recommended for this device');
    expect(text).toContain('80 MB');
    expect(text).toContain('Whisper Tiny');
    expect(text).toContain('46 MB');
    expect(barOf(root)!.findAll(node => node.props['data-badge'] !== undefined)).toHaveLength(1);
    const link = root.findByType('a');
    expect(textOf(link)).toBe('Settings → Voice input');
    expect(link.props).toMatchObject({ href: '/me/settings?section=voice-input', target: '_blank' });
    expect(radios(root).map(radio => [radio.props.value, radio.props.checked])).toEqual([
      ['base', true],
      ['tiny', false],
    ]);
    for (const button of [...barOf(root)!.findAllByType('button'), ...barOf(root)!.findAllByType('label')]) {
      expect(button.props.className).toContain('cursor-pointer');
    }
    // Nothing was loaded, the microphone is off and the box can be edited.
    expect(model.transcriber.load).not.toHaveBeenCalled();
    expect(env.getUserMedia).not.toHaveBeenCalled();
    expect(env.contexts[0].close).toHaveBeenCalled();
    expect(box(root).props.readOnly).toBe(false);

    await click(named(root, 'Not now'));
    expect(phaseOf(root)).toBe('idle');
    expect(barOf(root)).toBeNull();
    expect(model.transcriber.load).not.toHaveBeenCalled();
    expect(box(root).props.value).toBe('Hola');
  });

  it('downloads what was agreed while the user types, says when it is ready and does not ask again', async () => {
    const model = fakeTranscriber();
    const { root } = await render({ transcriber: model.transcriber, initial: 'Hola' });
    await click(mic(root));
    await settle();

    await click(named(root, 'Download 80 MB'));
    await settle();
    expect(phaseOf(root)).toBe('downloading');
    expect(mic(root).props.disabled).toBe(true);
    expect(model.transcriber.load.mock.calls[0][0]).toEqual({ setups: modelPlan('base', CPU).setups });
    await act(async () => model.reportProgress({ loaded: 20 * MB, total: 76 * MB }));
    // Against the size it was offered with, the runtime included.
    expect(barText(root)).toContain('Downloading Whisper Base');
    expect(barText(root)).toContain('20 MB of 80 MB');
    expect(box(root).props.readOnly).toBe(false);
    expect(env.getUserMedia).not.toHaveBeenCalled();

    await act(async () => model.reportProgress({ loaded: 76 * MB, total: 76 * MB }));
    expect(barText(root)).toContain('Starting Whisper Base');

    env.store.store(modelPlan('base', CPU).setups[0]);
    model.finishLoad();
    await settle();
    expect(phaseOf(root)).toBe('ready');
    expect(barText(root)).toBe('Whisper Base is ready. Press the microphone and speak.Beta');
    // The recommended one: the setting stays automatic.
    expect(getVoiceSettings().model).toBe('auto');
    expect(box(root).props.value).toBe('Hola');

    await click(mic(root));
    await settle();
    expect(phaseOf(root)).toBe('recording');
  });

  it('remembers the other model when it is picked in the notice', async () => {
    const model = fakeTranscriber();
    const { root } = await render({ transcriber: model.transcriber });
    await click(mic(root));
    await settle();

    pick(root, 'tiny');
    await click(named(root, 'Download 46 MB'));
    await settle();

    expect(model.transcriber.load.mock.calls[0][0].setups[0].model).toBe('onnx-community/whisper-tiny');
    expect(getVoiceSettings().model).toBe('tiny');
  });

  it('warns about Whisper Base on a device that may not take it, and still downloads it if told to', async () => {
    vi.stubGlobal('navigator', { ...navigator, deviceMemory: 2, hardwareConcurrency: 2 });
    const model = fakeTranscriber();
    const { root } = await render({ transcriber: model.transcriber });
    await click(mic(root));
    await settle();
    const warnings = () => root.findAll(node => node.props['data-model-warning'] !== undefined);
    expect(barText(root)).toContain('Whisper Tiny · recommended for this device');
    expect(warnings()).toHaveLength(0);

    pick(root, 'base');
    expect(textOf(warnings()[0])).toContain('Whisper Base may be too much for this device');
    await click(named(root, 'Download 80 MB'));
    await settle();

    expect(model.transcriber.load.mock.calls[0][0].setups.map(setup => setup.model)).toEqual(['onnx-community/whisper-base']);
  });

  it('stops the download when it is cancelled', async () => {
    const model = fakeTranscriber();
    const { root } = await render({ transcriber: model.transcriber });
    await click(mic(root));
    await settle();
    await click(named(root, /^Download \d/));
    await settle();

    await click(byLabel(root, 'Cancel the download'));
    await settle();

    expect(model.transcriber.release).toHaveBeenCalledTimes(1);
    expect(phaseOf(root)).toBe('idle');
    expect(barOf(root)).toBeNull();
  });

  it('goes on when the message box goes away, and the next one joins it without asking', async () => {
    const model = fakeTranscriber();
    const { view, root } = await render({ transcriber: model.transcriber });
    await click(mic(root));
    await settle();
    await click(named(root, /^Download \d/));
    await settle();
    await act(async () => view.unmount());
    expect(model.transcriber.release).not.toHaveBeenCalled();

    const { root: next } = await render({ transcriber: model.transcriber });
    await click(mic(next));
    await settle();
    expect(phaseOf(next)).toBe('downloading');

    model.finishLoad();
    await settle();
    expect(phaseOf(next)).toBe('ready');
    // The fake browser kept nothing: it says so.
    expect(barText(next)).toContain('This browser did not keep it');
  });

  it('downloads again on Try again, without asking twice', async () => {
    const model = fakeTranscriber();
    const { root } = await render({ transcriber: model.transcriber });
    await click(mic(root));
    await settle();
    await click(named(root, /^Download \d/));
    await settle();
    model.failLoad(new VoiceInputError('download', 'TypeError: Failed to fetch'));
    await settle();
    expect(errorOf(root)).toBe('download');
    expect(barText(root)).toContain('A content blocker, a VPN or your network may be blocking huggingface.co');
    // Another model would be blocked as well.
    expect(root.findAll(node => node.type === 'button' && textOf(node) === 'Use Whisper Tiny')).toHaveLength(0);

    await click(named(root, 'Try again'));
    await settle();
    expect(phaseOf(root)).toBe('downloading');
    expect(model.transcriber.load).toHaveBeenCalledTimes(2);
  });

  it('says the user is offline when not even the worker arrives', async () => {
    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    const model = fakeTranscriber();
    const { root } = await render({ transcriber: model.transcriber });
    await click(mic(root));
    await settle();
    await click(named(root, /^Download \d/));
    await settle();
    model.failLoad(new VoiceInputError('worker'));
    await settle();

    expect(errorOf(root)).toBe('offline');
    expect(tipOf(root)).toBeNull();
  });
});
