import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWhisperEngine, type TransformersLib } from './whisper-engine';
import { modelPlan, type ModelChoice } from './speech-model';
import { VoiceInputError, type DeviceCapabilities, type DownloadProgress } from './voice-input';

/**
 * A fake Whisper: a vocabulary of 64 tokens, a decoder that picks the highest score at each
 * step after the engine's logits processors run, and a tokenizer that skips the special ones.
 */
const SOT = 10;
const EOT = 5;
const SPACE = 1;
const LANG = { en: 20, es: 21, fr: 22 } as const;
const TRANSCRIBE = 30;
const TRANSLATE = 31;
const NO_TIMESTAMPS = 40;
const WORDS: Record<number, string> = { 50: 'Añade', 51: ' un', 52: ' plan', 53: ' Add', 54: ' more' };
const VOCABULARY = 64;

/** What the fake model "hears" in one window: how much it likes each language, and its words. */
interface Heard {
  languages: Partial<Record<keyof typeof LANG, number>>;
  words: number[];
  /** Whisper likes to open with a space or end of text, which the prompt forbids. */
  opensWithSpace?: boolean;
}

interface Processor {
  _call(inputIds: number[][], logits: Array<{ data: Float32Array }>): unknown;
}

function fakeLib({
  heard = [],
  failOn,
  fetch,
}: {
  heard?: Heard[];
  /** What a load throws, if it does. */
  failOn?: (load: { name: string; device: Record<string, string> }) => string | false;
  fetch?: (input: string | URL) => Promise<Response>;
}) {
  const generateCalls: Array<Record<string, unknown>> = [];
  const sequences: number[][] = [];
  const modelLoads: Array<Record<string, unknown>> = [];
  const processorLoads: Array<Record<string, unknown>> = [];

  const model = {
    generation_config: {
      decoder_start_token_id: SOT,
      lang_to_id: { '<|en|>': LANG.en, '<|es|>': LANG.es, '<|fr|>': LANG.fr },
      task_to_id: { transcribe: TRANSCRIBE, translate: TRANSLATE },
      no_timestamps_token_id: NO_TIMESTAMPS,
      begin_suppress_tokens: [SPACE, EOT],
    },
    async generate(options: Record<string, unknown>) {
      generateCalls.push(options);
      const window = heard[Math.min(generateCalls.length - 1, heard.length - 1)];
      const ids = [...(options.decoder_input_ids as number[])];
      const processors = options.logits_processor as Processor[];
      let word = 0;
      while (ids.length < 20) {
        const scores = new Float32Array(VOCABULARY).fill(-5);
        // Left alone, the model would translate, with timestamps, and open with a space.
        scores[TRANSLATE] = 4;
        scores[TRANSCRIBE] = -Infinity;
        if (ids.length === 1) for (const [code, score] of Object.entries(window.languages)) scores[LANG[code as keyof typeof LANG]] = score!;
        if (window.opensWithSpace && ids.length === 4) scores[SPACE] = 9;
        if (ids.length >= 4) scores[word < window.words.length ? window.words[word] : EOT] = 8;
        processors.forEach(processor => processor._call([ids], [{ data: scores }]));
        const next = scores.indexOf(Math.max(...scores));
        ids.push(next);
        if (ids.length > 4 && next === window.words[word]) word++;
        if (next === EOT) break;
      }
      sequences.push(ids);
      return { ids, tolist: () => [ids] };
    },
  };

  const processor = Object.assign(async (audio: Float32Array) => ({ input_features: audio }), {
    tokenizer: {
      batch_decode: (sequences: { ids: number[] }) => [sequences.ids.map(id => WORDS[id] ?? '').join('')],
    },
  });

  class LogitsProcessor {}

  const lib = {
    env: { allowLocalModels: true, allowRemoteModels: false, remoteHost: 'https://example.test/', fetch },
    LogitsProcessor,
    AutoProcessor: {
      from_pretrained: vi.fn(async (_name: string, options: Record<string, unknown> = {}) => {
        processorLoads.push(options);
        return processor;
      }),
    },
    WhisperForConditionalGeneration: {
      from_pretrained: vi.fn(async (name: string, options: Record<string, unknown> = {}) => {
        modelLoads.push({ name, ...options });
        if (fetch) await lib.env.fetch?.('https://huggingface.co/model.onnx').catch(() => undefined);
        const failure = failOn?.({ name, device: options.device as Record<string, string> });
        if (failure) throw new Error(failure);
        const callback = options.progress_callback as ((info: unknown) => void) | undefined;
        callback?.({
          status: 'progress_total',
          files: { 'onnx/encoder.onnx': { loaded: 0, total: 40 }, 'onnx/decoder.onnx': { loaded: 0, total: 60 } },
        });
        callback?.({ status: 'progress', file: 'onnx/encoder.onnx', loaded: 40, total: 40 });
        callback?.({ status: 'progress', file: 'onnx/decoder.onnx', loaded: 30, total: 60 });
        callback?.({ status: 'done', file: 'onnx/decoder.onnx' });
        return model;
      }),
    },
  };
  return { lib: lib as unknown as TransformersLib, generateCalls, sequences, modelLoads, processorLoads };
}

