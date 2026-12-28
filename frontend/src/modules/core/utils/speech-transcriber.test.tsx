import { afterEach, describe, expect, it, vi } from 'vitest';
import { modelPlan } from './speech-model';
import {
  createWorkerTranscriber,
  isVoiceInputSupported,
  toWhisperRate,
  type SpeechWorkerRequest,
  type SpeechWorkerResponse,
} from './speech-transcriber';
import { VoiceCancelled } from './voice-input';

/** A worker the test answers for: it records what it is sent and can die. */
class FakeWorker {
  static made: FakeWorker[] = [];
  sent: Array<{ message: SpeechWorkerRequest; transfer: Transferable[] }> = [];
  terminated = false;
  onmessage: ((event: MessageEvent<SpeechWorkerResponse>) => void) | null = null;
  onerror: ((event: { preventDefault?: () => void; message?: string }) => void) | null = null;

  constructor() {
    FakeWorker.made.push(this);
  }

  postMessage(message: SpeechWorkerRequest, transfer: Transferable[] = []) {
    this.sent.push({ message, transfer });
  }

  answer(message: SpeechWorkerResponse) {
    this.onmessage?.({ data: message } as MessageEvent<SpeechWorkerResponse>);
  }

  /** A script that did not load says nothing; one that broke says why. */
  die(message?: string) {
    this.onerror?.({ preventDefault: () => undefined, message });
  }

  get lastId() {
    return this.sent[this.sent.length - 1].message.id;
  }

  terminate() {
    this.terminated = true;
  }
}

const transcriberOverFake = (idleMs?: number) => createWorkerTranscriber(() => new FakeWorker() as unknown as Worker, idleMs);

afterEach(() => {
  FakeWorker.made = [];
  vi.useRealTimers();
});

const BASE = { setups: modelPlan('base', { webgpu: false, shaderF16: false }).setups };
const TINY = { setups: modelPlan('tiny', { webgpu: false, shaderF16: false }).setups };
const loadedAs = (model: 'base' | 'tiny', id: number): SpeechWorkerResponse => ({
  type: 'loaded',
  id,
  model: `onnx-community/whisper-${model}`,
  device: 'wasm',
});

