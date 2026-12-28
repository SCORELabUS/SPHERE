import {
  WHISPER_BASE,
  WHISPER_TINY,
  whisperModelFor,
  whisperSetups,
  type DeviceCapabilities,
  type VoiceErrorKind,
  type WhisperDtype,
  type WhisperSetup,
} from './voice-input.ts';

/**
 * The speech models as the user deals with them: which one this browser uses, what each one
 * downloads and takes, and why one failed. Nothing here touches the browser.
 */

export type WhisperSize = 'base' | 'tiny';
/** `auto` is the model SPHERE recommends for the device. */
export type ModelChoice = 'auto' | WhisperSize;

export interface WhisperModelInfo {
  size: WhisperSize;
  id: string;
  name: string;
  about: string;
}

export const WHISPER_MODELS: Record<WhisperSize, WhisperModelInfo> = {
  base: { size: 'base', id: WHISPER_BASE, name: 'Whisper Base', about: 'More accurate, above all in Spanish.' },
  tiny: { size: 'tiny', id: WHISPER_TINY, name: 'Whisper Tiny', about: 'Half the download and lighter to run, with more mistakes.' },
};
export const WHISPER_SIZES: readonly WhisperSize[] = ['base', 'tiny'];

/** Where the models come from: the Hugging Face Hub, which serves their files from its CDN. */
export const MODEL_HOST = 'https://huggingface.co/';
/** The Cache API store Transformers.js keeps the models in. */
export const MODEL_CACHE = 'transformers-cache';

/**
 * ONNX Runtime, which runs both models: Transformers.js takes it from jsDelivr, compressed,
 * and keeps it with the models.
 */
export const RUNTIME_PREFIX = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@';
export const RUNTIME_DOWNLOAD_BYTES = 4_721_108;

/** Bytes of each file, as Hugging Face serves them. They only tell the user what to expect. */
const TEXT_FILES: Record<string, number> = {
  'tokenizer.json': 2_480_466,
  'tokenizer_config.json': 282_682,
  'config.json': 2_243,
  'generation_config.json': 3_832,
  'preprocessor_config.json': 339,
};
const ENCODER_BYTES: Record<WhisperSize, Record<WhisperDtype, number>> = {
  base: { fp32: 82_468_078, fp16: 41_332_612, q8: 23_201_314 },
  tiny: { fp32: 32_904_992, fp16: 16_519_192, q8: 10_124_990 },
};
const DECODER_BYTES: Record<WhisperSize, number> = { base: 53_693_315, tiny: 30_719_241 };
const DTYPE_SUFFIX: Record<WhisperDtype, string> = { fp32: '', fp16: '_fp16', q8: '_quantized' };

export const sizeOfModel = (id: string): WhisperSize => (id === WHISPER_TINY ? 'tiny' : 'base');

/** The address of a model's files, which is also their key in the browser's cache. */
export const modelPrefix = (size: WhisperSize): string => `${MODEL_HOST}${WHISPER_MODELS[size].id}/resolve/`;

export interface ModelFile {
  url: string;
  bytes: number;
}

/** The files a setup needs. */
export function modelFiles(setup: WhisperSetup): ModelFile[] {
  const size = sizeOfModel(setup.model);
  const { encoder_model: encoder, decoder_model_merged: decoder } = setup.dtype;
  const files: Record<string, number> = {
    ...TEXT_FILES,
    [`onnx/encoder_model${DTYPE_SUFFIX[encoder]}.onnx`]: ENCODER_BYTES[size][encoder],
    [`onnx/decoder_model_merged${DTYPE_SUFFIX[decoder]}.onnx`]: DECODER_BYTES[size],
  };
  return Object.entries(files).map(([file, bytes]) => ({ url: `${modelPrefix(size)}main/${file}`, bytes }));
}

/** What a setup downloads the first time, the runtime included. */
export const downloadBytes = (setup: WhisperSetup): number =>
  modelFiles(setup).reduce((sum, file) => sum + file.bytes, RUNTIME_DOWNLOAD_BYTES);

export interface ModelPlan {
  size: WhisperSize;
  /** How to run it, in the order to try: on the GPU where there is one, then on the CPU. Always the same model. */
  setups: WhisperSetup[];
  /** The model recommended for this device. */
  recommended: WhisperSize;
  /** False when the model is more than this device is expected to take. */
  fits: boolean;
}

export const recommendedSize = (capabilities: DeviceCapabilities): WhisperSize => sizeOfModel(whisperModelFor(capabilities));

/** The model a choice means on this device. A choice is kept even where the model may not fit: `fits` tells. */
export function modelPlan(choice: ModelChoice, capabilities: DeviceCapabilities): ModelPlan {
  const recommended = recommendedSize(capabilities);
  const size = choice === 'auto' ? recommended : choice;
  return {
    size,
    setups: whisperSetups(capabilities, WHISPER_MODELS[size].id),
    recommended,
    fits: size === 'tiny' || recommended === 'base',
  };
}

