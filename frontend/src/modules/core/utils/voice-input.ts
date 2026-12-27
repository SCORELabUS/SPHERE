/**
 * Voice input: what recording and transcribing speech decide without a browser.
 * Speech is transcribed in the speaker's own browser with Whisper (Transformers.js),
 * so the audio never leaves the device and the server does nothing.
 */

/** Longest recording; it stops by itself then. */
export const MAX_RECORDING_SECONDS = 60;
/** Whisper hears 16 kHz mono audio. */
export const WHISPER_SAMPLE_RATE = 16_000;
/** Whisper reads at most 30 seconds at a time. */
export const WHISPER_WINDOW_SECONDS = 30;
/** A longer recording is cut at the quietest moment of the last seconds of each window. */
const PAUSE_SEARCH_SECONDS = 5;
/** Recordings with nothing louder than this (RMS of a 50 ms frame) are taken as silence. */
export const SILENCE_RMS = 0.01;
const FRAME_SECONDS = 0.05;

/**
 * Live transcription: while the user speaks, what was said so far is transcribed again and
 * again, and the text grows in the message box. The first pass waits for this much audio,
 * and each next one for this much more.
 */
export const LIVE_FIRST_PASS_SECONDS = 1;
export const LIVE_PASS_NEW_SECONDS = 0.8;
/**
 * The language a live pass hears holds for the next ones once it read this much audio.
 * With less, "Añade" can pass for English, and Whisper would then translate the rest.
 */
export const LIVE_LANGUAGE_SECONDS = 4;
/**
 * Once the part not yet fixed is this long, it is fixed up to its quietest moment between
 * `LIVE_COMMIT_MIN_SECONDS` and `LIVE_COMMIT_MARGIN_SECONDS` before its end, so each pass
 * reads at most a few sentences and stays quick.
 */
export const LIVE_COMMIT_SECONDS = 12;
const LIVE_COMMIT_MIN_SECONDS = 6;
const LIVE_COMMIT_MARGIN_SECONDS = 1.5;

/** Languages Whisper always may pick among, besides the browser's. */
export const DEFAULT_LANGUAGES = ['es', 'en'] as const;
const BROWSER_LANGUAGES = 2;

/** The multilingual Whisper models, from the Hugging Face Hub. */
export const WHISPER_BASE = 'onnx-community/whisper-base';
export const WHISPER_TINY = 'onnx-community/whisper-tiny';

/** Below this much memory (as `navigator.deviceMemory` says) any device gets whisper-tiny. */
export const TINY_MEMORY_GB = 2;
/**
 * Without a GPU, whisper-base runs on one CPU core: it needs at least this much memory and
 * this many cores, or the device gets whisper-tiny. Brave reports part of the real values
 * against fingerprinting (4, 8 or 16 GB on a 16 GB machine), so these stay low.
 */
export const BASE_ON_CPU_MEMORY_GB = 4;
export const BASE_ON_CPU_CORES = 4;

export type WhisperDevice = 'webgpu' | 'wasm';
export type WhisperDtype = 'fp32' | 'fp16' | 'q8';
export type WhisperSession = 'encoder_model' | 'decoder_model_merged';

export interface WhisperSetup {
  model: string;
  device: Record<WhisperSession, WhisperDevice>;
  dtype: Record<WhisperSession, WhisperDtype>;
}

export interface DeviceCapabilities {
  /** A WebGPU adapter was granted. */
  webgpu: boolean;
  /** The adapter computes in 16-bit floats (`shader-f16`). */
  shaderF16: boolean;
  /** `navigator.deviceMemory`, in GB, where the browser tells it. */
  deviceMemory?: number;
  /** `navigator.hardwareConcurrency`. */
  cores?: number;
  /** A phone or a tablet, as the page tells it (`isMobileDevice`). */
  mobile?: boolean;
}

const known = (value: number | undefined): value is number => value !== undefined && value > 0;

/**
 * whisper-base where the device can take it, for its better Spanish; whisper-tiny (about half
 * the download and memory) on phones and tablets, on devices with little memory, and on weak
 * computers without a GPU.
 */
