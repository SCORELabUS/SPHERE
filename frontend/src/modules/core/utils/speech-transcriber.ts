import { isOutOfMemory } from './speech-model';
import { onModelDeleted } from './speech-model-store';
import { VoiceCancelled, VoiceInputError, WHISPER_SAMPLE_RATE, type DownloadProgress, type VoiceErrorKind } from './voice-input';
import type { LoadPlan, LoadedModel, Transcription } from './whisper-engine';

/**
 * The page's side of speech recognition: one Web Worker runs Whisper, so the interface
 * never freezes while it works, and every message box of the page shares it.
 */

export type SpeechWorkerRequest =
  | { type: 'load'; id: number; plan: LoadPlan }
  | { type: 'transcribe'; id: number; plan: LoadPlan; audio: Float32Array; languages: string[] };

export type SpeechWorkerResponse =
  /** The worker's script arrived and runs. */
  | { type: 'ready' }
  | { type: 'progress'; id: number; progress: DownloadProgress }
  | ({ type: 'loaded'; id: number } & LoadedModel)
  | ({ type: 'transcribed'; id: number; ms: number } & Transcription)
  | { type: 'error'; id: number; kind: VoiceErrorKind; detail?: string };

export interface TranscriberStatus {
  /** The model in memory, or on its way there. */
  model: string | null;
  state: 'none' | 'loading' | 'loaded';
}

export interface SpeechTranscriber {
  /**
   * Loads a model, downloading what the browser does not have; `onProgress` follows the
   * download. A download goes on when whoever asked for it leaves, and asking again joins it.
   */
  load(plan: LoadPlan, onProgress?: (progress: DownloadProgress) => void): Promise<LoadedModel>;
  /** Transcribes 16 kHz mono audio with the model last loaded; Whisper picks the language among `languages`. */
  transcribe(audio: Float32Array, languages: readonly string[]): Promise<Transcription & { ms: number }>;
  status(): TranscriberStatus;
  /** Stops whatever is going on, a download included, and frees the model's memory. */
  release(): void;
}

/** The worker goes, and the memory of the model with it, after this long unused. */
export const IDLE_RELEASE_MS = 10 * 60 * 1000;

interface Pending {
  type: SpeechWorkerRequest['type'];
  resolve: (value: never) => void;
  reject: (error: Error) => void;
  onProgress?: (progress: DownloadProgress) => void;
}