/** Said wherever Whisper Base is picked on a device it may be too much for. */
export const BASE_MAY_NOT_FIT =
  'Whisper Base may be too much for this device: it can be slow, or run out of memory. Whisper Tiny is recommended here.';

/** Settings → AI models → Voice input. They are this browser's, since the model lives in it. */
export interface VoiceSettings {
  enabled: boolean;
  model: ModelChoice;
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = { enabled: true, model: 'auto' };
/** Opens Settings → AI models at its voice input block, as `SettingsPage` reads it. */
export const VOICE_SETTINGS_PATH = '/me/settings?section=voice-input';

/** Reads stored settings, whatever they hold. */
export function parseVoiceSettings(stored: string | null): VoiceSettings {
  if (!stored) return DEFAULT_VOICE_SETTINGS;
  try {
    const value = JSON.parse(stored) as Partial<VoiceSettings> | null;
    return {
      enabled: value?.enabled !== false,
      model: value?.model === 'base' || value?.model === 'tiny' ? value.model : 'auto',
    };
  } catch {
    return DEFAULT_VOICE_SETTINGS;
  }
}

/** A request for the model that got no usable answer. */
export interface FailedRequest {
  url: string;
  reason: string;
}

/** An address as it can be shown: without the signature the CDN's carry. */
export const plainUrl = (url: string): string => url.split(/[?#]/)[0];

export const errorText = (error: unknown): string => {
  if (error instanceof Error) return error.name && !error.message.startsWith(error.name) ? `${error.name}: ${error.message}` : error.message;
  return typeof error === 'string' ? error : String(error);
};

const OUT_OF_MEMORY =
  /out of memory|could not allocate|failed to allocate|allocation fail|allocation of .* failed|bad_alloc|not enough memory|insufficient memory|invalid (typed )?array length/i;
/** How Chromium, Firefox and Safari word a download that began and did not end. */
const CUT_SHORT = /network error|error in body stream|network connection was lost/i;
/** How they word a request that never got an answer, and Transformers.js a refused one. */
const NOT_DOWNLOADED =
  /failed to fetch|networkerror|load failed|dynamically imported module|importing a module script failed|while trying to load file|could not locate file|unauthorized access|forbidden access/i;

/** Whether an error says there was no memory left. */
export const isOutOfMemory = (error: unknown): boolean => OUT_OF_MEMORY.test(errorText(error));

/**
 * Why a model did not load, from what the library threw and the requests that failed
 * meanwhile. A runtime that could not be downloaded comes as "no available backend found",
 * so the requests count even when the error does not mention them.
 */
export function modelFailureKind(error: unknown, failedRequests: readonly FailedRequest[], online: boolean): VoiceErrorKind {
  if (isOutOfMemory(error)) return 'memory';
  const text = errorText(error);
  if (failedRequests.length > 0 || NOT_DOWNLOADED.test(text)) return online ? 'download' : 'offline';
  if (CUT_SHORT.test(text)) return online ? 'interrupted' : 'offline';
  return 'model';
}

/** The setup in a few words, for the technical details. */
export const describeSetup = ({ model, device, dtype }: WhisperSetup): string =>
  `${model} (encoder ${device.encoder_model} ${dtype.encoder_model}, decoder ${device.decoder_model_merged} ${dtype.decoder_model_merged})`;

export interface FailureReport {
  kind: VoiceErrorKind;
  /** What was being done: opening the microphone, loading the model... */
  step?: string;
  detail?: string;
  model?: string;
  capabilities?: DeviceCapabilities | null;
  online?: boolean;
  userAgent?: string;
  when?: Date;
}

/** The technical details of a failure, to copy into a report. They hold nothing the user said or typed. */
export function failureReport({ kind, step, detail, model, capabilities, online, userAgent, when = new Date() }: FailureReport): string {
  const device = capabilities
    ? [
        `WebGPU ${capabilities.webgpu ? `yes${capabilities.shaderF16 ? ' (shader-f16)' : ''}` : 'no'}`,
        capabilities.deviceMemory ? `memory ${capabilities.deviceMemory} GB` : null,
        capabilities.cores ? `${capabilities.cores} cores` : null,
        capabilities.mobile ? 'phone or tablet' : null,
      ]
        .filter(Boolean)
        .join(', ')
    : null;
  return [
    `SPHERE voice input: ${kind}${step ? ` while ${step}` : ''}`,
    `When: ${when.toISOString()}`,
    model ? `Model: ${model}` : null,
    detail ? `Error: ${detail}` : null,
    online === undefined ? null : `Online: ${online ? 'yes' : 'no'}`,
    device ? `Device: ${device}` : null,
    userAgent ? `Browser: ${userAgent}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}