export function whisperModelFor({ webgpu, deviceMemory, cores, mobile }: DeviceCapabilities): string {
  if (mobile) return WHISPER_TINY;
  if (known(deviceMemory) && deviceMemory < TINY_MEMORY_GB) return WHISPER_TINY;
  if (!webgpu && ((known(deviceMemory) && deviceMemory < BASE_ON_CPU_MEMORY_GB) || (known(cores) && cores < BASE_ON_CPU_CORES))) {
    return WHISPER_TINY;
  }
  return WHISPER_BASE;
}

/**
 * The model and where each half runs. The encoder, which reads the whole 30 s window, runs
 * on the GPU when there is one; the decoder, a token at a time, stays on the CPU with 8-bit
 * weights (51 MB for base, against 118 MB of its 4-bit GPU version).
 */
export function whisperSetup(capabilities: DeviceCapabilities, model = whisperModelFor(capabilities)): WhisperSetup {
  const { webgpu, shaderF16 } = capabilities;
  if (!webgpu) {
    return { model, device: { encoder_model: 'wasm', decoder_model_merged: 'wasm' }, dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' } };
  }
  return {
    model,
    device: { encoder_model: 'webgpu', decoder_model_merged: 'wasm' },
    dtype: { encoder_model: shaderF16 ? 'fp16' : 'fp32', decoder_model_merged: 'q8' },
  };
}

/** Whether any half of a setup runs on the GPU, so it can fall back to the CPU. */
export const usesWebGpu = (setup: WhisperSetup): boolean => Object.values(setup.device).includes('webgpu');

/**
 * The setups to try in turn: the one for the device, then the same model on the CPU, since a
 * GPU may refuse it. Never another model: the user chose this one, or agreed to download it.
 */
export function whisperSetups(capabilities: DeviceCapabilities, model = whisperModelFor(capabilities)): WhisperSetup[] {
  const preferred = whisperSetup(capabilities, model);
  return usesWebGpu(preferred) ? [preferred, whisperSetup({ ...capabilities, webgpu: false }, model)] : [preferred];
}

export type DevicePlatform = 'android' | 'ios' | 'windows' | 'mac' | 'other';

/** The parts of `navigator` that tell the device apart. */
export interface NavigatorHints {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  userAgentData?: { mobile?: boolean; platform?: string };
}

/** The operating system, to suggest its own dictation. An iPad says it is a Mac, but has a touch screen. */
export function devicePlatform({ userAgent = '', platform = '', maxTouchPoints = 0, userAgentData }: NavigatorHints): DevicePlatform {
  const hinted = userAgentData?.platform?.toLowerCase() ?? '';
  if (hinted === 'android' || /android/i.test(userAgent)) return 'android';
  if (hinted === 'ios' || /iphone|ipad|ipod/i.test(userAgent)) return 'ios';
  const mac = hinted === 'macos' || /macintosh|mac os x/i.test(userAgent) || /^mac/i.test(platform);
  if (mac && maxTouchPoints > 1) return 'ios';
  if (hinted === 'windows' || /windows/i.test(userAgent)) return 'windows';
  if (mac) return 'mac';
  return 'other';
}

/** A phone or a tablet. */
export function isMobileDevice(hints: NavigatorHints): boolean {
  const platform = devicePlatform(hints);
  return hints.userAgentData?.mobile === true || platform === 'android' || platform === 'ios' || /mobi/i.test(hints.userAgent ?? '');
}

/** How to dictate with the system when the browser cannot transcribe: the text, then the keys to press. */
export interface SystemDictationTip {
  text: string;
  keys?: readonly string[];
}

export function systemDictationTip(platform: DevicePlatform): SystemDictationTip {
  switch (platform) {
    case 'windows':
      return { text: 'Windows can type what you say: click in the message box and press', keys: ['Win', 'H'] };
    case 'android':
    case 'ios':
      return { text: 'Your phone can type what you say: tap the microphone on the keyboard.' };
    case 'mac':
      return { text: 'macOS can type what you say: click in the message box and choose Edit > Start Dictation.' };
    default:
      return { text: "Your system's dictation can type what you say, such as the keyboard's microphone on a phone or Win + H on Windows." };
  }
}

/**
 * Errors after which the browser may not transcribe, so the system's dictation is suggested.
 * Not when offline: Windows' needs the internet too.
 */
export const SUGGESTS_SYSTEM_DICTATION: ReadonlySet<VoiceErrorKind> = new Set<VoiceErrorKind>([
  'download',
  'interrupted',
  'memory',
  'worker',
  'model',
  'capture',
  'unsupported',
  'failed',
]);

/**
 * The languages Whisper may pick among: the browser's first ones, then Spanish and English.
 * Whisper detects the language among them, so neither a Spanish speaker with an English
 * browser nor the reverse is transcribed in the wrong language.
 */
export function candidateLanguages(browserLanguages: readonly string[]): string[] {
  const codes: string[] = [];
  for (const tag of browserLanguages) {
    const code = tag.split('-')[0]?.trim().toLowerCase() ?? '';
    if (/^[a-z]{2,3}$/.test(code) && !codes.includes(code)) codes.push(code);
    if (codes.length === BROWSER_LANGUAGES) break;
  }
  for (const code of DEFAULT_LANGUAGES) if (!codes.includes(code)) codes.push(code);
  return codes;
}

/** Token ids of Whisper's prompt: `<|startoftranscript|> <|lang|> <|transcribe|> <|notimestamps|>`. */
export interface WhisperPrompt {
  languageIds: number[];
  transcribeId: number;
  noTimestampsId: number;
  /** Tokens a transcription may not start with (a blank, the end). */
  beginSuppressIds: number[];
}

/**
 * What the decoder may write at each position of its prompt, given only
 * `<|startoftranscript|>`: one of the candidate languages (Whisper picks the likeliest,
 * which is how it detects the language), then "transcribe" and "no timestamps", then
 * the text, which may not start with a blank or end at once.
 */
export function promptStep(position: number, prompt: WhisperPrompt): { allow: number[] } | { suppress: number[] } | null {
  switch (position) {
    case 1:
      return { allow: prompt.languageIds };
    case 2:
      return { allow: [prompt.transcribeId] };
    case 3:
      return { allow: [prompt.noTimestampsId] };
    case 4:
      return { suppress: prompt.beginSuppressIds };
    default:
      return null;
  }
}

/** Applies a prompt step to the scores of the next token, in place. */
export function gateScores(scores: Float32Array, step: ReturnType<typeof promptStep>): void {
  if (!step) return;
  if ('suppress' in step) {
    for (const id of step.suppress) if (id >= 0 && id < scores.length) scores[id] = -Infinity;
    return;
  }
  const allowed = step.allow.filter(id => id >= 0 && id < scores.length);
  if (allowed.length === 0) return;
  const kept = allowed.map(id => scores[id]);
  scores.fill(-Infinity);
  // A forced token may have been suppressed by Whisper's own list: it still goes.
  allowed.forEach((id, index) => (scores[id] = Number.isFinite(kept[index]) ? kept[index] : 0));
}

function frameRms(samples: Float32Array, start: number, end: number): number {
  let sum = 0;
  for (let i = start; i < end; i++) sum += samples[i] * samples[i];
  return end > start ? Math.sqrt(sum / (end - start)) : 0;
}

/** Whether no 50 ms frame is louder than `threshold`: then there is nothing to transcribe. */
export function isSilent(samples: Float32Array, sampleRate = WHISPER_SAMPLE_RATE, threshold = SILENCE_RMS): boolean {
  const frame = Math.max(1, Math.round(sampleRate * FRAME_SECONDS));
  for (let start = 0; start < samples.length; start += frame) {
    if (frameRms(samples, start, Math.min(samples.length, start + frame)) > threshold) return false;
  }
  return true;
}

/** The middle of the quietest 50 ms frame between `from` and `to`, or `to` when none fits. */
function quietestPoint(samples: Float32Array, from: number, to: number, sampleRate: number): number {
  const frame = Math.max(1, Math.round(sampleRate * FRAME_SECONDS));
  let cut = to;
  let quietest = Infinity;
  for (let start = from; start + frame <= to; start += frame) {
    const rms = frameRms(samples, start, start + frame);
    if (rms < quietest) {
      quietest = rms;
      cut = start + Math.floor(frame / 2);
    }
  }
  return cut;
}

/**
 * Cuts a recording into windows Whisper can read (30 s at most), each ending at the
 * quietest 50 ms of its last 5 seconds, so no word is cut in two.
 */
export function splitIntoWindows(
  samples: Float32Array,
  sampleRate = WHISPER_SAMPLE_RATE,
  windowSeconds = WHISPER_WINDOW_SECONDS,
  searchSeconds = PAUSE_SEARCH_SECONDS
): Float32Array[] {
  const windowLength = Math.round(windowSeconds * sampleRate);
  const frame = Math.max(1, Math.round(sampleRate * FRAME_SECONDS));
  const windows: Float32Array[] = [];
  let start = 0;
  while (samples.length - start > windowLength) {
    const end = start + windowLength;
    const cut = quietestPoint(samples, Math.max(start + frame, end - Math.round(searchSeconds * sampleRate)), end, sampleRate);
    windows.push(samples.subarray(start, cut));
    start = cut;
  }
  if (start < samples.length || windows.length === 0) windows.push(samples.subarray(start));
  return windows;
}

/**
 * Where the part of a live recording not yet fixed is fixed, as a sample index of `tail`,
 * or null while it is short: at a pause, well before what the user is saying now.
 */
export function liveCommitPoint(tail: Float32Array, sampleRate = WHISPER_SAMPLE_RATE): number | null {
  if (tail.length < LIVE_COMMIT_SECONDS * sampleRate) return null;
  const from = Math.round(LIVE_COMMIT_MIN_SECONDS * sampleRate);
  const to = tail.length - Math.round(LIVE_COMMIT_MARGIN_SECONDS * sampleRate);
  return quietestPoint(tail, from, to, sampleRate);
}

/**
 * Whether the text shows while the user speaks. Only on a computer whose GPU runs the
 * model: each pass takes about a second there. On phones and on the CPU passes would be
 * slow and drain the battery, so the text comes when the recording stops.
 */
export function transcribesLive(device: 'webgpu' | 'wasm', mobile: boolean): boolean {
  return device === 'webgpu' && !mobile;
}

/**
 * The words of a live transcription: `confirmed` ones, which two passes in a row agreed
 * on and no later pass changes, and the `pending` ones of the latest pass after them.
 */
export interface LiveWords {
  confirmed: string[];
  pending: string[];
}

export const NO_LIVE_WORDS: LiveWords = { confirmed: [], pending: [] };

const splitWords = (text: string): string[] => text.split(/\s+/).filter(Boolean);

/** A word as passes compare it: without case, punctuation or symbols. */
const comparable = (word: string): string => word.toLowerCase().replace(/[\p{P}\p{S}]/gu, '');

/**
 * Where a pass's words go on after the confirmed ones: right after the confirmed count,
 * unless the last confirmed word sits a word or two away (a word heard as two, or two as one).
 */
function afterConfirmed(confirmed: readonly string[], words: readonly string[]): number {
  if (confirmed.length === 0) return 0;
  const last = comparable(confirmed[confirmed.length - 1]);
  for (const shift of [0, -1, 1, -2, 2]) {
    const index = confirmed.length + shift;
    if (index >= 1 && index <= words.length && comparable(words[index - 1]) === last) return index;
  }
  return Math.min(confirmed.length, words.length);
}

/**
 * Takes the text of a new pass: confirmed words stay as they are, and the words after them
 * that the previous pass also had in the same place are confirmed too.
 */
export function stabilizeTranscript(previous: LiveWords, text: string): LiveWords {
  const words = splitWords(cleanTranscript(text));
  const rest = words.slice(afterConfirmed(previous.confirmed, words));
  let agreed = 0;
  while (
    agreed < rest.length &&
    agreed < previous.pending.length &&
    comparable(rest[agreed]) === comparable(previous.pending[agreed])
  ) {
    agreed++;
  }
  return { confirmed: [...previous.confirmed, ...rest.slice(0, agreed)], pending: rest.slice(agreed) };
}

export const liveWordsText = ({ confirmed, pending }: LiveWords): string => [...confirmed, ...pending].join(' ');

/** Bars of the waveform shown while recording, one per level reading (80 ms). */
export const WAVEFORM_BARS = 48;

/** How loud a stretch of audio sounds, 0 to 1: speech (0.02-0.2 RMS) fills most of it. */
export function levelOf(samples: Float32Array): number {
  const rms = frameRms(samples, 0, samples.length);
  return Math.min(1, Math.sqrt(Math.min(1, rms * 6)));
}

/** The waveform after a new reading: it comes in on the right and the oldest one leaves. */
export function pushLevel(levels: readonly number[], level: number, bars = WAVEFORM_BARS): number[] {
  const next = [...levels, Math.max(0, Math.min(1, level))];
  return next.length > bars ? next.slice(next.length - bars) : next;
}

/** Tidies what Whisper wrote: one space between words, none around. */
export function cleanTranscript(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Puts a transcript after what the message box already holds, never replacing it. */
export function appendTranscript(current: string, transcript: string): string {
  const text = cleanTranscript(transcript);
  if (!text) return current;
  if (!current.trim()) return text;
  return /\s$/.test(current) ? `${current}${text}` : `${current} ${text}`;
}

/** `m:ss`, as recording timers read. */
export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** Megabytes, whole, as download sizes are shown. */
export function formatMegabytes(bytes: number): string {
  return `${Math.max(0, Math.round(bytes / 1_048_576))} MB`;
}

export interface FileProgress {
  loaded: number;
  total: number;
}

export interface DownloadProgress {
  loaded: number;
  total: number;
}

/** The progress of every file of the model together. */
export function totalProgress(files: Record<string, FileProgress>): DownloadProgress {
  let loaded = 0;
  let total = 0;
  for (const file of Object.values(files)) {
    const size = Math.max(0, file.total || 0);
    total += size;
    loaded += Math.min(size, Math.max(0, file.loaded || 0));
  }
  return { loaded, total };
}

/** Whole percent of a download, 0 while its size is unknown. */
export const progressPercent = ({ loaded, total }: DownloadProgress): number =>
  total > 0 ? Math.min(100, Math.floor((loaded / total) * 100)) : 0;

/**
 * What can go wrong, told apart by what the user can do about it. `offline`, `download`
 * (blocked), `interrupted` (cut short), `memory`, `worker` (SPHERE's own script) and `model`
 * are the ways the speech model fails to load.
 */
export type VoiceErrorKind =
  | 'permission'
  | 'no-microphone'
  | 'microphone-busy'
  | 'capture'
  | 'unsupported'
  | 'offline'
  | 'download'
  | 'interrupted'
  | 'memory'
  | 'worker'
  | 'model'
  | 'no-speech'
  | 'failed';

export const VOICE_ERROR_MESSAGES: Record<VoiceErrorKind, string> = {
  permission:
    "Microphone access is blocked. Allow the microphone for this site from the icon beside the browser's address, check that your system lets the browser use it, and try again.",
  'no-microphone': 'No microphone was found. Connect one and try again.',
  'microphone-busy': 'The microphone did not start. Close other applications that may be using it and try again.',
  capture: 'The browser could not listen to the microphone. Reload the page and try again.',
  unsupported: 'This browser cannot transcribe speech here. Try an up-to-date Brave, Chrome, Edge, Firefox or Safari.',
  offline: 'You are offline, and voice input has not finished downloading to this browser. Connect to the internet and try again.',
  download:
    'The AI model could not be downloaded. A content blocker, a VPN or your network may be blocking huggingface.co, hf.co or cdn.jsdelivr.net: allow them and try again.',
  interrupted: 'The download of the AI model was cut short. Check your connection and try again: the files that arrived are kept.',
  memory: 'There is not enough free memory to run the AI model. Close tabs or applications and try again.',
  worker: 'SPHERE did not answer when loading voice input. Check your connection, reload the page and try again.',
  model: 'The AI model was downloaded but did not start in this browser. Update the browser or try again.',
  'no-speech': 'Nothing was heard. Speak closer to the microphone and try again.',
  failed: 'The recording could not be transcribed. Try again.',
};

/** Errors of voice input, with the technical detail behind them when there is one. */
export class VoiceInputError extends Error {
  readonly kind: VoiceErrorKind;
  readonly detail?: string;

  constructor(kind: VoiceErrorKind, detail?: string) {
    super(VOICE_ERROR_MESSAGES[kind]);
    this.name = 'VoiceInputError';
    this.kind = kind;
    this.detail = detail;
  }
}

/** A download or a recording the user gave up on: nothing to tell them. */
export class VoiceCancelled extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'VoiceCancelled';
  }
}

/** What went wrong, from the error the browser or the transcriber raised. */
export function voiceErrorKind(error: unknown): VoiceErrorKind {
  if (error instanceof VoiceInputError) return error.kind;
  const name = typeof error === 'object' && error !== null && 'name' in error ? String((error as { name: unknown }).name) : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'permission';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'no-microphone';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'microphone-busy';
    case 'NotSupportedError':
    case 'TypeError':
      return 'unsupported';
    default:
      return 'failed';
  }
}
