import { MODEL_HOST, describeSetup, errorText, modelFailureKind, plainUrl, type FailedRequest } from './speech-model';
import {
  VoiceInputError,
  cleanTranscript,
  gateScores,
  isSilent,
  promptStep,
  splitIntoWindows,
  totalProgress,
  usesWebGpu,
  type DownloadProgress,
  type FileProgress,
  type WhisperPrompt,
  type WhisperSetup,
} from './voice-input';

/**
 * Whisper in the worker: loads the model once and transcribes recordings with it.
 * The library comes in as an argument, so tests run it with a fake model.
 */

/** Room for the text of a 30 s window: the decoder reads 448 tokens, prompt included. */
const MAX_NEW_TOKENS = 440;

interface Logits {
  data: Float32Array;
}

interface ScoresTensor {
  [batch: number]: Logits;
}

interface GenerationConfig {
  decoder_start_token_id: number;
  lang_to_id: Record<string, number>;
  task_to_id: Record<string, number>;
  no_timestamps_token_id: number;
  begin_suppress_tokens?: number[] | null;
}

interface WhisperModel {
  generation_config: GenerationConfig;
  generate(options: Record<string, unknown>): Promise<unknown>;
}

interface WhisperProcessor {
  (audio: Float32Array): Promise<{ input_features: unknown }>;
  tokenizer: { batch_decode(sequences: unknown, options: { skip_special_tokens: boolean }): string[] };
}

type ProgressInfo = { status: string; file?: string; loaded?: number; total?: number; files?: Record<string, FileProgress> };

interface LoadOptions {
  device?: unknown;
  dtype?: unknown;
  progress_callback?: (info: ProgressInfo) => void;
}

/** The parts of `@huggingface/transformers` the engine uses. */
export interface TransformersLib {
  env: {
    allowLocalModels: boolean;
    allowRemoteModels: boolean;
    remoteHost: string;
    fetch?: (input: string | URL, init?: RequestInit) => Promise<Response>;
  };
  AutoProcessor: { from_pretrained(model: string, options?: LoadOptions): Promise<unknown> };
  WhisperForConditionalGeneration: { from_pretrained(model: string, options?: LoadOptions): Promise<unknown> };
  LogitsProcessor: new () => object;
}

export interface LoadedModel {
  model: string;
  device: 'webgpu' | 'wasm';
}

export interface Transcription {
  text: string;
  /** The language Whisper heard, as a code such as `es`. */
  language: string | null;
}

/** What to load, as the page decided it: always one model, and how to run it. */
export interface LoadPlan {
  /** The ways to run the model, tried in turn. */
  setups: WhisperSetup[];
  /** The first one is in the browser's cache: reading it is no download to show. */
  stored?: boolean;
}

export interface SpeechEngine {
  /** Loads a model. Loading the one that is loaded, or loading, joins it; another one takes its place. */
  load(plan: LoadPlan, onProgress?: (progress: DownloadProgress) => void): Promise<LoadedModel>;
  /** Transcribes with the model of `plan`, loading it if it is not. */
  transcribe(plan: LoadPlan, audio: Float32Array, languages: readonly string[]): Promise<Transcription>;
}

/** Answers that mean something stands between the browser and the files, not that a file is missing. */
const isRefusal = (status: number) => status >= 400 && status !== 404;