describe('the speech worker client', () => {
  it('tells the worker what to load, follows the download and knows where it is', async () => {
    const transcriber = transcriberOverFake();
    const progress = vi.fn();
    expect(transcriber.status()).toEqual({ model: null, state: 'none' });

    const loading = transcriber.load(TINY, progress);
    const [worker] = FakeWorker.made;
    expect(worker.sent[0].message).toEqual({ type: 'load', id: worker.lastId, plan: TINY });
    expect(transcriber.status()).toEqual({ model: 'onnx-community/whisper-tiny', state: 'loading' });

    worker.answer({ type: 'progress', id: worker.lastId, progress: { loaded: 10, total: 48 } });
    worker.answer(loadedAs('tiny', worker.lastId));

    await expect(loading).resolves.toEqual({ model: 'onnx-community/whisper-tiny', device: 'wasm' });
    expect(progress).toHaveBeenCalledWith({ loaded: 10, total: 48 });
    expect(transcriber.status().state).toBe('loaded');
  });

  it('hands the samples over to the worker instead of copying them, with the model to use', async () => {
    const transcriber = transcriberOverFake();
    void transcriber.load(BASE);
    const audio = new Float32Array(16_000);

    const transcribing = transcriber.transcribe(audio, ['es', 'en']);
    const [worker] = FakeWorker.made;
    const { message, transfer } = worker.sent[1];
    expect(transfer).toEqual([audio.buffer]);
    expect(message).toMatchObject({ type: 'transcribe', plan: BASE, languages: ['es', 'en'] });
    worker.answer({ type: 'transcribed', id: message.id, ms: 900, text: 'Hola', language: 'es' });

    await expect(transcribing).resolves.toEqual({ ms: 900, text: 'Hola', language: 'es' });
  });

  it('tells a worker whose script did not arrive from one that broke or ran out of memory', async () => {
    const fail = async (started: boolean, message?: string) => {
      const transcriber = transcriberOverFake();
      const loading = transcriber.load(BASE);
      const worker = FakeWorker.made[FakeWorker.made.length - 1];
      if (started) worker.answer({ type: 'ready' });
      worker.die(message);
      expect(worker.terminated).toBe(true);
      expect(transcriber.status().state).toBe('none');
      return loading.catch(error => error as { kind: string; detail: string });
    };

    expect(await fail(false)).toMatchObject({ kind: 'worker', detail: 'The script of the speech worker did not load' });
    expect(await fail(true, 'Uncaught Error: broken')).toMatchObject({ kind: 'model', detail: 'Uncaught Error: broken' });
    expect(await fail(true, 'Uncaught RangeError: Out of memory')).toMatchObject({ kind: 'memory' });
  });

  it('starts another worker after a model that did not load, since the runtime does not start again in the same one', async () => {
    const transcriber = transcriberOverFake();
    const loading = transcriber.load(BASE);
    const [first] = FakeWorker.made;
    first.answer({ type: 'error', id: first.lastId, kind: 'download', detail: 'TypeError: Failed to fetch' });

    await expect(loading).rejects.toMatchObject({ kind: 'download', detail: 'TypeError: Failed to fetch' });
    expect(first.terminated).toBe(true);

    void transcriber.load(BASE);
    expect(FakeWorker.made).toHaveLength(2);
  });

  it('takes a worker that dies while transcribing as a failed transcription', async () => {
    const transcriber = transcriberOverFake();
    const loading = transcriber.load(BASE);
    const [worker] = FakeWorker.made;
    worker.answer({ type: 'ready' });
    worker.answer(loadedAs('base', worker.lastId));
    await loading;

    const transcribing = transcriber.transcribe(new Float32Array(16), ['es']);
    worker.die();
    await expect(transcribing).rejects.toMatchObject({ kind: 'failed' });
  });

  it('keeps the worker after a recording with nothing to hear', async () => {
    const transcriber = transcriberOverFake();
    void transcriber.load(BASE);
    const [worker] = FakeWorker.made;
    worker.answer(loadedAs('base', worker.lastId));

    const transcribing = transcriber.transcribe(new Float32Array(16), ['es']);
    worker.answer({ type: 'error', id: worker.lastId, kind: 'no-speech' });

    await expect(transcribing).rejects.toMatchObject({ kind: 'no-speech' });
    expect(worker.terminated).toBe(false);
  });

  it('stops a download and frees the memory when released', async () => {
    const transcriber = transcriberOverFake();
    const loading = transcriber.load(BASE);

    transcriber.release();

    await expect(loading).rejects.toBeInstanceOf(VoiceCancelled);
    expect(FakeWorker.made[0].terminated).toBe(true);
    expect(transcriber.status()).toEqual({ model: null, state: 'none' });

    // A recording still on its way does not load it again: the model may have been deleted.
    await expect(transcriber.transcribe(new Float32Array(16), ['es'])).rejects.toBeInstanceOf(VoiceCancelled);
    expect(FakeWorker.made).toHaveLength(1);
  });

  it('keeps one model in memory: another one takes the place of the first', async () => {
    const transcriber = transcriberOverFake();
    const loading = transcriber.load(BASE);
    const [first] = FakeWorker.made;
    first.answer(loadedAs('base', first.lastId));
    await loading;

    void transcriber.load(TINY);

    expect(first.terminated).toBe(true);
    expect(FakeWorker.made).toHaveLength(2);
    expect(transcriber.status()).toEqual({ model: 'onnx-community/whisper-tiny', state: 'loading' });
  });

  it('lets the worker, and the model in its memory, go after a while unused', async () => {
    vi.useFakeTimers();
    const transcriber = transcriberOverFake(1000);

    const loading = transcriber.load(BASE);
    const [worker] = FakeWorker.made;
    worker.answer(loadedAs('base', worker.lastId));
    await loading;

    vi.advanceTimersByTime(999);
    expect(worker.terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(worker.terminated).toBe(true);
    expect(transcriber.status().state).toBe('none');
  });
});

/** The browser's offline rendering, as far as resampling uses it: it keeps every third sample from 48 kHz. */
class FakeOfflineAudioContext {
  static made: Array<{ channels: number; length: number; sampleRate: number }> = [];
  destination = {};
  private source: Float32Array = new Float32Array(0);
  private sourceRate = 0;

  constructor(
    readonly channels: number,
    readonly length: number,
    readonly sampleRate: number
  ) {
    FakeOfflineAudioContext.made.push({ channels, length, sampleRate });
  }

  createBuffer(_channels: number, length: number, rate: number) {
    this.sourceRate = rate;
    return { copyToChannel: (samples: Float32Array) => (this.source = samples.slice(0, length)) };
  }

  createBufferSource() {
    return { buffer: null, connect: () => undefined, start: () => undefined };
  }

  async startRendering() {
    const step = this.sourceRate / this.sampleRate;
    const out = Float32Array.from({ length: this.length }, (_, index) => this.source[Math.floor(index * step)] ?? 0);
    return { getChannelData: () => out };
  }
}

describe('the audio Whisper reads', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    FakeOfflineAudioContext.made = [];
  });

  it('is brought to 16 kHz mono by the browser', async () => {
    vi.stubGlobal('OfflineAudioContext', FakeOfflineAudioContext);
    const samples = Float32Array.from({ length: 48_000 }, (_, index) => index);

    const resampled = await toWhisperRate(samples, 48_000);

    expect(FakeOfflineAudioContext.made).toEqual([{ channels: 1, length: 16_000, sampleRate: 16_000 }]);
    expect(resampled).toHaveLength(16_000);
    expect([...resampled.slice(0, 3)]).toEqual([0, 3, 6]);
  });

  it('is left as it is when it already is at 16 kHz', async () => {
    vi.stubGlobal('OfflineAudioContext', FakeOfflineAudioContext);
    const samples = new Float32Array(16_000);

    expect(await toWhisperRate(samples, 16_000)).toBe(samples);
    expect(FakeOfflineAudioContext.made).toHaveLength(0);
  });

  it('needs a secure page, a microphone, AudioWorklet, workers and WebAssembly', () => {
    vi.stubGlobal('window', { isSecureContext: true });
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => undefined } });
    vi.stubGlobal('AudioContext', class {});
    vi.stubGlobal('AudioWorkletNode', class {});
    vi.stubGlobal('OfflineAudioContext', class {});
    vi.stubGlobal('Worker', class {});
    expect(isVoiceInputSupported()).toBe(true);

    vi.stubGlobal('AudioWorkletNode', undefined);
    expect(isVoiceInputSupported()).toBe(false);
    vi.stubGlobal('AudioWorkletNode', class {});
    vi.stubGlobal('window', { isSecureContext: false });
    expect(isVoiceInputSupported()).toBe(false);
  });
});