const GPU: DeviceCapabilities = { webgpu: true, shaderF16: true, deviceMemory: 8 };
const CPU: DeviceCapabilities = { webgpu: false, shaderF16: false };
/** What the page asks the engine to load. */
const plan = (device: DeviceCapabilities, choice: ModelChoice = 'auto', stored = false) => ({ setups: modelPlan(choice, device).setups, stored });

/** `seconds` of a tone loud enough to count as speech, or of silence. */
const audio = (seconds: number, amplitude = 0.2) => {
  const samples = new Float32Array(seconds * 16_000);
  for (let i = 0; i < samples.length; i++) samples[i] = amplitude * Math.sin(i / 8);
  return samples;
};

afterEach(() => vi.restoreAllMocks());

describe('whisper engine', () => {
  it('lets Whisper pick the language among the candidates and writes the prompt itself', async () => {
    // French sounds likeliest, but only Spanish and English are asked for; left alone the model
    // would also translate and open with a space.
    const { lib, generateCalls, sequences } = fakeLib({
      heard: [{ languages: { fr: 7, es: 6, en: 2 }, words: [50, 51, 52], opensWithSpace: true }],
    });
    const engine = createWhisperEngine(lib, () => true);

    const result = await engine.transcribe(plan(CPU), audio(3), ['es', 'en']);

    expect(result).toEqual({ text: 'Añade un plan', language: 'es' });
    expect(generateCalls).toHaveLength(1);
    expect(generateCalls[0]).toMatchObject({ decoder_input_ids: [SOT], max_new_tokens: 440 });
    // Start, Spanish, transcribe, no timestamps, then the words with no leading space.
    expect(sequences[0]).toEqual([SOT, LANG.es, TRANSCRIBE, NO_TIMESTAMPS, 50, 51, 52, EOT]);
  });

  it('reads English when English is what it hears', async () => {
    const { lib, sequences } = fakeLib({ heard: [{ languages: { es: 3, en: 6 }, words: [53, 54] }] });
    const engine = createWhisperEngine(lib, () => true);

    await expect(engine.transcribe(plan(CPU), audio(2), ['es', 'en'])).resolves.toEqual({ text: 'Add more', language: 'en' });
    expect(sequences[0].slice(0, 4)).toEqual([SOT, LANG.en, TRANSCRIBE, NO_TIMESTAMPS]);
  });

  it('keeps the language of the first window for the rest of a long recording', async () => {
    const { lib, generateCalls, sequences } = fakeLib({
      heard: [
        { languages: { es: 6, en: 5 }, words: [50, 51] },
        // The second window sounds more like English: it is still read as Spanish.
        { languages: { en: 9, es: 1 }, words: [52] },
      ],
    });
    const engine = createWhisperEngine(lib, () => true);

    const result = await engine.transcribe(plan(CPU), audio(40), ['es', 'en']);

    expect(generateCalls).toHaveLength(2);
    expect(sequences[1][1]).toBe(LANG.es);
    expect(result).toEqual({ text: 'Añade un plan', language: 'es' });
  });

  it('skips silent windows and reports a recording with no speech', async () => {
    const { lib, generateCalls } = fakeLib({ heard: [{ languages: { es: 6 }, words: [50] }] });
    const engine = createWhisperEngine(lib, () => true);

    await expect(engine.transcribe(plan(CPU), audio(5, 0), ['es', 'en'])).rejects.toMatchObject({ kind: 'no-speech' });
    expect(generateCalls).toHaveLength(0);
  });

  it('reports no speech when Whisper hears no words', async () => {
    const { lib } = fakeLib({ heard: [{ languages: { es: 6 }, words: [] }] });
    const engine = createWhisperEngine(lib, () => true);

    await expect(engine.transcribe(plan(CPU), audio(2), ['es'])).rejects.toBeInstanceOf(VoiceInputError);
  });

  it('runs the encoder on WebGPU and the decoder on the CPU, naming the encoder under both session keys', async () => {
    const { lib, modelLoads } = fakeLib({});
    const engine = createWhisperEngine(lib);

    await expect(engine.load(plan(GPU))).resolves.toEqual({ model: 'onnx-community/whisper-base', device: 'webgpu' });
    expect(modelLoads[0]).toMatchObject({
      name: 'onnx-community/whisper-base',
      device: { encoder_model: 'webgpu', model: 'webgpu', decoder_model_merged: 'wasm' },
      dtype: { encoder_model: 'fp16', model: 'fp16', decoder_model_merged: 'q8' },
    });
    // Straight from the Hugging Face Hub, never through SPHERE.
    expect(lib.env).toMatchObject({ allowLocalModels: false, allowRemoteModels: true, remoteHost: 'https://huggingface.co/' });
  });

  it('follows the download across the model files, and shows whoever joins it where it is', async () => {
    const { lib } = fakeLib({});
    const engine = createWhisperEngine(lib);
    const seen: DownloadProgress[] = [];
    const joined: DownloadProgress[] = [];

    await engine.load(plan(CPU), progress => seen.push(progress));
    await engine.load(plan(CPU), progress => joined.push(progress));

    expect(seen).toEqual([
      { loaded: 0, total: 100 },
      { loaded: 40, total: 100 },
      { loaded: 70, total: 100 },
    ]);
    expect(joined).toEqual([{ loaded: 70, total: 100 }]);
  });

  it('shows no download for a model already in the browser', async () => {
    const { lib, modelLoads, processorLoads } = fakeLib({});
    const engine = createWhisperEngine(lib);
    const seen: DownloadProgress[] = [];

    await engine.load(plan(CPU, 'auto', true), progress => seen.push(progress));

    expect(seen).toEqual([]);
    expect(modelLoads[0].progress_callback).toBeUndefined();
    expect(processorLoads[0].progress_callback).toBeUndefined();
  });

  it('loads the model once for every caller, and another one when asked for it', async () => {
    const { lib, modelLoads } = fakeLib({ heard: [{ languages: { es: 6 }, words: [50] }] });
    const engine = createWhisperEngine(lib);

    await Promise.all([engine.load(plan(CPU)), engine.load(plan(CPU)), engine.transcribe(plan(CPU), audio(1), ['es'])]);
    expect(lib.WhisperForConditionalGeneration.from_pretrained).toHaveBeenCalledTimes(1);
    expect(lib.AutoProcessor.from_pretrained).toHaveBeenCalledTimes(1);

    await expect(engine.load(plan(CPU, 'tiny'))).resolves.toEqual({ model: 'onnx-community/whisper-tiny', device: 'wasm' });
    expect(modelLoads).toHaveLength(2);
  });

  it('falls back to the CPU when the GPU refuses the model, showing what that downloads', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { lib, modelLoads } = fakeLib({ failOn: ({ device }) => device.encoder_model === 'webgpu' && 'No adapter for this model' });
    const engine = createWhisperEngine(lib);
    const seen: DownloadProgress[] = [];

    await expect(engine.load(plan(GPU, 'auto', true), progress => seen.push(progress))).resolves.toEqual({
      model: 'onnx-community/whisper-base',
      device: 'wasm',
    });
    expect(modelLoads.map(load => (load.device as Record<string, string>).encoder_model)).toEqual(['webgpu', 'wasm']);
    // Only the first one was in the browser.
    expect(seen.length).toBeGreaterThan(0);
  });

  it('never changes Whisper Base for Whisper Tiny: it says why it does not run', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { lib, modelLoads } = fakeLib({ failOn: () => 'std::bad_alloc' });
    const engine = createWhisperEngine(lib);

    const failure = await engine.load(plan(GPU)).catch(error => error as VoiceInputError);

    expect(failure).toMatchObject({ kind: 'memory' });
    expect(modelLoads.map(load => load.name)).toEqual(['onnx-community/whisper-base', 'onnx-community/whisper-base']);
    // Both ways to run it are in the details.
    expect((failure as VoiceInputError).detail).toBe(
      'onnx-community/whisper-base (encoder webgpu fp16, decoder wasm q8): Error: std::bad_alloc\n' +
        'onnx-community/whisper-base (encoder wasm q8, decoder wasm q8): Error: std::bad_alloc'
    );
  });

  it('tells a blocked download, names what was blocked and tries again on the next use', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let blocked = true;
    const { lib, modelLoads } = fakeLib({
      // The library hides a runtime that did not arrive behind another error.
      failOn: () => blocked && 'no available backend found. ERR: [wasm] null',
      fetch: async () => {
        if (blocked) throw new TypeError('Failed to fetch');
        return new Response('');
      },
    });
    const engine = createWhisperEngine(lib, () => true);

    const failure = await engine.load(plan(GPU)).catch(error => error as VoiceInputError);
    expect(failure).toMatchObject({ kind: 'download' });
    expect((failure as VoiceInputError).detail).toContain('Requests that failed: https://huggingface.co/model.onnx (TypeError: Failed to fetch)');
    // The CPU would need downloads too: it is not tried.
    expect(modelLoads).toHaveLength(1);

    blocked = false;
    await expect(engine.load(plan(GPU))).resolves.toMatchObject({ device: 'webgpu' });
  });

  it('counts an answer that refuses the file, without its signature, but not a missing one', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const answering = (status: number) => {
      const response = new Response('', { status });
      Object.defineProperty(response, 'url', { value: 'https://us.aws.cdn.hf.co/file?Signature=secret' });
      return fakeLib({ failOn: () => 'Something else', fetch: async () => response });
    };

    const refused = await createWhisperEngine(answering(403).lib, () => true).load(plan(CPU)).catch(error => error as VoiceInputError);
    expect(refused).toMatchObject({ kind: 'download' });
    expect((refused as VoiceInputError).detail).toContain('https://us.aws.cdn.hf.co/file (HTTP 403)');

    await expect(createWhisperEngine(answering(404).lib, () => true).load(plan(CPU))).rejects.toMatchObject({ kind: 'model' });
  });

  it('tells being offline from being blocked', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { lib } = fakeLib({ failOn: () => 'Failed to fetch' });

    await expect(createWhisperEngine(lib, () => false).load(plan(CPU))).rejects.toMatchObject({ kind: 'offline' });
  });
});