/** A transcriber over a worker made by `createWorker`, made again after it is released. */
export function createWorkerTranscriber(createWorker: () => Worker, idleReleaseMs = IDLE_RELEASE_MS): SpeechTranscriber {
  let worker: Worker | null = null;
  // Whether the worker's script arrived: a worker that fails before is a page problem, not the model's.
  let started = false;
  let nextId = 1;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let plan: LoadPlan | null = null;
  let status: TranscriberStatus = { model: null, state: 'none' };
  const pending = new Map<number, Pending>();

  const terminate = () => {
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    }
    worker = null;
    started = false;
    status = { model: null, state: 'none' };
  };

  const settle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = pending.size === 0 && worker ? setTimeout(terminate, idleReleaseMs) : null;
  };

  const rejectAll = (errorFor: (request: Pending) => Error) => {
    const waiting = [...pending.values()];
    pending.clear();
    waiting.forEach(request => request.reject(errorFor(request)));
  };

  /** A worker that died takes its requests with it. */
  const workerDied = (message: string | undefined) => {
    const arrived = started;
    terminate();
    rejectAll(request => {
      if (isOutOfMemory(message ?? '')) return new VoiceInputError('memory', message);
      if (!arrived) return new VoiceInputError('worker', message || 'The script of the speech worker did not load');
      return new VoiceInputError(request.type === 'load' ? 'model' : 'failed', message || 'The speech worker stopped');
    });
    settle();
  };

  const ensureWorker = () => {
    if (worker) return worker;
    worker = createWorker();
    worker.onmessage = (event: MessageEvent<SpeechWorkerResponse>) => {
      const message = event.data;
      if (message.type === 'ready') {
        started = true;
        return;
      }
      const request = pending.get(message.id);
      if (!request) return;
      if (message.type === 'progress') {
        request.onProgress?.(message.progress);
        return;
      }
      if (message.type === 'error' && request.type === 'load') {
        // ONNX Runtime does not start again in a worker where it failed: trying again needs another one.
        terminate();
        rejectAll(() => new VoiceInputError(message.kind, message.detail));
        settle();
        return;
      }
      pending.delete(message.id);
      if (message.type === 'error') {
        request.reject(new VoiceInputError(message.kind, message.detail));
      } else {
        if (message.type === 'loaded') status = { model: message.model, state: 'loaded' };
        const result: Record<string, unknown> = { ...message };
        delete result.type;
        delete result.id;
        request.resolve(result as never);
      }
      settle();
    };
    // The next use starts another worker.
    worker.onerror = event => {
      event.preventDefault?.();
      workerDied(event.message);
    };
    return worker;
  };

  const request = <T>(message: SpeechWorkerRequest, transfer: Transferable[] = [], onProgress?: Pending['onProgress']) =>
    new Promise<T>((resolve, reject) => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = null;
      pending.set(message.id, { type: message.type, resolve: resolve as Pending['resolve'], reject, onProgress });
      try {
        ensureWorker().postMessage(message, transfer);
      } catch (error) {
        pending.delete(message.id);
        settle();
        reject(new VoiceInputError(message.type === 'load' ? 'worker' : 'failed', error instanceof Error ? error.message : String(error)));
      }
    });

  const release = () => {
    terminate();
    // What is still being recorded must not bring back, unasked, a model the user deleted.
    plan = null;
    rejectAll(() => new VoiceCancelled());
    settle();
  };

  return {
    load: (next, onProgress) => {
      const model = next.setups[0]?.model ?? null;
      // One model in memory at a time: another one starts in a worker of its own.
      if (status.model !== null && status.model !== model) release();
      plan = next;
      if (status.state === 'none') status = { model, state: 'loading' };
      return request<LoadedModel>({ type: 'load', id: nextId++, plan: next }, [], onProgress);
    },
    transcribe: (audio, languages) => {
      if (!plan) return Promise.reject(new VoiceCancelled());
      // The worker takes the samples over instead of copying them.
      const own = audio.byteOffset === 0 && audio.byteLength === audio.buffer.byteLength ? audio : audio.slice();
      return request({ type: 'transcribe', id: nextId++, plan, audio: own, languages: [...languages] }, [own.buffer as ArrayBuffer]);
    },
    status: () => status,
    release,
  };
}

let shared: SpeechTranscriber | null = null;

/** The page's transcriber, made on first use. It lets its model go when any tab deletes one. */
export function getSpeechTranscriber(): SpeechTranscriber {
  if (shared) return shared;
  shared = createWorkerTranscriber(
    () => new Worker(new URL('../workers/speech-transcriber.worker.ts', import.meta.url), { type: 'module', name: 'speech-transcriber' })
  );
  onModelDeleted(() => shared?.release());
  return shared;
}

/**
 * Whether this browser can record and transcribe here: a secure page with a microphone,
 * AudioWorklet to hear it as it comes, workers and WebAssembly.
 */
export function isVoiceInputSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext !== false &&
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof AudioContext !== 'undefined' &&
    typeof AudioWorkletNode !== 'undefined' &&
    typeof OfflineAudioContext !== 'undefined' &&
    typeof Worker !== 'undefined' &&
    typeof WebAssembly !== 'undefined'
  );
}

/** Brings the microphone's samples to the 16 kHz Whisper reads; the browser resamples them. */
export async function toWhisperRate(samples: Float32Array, sampleRate: number): Promise<Float32Array> {
  if (sampleRate === WHISPER_SAMPLE_RATE || samples.length === 0) return samples;
  const length = Math.max(1, Math.ceil((samples.length * WHISPER_SAMPLE_RATE) / sampleRate));
  const context = new OfflineAudioContext(1, length, WHISPER_SAMPLE_RATE);
  const buffer = context.createBuffer(1, samples.length, sampleRate);
  buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  source.start();
  const rendered = await context.startRendering();
  return rendered.getChannelData(0);
}