export function createWhisperEngine(
  lib: TransformersLib,
  isOnline: () => boolean = () => typeof navigator === 'undefined' || navigator.onLine !== false
): SpeechEngine {
  // Models come from the Hugging Face Hub (its CDN serves the files) and stay in the browser's
  // cache; nothing is asked of SPHERE. ONNX Runtime's WASM comes from jsDelivr, as Transformers.js sets it.
  lib.env.allowLocalModels = false;
  lib.env.allowRemoteModels = true;
  lib.env.remoteHost = MODEL_HOST;

  // The library hides some failed requests (the runtime's) behind other errors, so they are noted here.
  let failedRequests: FailedRequest[] = [];
  const libraryFetch = lib.env.fetch;
  if (libraryFetch) {
    lib.env.fetch = async (input, init) => {
      const url = plainUrl(String(input));
      try {
        const response = await libraryFetch(input, init);
        if (isRefusal(response.status)) failedRequests.push({ url: plainUrl(response.url || url), reason: `HTTP ${response.status}` });
        return response;
      } catch (error) {
        failedRequests.push({ url, reason: errorText(error) });
        throw error;
      }
    };
  }

  type Ready = { model: WhisperModel; processor: WhisperProcessor; loaded: LoadedModel };
  let loading: Promise<Ready> | null = null;
  let loadingModel: string | null = null;
  let lastProgress: DownloadProgress | null = null;
  const listeners = new Set<(progress: DownloadProgress) => void>();

  /** A logits processor that writes the prompt and lets Whisper pick the language. */
  const promptGate = (prompt: WhisperPrompt) => {
    const Base = lib.LogitsProcessor as new () => object;
    class PromptGate extends Base {
      _call(inputIds: unknown[][], logits: ScoresTensor) {
        inputIds.forEach((ids, batch) => gateScores(logits[batch].data, promptStep(ids.length, prompt)));
        return logits;
      }
    }
    return new PromptGate();
  };

  const loadWith = async (setup: WhisperSetup, stored: boolean): Promise<Ready> => {
    // Transformers.js 4.3 lists the encoder's file under the session name `model` but loads it as
    // `encoder_model`: both keys, so its download total names the file it loads.
    const device = { ...setup.device, model: setup.device.encoder_model };
    const dtype = { ...setup.dtype, model: setup.dtype.encoder_model };
    const files: Record<string, FileProgress> = {};
    const onProgress = (info: ProgressInfo) => {
      if (info.status === 'progress_total' && info.files) Object.assign(files, info.files);
      else if (info.status === 'progress' && info.file) files[info.file] = { loaded: info.loaded ?? 0, total: info.total ?? 0 };
      else return;
      const total = totalProgress(files);
      lastProgress = total;
      listeners.forEach(listener => listener(total));
    };
    // The processor (tokenizer and features, ~3 MB) first, then the model, whose files are announced together.
    // Without a callback nothing asks the Hub for file sizes either.
    const progress_callback = stored ? undefined : onProgress;
    const processor = (await lib.AutoProcessor.from_pretrained(setup.model, { progress_callback })) as WhisperProcessor;
    const model = (await lib.WhisperForConditionalGeneration.from_pretrained(setup.model, { device, dtype, progress_callback })) as WhisperModel;
    return { model, processor, loaded: { model: setup.model, device: usesWebGpu(setup) ? 'webgpu' : 'wasm' } };
  };

  /** Tries the setups in turn. All of them are the same model: another one is the user's to choose. */
  const loadPlan = async ({ setups, stored = false }: LoadPlan): Promise<Ready> => {
    failedRequests = [];
    const attempts: string[] = [];
    let failure: unknown;
    for (const [index, setup] of setups.entries()) {
      try {
        return await loadWith(setup, stored && index === 0);
      } catch (error) {
        failure = error;
        attempts.push(`${describeSetup(setup)}: ${errorText(error)}`);
        console.warn(`Speech model ${describeSetup(setup)} could not be loaded`, error);
        // Another way to run it needs downloads too, and would hide why this one failed.
        if (['download', 'interrupted', 'offline'].includes(modelFailureKind(error, failedRequests, isOnline()))) break;
      }
    }
    const requests = failedRequests.map(({ url, reason }) => `${url} (${reason})`);
    throw new VoiceInputError(
      modelFailureKind(failure, failedRequests, isOnline()),
      [...attempts, ...(requests.length ? [`Requests that failed: ${[...new Set(requests)].join('; ')}`] : [])].join('\n')
    );
  };

  const ensureLoaded = (plan: LoadPlan) => {
    const wanted = plan.setups[0]?.model ?? null;
    if (loading && loadingModel === wanted) return loading;
    lastProgress = null;
    loadingModel = wanted;
    const current = loadPlan(plan).catch(error => {
      // The next use tries again: the download may have failed for a moment.
      if (loading === current) loading = null;
      throw error;
    });
    loading = current;
    return current;
  };

  return {
    async load(plan, onProgress) {
      const current = ensureLoaded(plan);
      if (onProgress) {
        listeners.add(onProgress);
        // Whoever joins a download on its way sees where it is.
        if (lastProgress) onProgress(lastProgress);
      }
      try {
        return (await current).loaded;
      } finally {
        if (onProgress) listeners.delete(onProgress);
      }
    },

    async transcribe(plan, audio, languages) {
      const { model, processor } = await ensureLoaded(plan);
      const config = model.generation_config;
      const languageIds = (codes: readonly string[]) =>
        codes.map(code => config.lang_to_id[`<|${code}|>`]).filter((id): id is number => typeof id === 'number');
      const candidates = languageIds(languages);
      const prompt: Omit<WhisperPrompt, 'languageIds'> = {
        transcribeId: config.task_to_id.transcribe,
        noTimestampsId: config.no_timestamps_token_id,
        beginSuppressIds: config.begin_suppress_tokens ?? [],
      };
      const codeOf = (id: number) =>
        Object.entries(config.lang_to_id)
          .find(([, value]) => value === id)?.[0]
          .replace(/[<|>]/g, '') ?? null;

      const texts: string[] = [];
      let language: string | null = null;
      for (const window of splitIntoWindows(audio)) {
        if (isSilent(window)) continue;
        const { input_features } = await processor(window);
        // The first window detects the language; the rest keep it.
        const allowed = language ? languageIds([language]) : candidates;
        const sequences = await model.generate({
          inputs: input_features,
          decoder_input_ids: [config.decoder_start_token_id],
          logits_processor: [promptGate({ ...prompt, languageIds: allowed.length ? allowed : languageIds(['en']) })],
          max_new_tokens: MAX_NEW_TOKENS,
        });
        const ids = (sequences as { tolist(): Array<Array<number | bigint>> }).tolist()[0] ?? [];
        language ??= ids[1] !== undefined ? codeOf(Number(ids[1])) : null;
        const [text] = processor.tokenizer.batch_decode(sequences, { skip_special_tokens: true });
        if (text?.trim()) texts.push(text);
      }
      if (texts.length === 0) throw new VoiceInputError('no-speech');
      return { text: cleanTranscript(texts.join(' ')), language };
    },
  };
}
