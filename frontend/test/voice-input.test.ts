import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  MAX_RECORDING_SECONDS,
  SUGGESTS_SYSTEM_DICTATION,
  VoiceInputError,
  WHISPER_SAMPLE_RATE,
  appendTranscript,
  candidateLanguages,
  cleanTranscript,
  devicePlatform,
  formatClock,
  formatMegabytes,
  gateScores,
  isMobileDevice,
  isSilent,
  levelOf,
  liveCommitPoint,
  liveWordsText,
  NO_LIVE_WORDS,
  progressPercent,
  pushLevel,
  stabilizeTranscript,
  transcribesLive,
  WAVEFORM_BARS,
  promptStep,
  splitIntoWindows,
  systemDictationTip,
  totalProgress,
  usesWebGpu,
  voiceErrorKind,
  whisperModelFor,
  whisperSetup,
  whisperSetups,
  type WhisperPrompt,
} from '../src/modules/core/utils/voice-input.ts';

const PROMPT: WhisperPrompt = { languageIds: [50262, 50259], transcribeId: 50359, noTimestampsId: 50363, beginSuppressIds: [220, 50257] };

/** A tone of `seconds` at `amplitude`, as a voice would show in the samples. */
const tone = (seconds: number, amplitude = 0.3) =>
  Float32Array.from({ length: Math.round(seconds * WHISPER_SAMPLE_RATE) }, (_, i) => amplitude * Math.sin(i / 8));

const join = (...parts: Float32Array[]) => {
  const all = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    all.set(part, offset);
    offset += part.length;
  }
  return all;
};

test('recordings stop at one minute', () => {
  assert.equal(MAX_RECORDING_SECONDS, 60);
});

test('whisper-base runs on the CPU with 8-bit weights when there is no GPU', () => {
  assert.deepEqual(whisperSetup({ webgpu: false, shaderF16: false }), {
    model: 'onnx-community/whisper-base',
    device: { encoder_model: 'wasm', decoder_model_merged: 'wasm' },
    dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
  });
});

test('with a GPU only the encoder moves to it, in 16-bit floats where the GPU computes them', () => {
  const f16 = whisperSetup({ webgpu: true, shaderF16: true, deviceMemory: 8 });
  assert.deepEqual(f16.device, { encoder_model: 'webgpu', decoder_model_merged: 'wasm' });
  assert.deepEqual(f16.dtype, { encoder_model: 'fp16', decoder_model_merged: 'q8' });
  assert.equal(whisperSetup({ webgpu: true, shaderF16: false }).dtype.encoder_model, 'fp32');
  assert.equal(usesWebGpu(f16), true);
  assert.equal(usesWebGpu(whisperSetup({ webgpu: false, shaderF16: true })), false);
});

const BASE = 'onnx-community/whisper-base';
const TINY = 'onnx-community/whisper-tiny';

test('computers with a GPU, or with memory and cores enough, get whisper-base', () => {
  assert.equal(whisperModelFor({ webgpu: true, shaderF16: true, deviceMemory: 8, cores: 8 }), BASE);
  // A GPU carries the encoder, so a computer with 2 GB and few cores still takes it.
  assert.equal(whisperModelFor({ webgpu: true, shaderF16: false, deviceMemory: 2, cores: 2 }), BASE);
  assert.equal(whisperModelFor({ webgpu: false, shaderF16: false, deviceMemory: 4, cores: 4 }), BASE);
  // Firefox and Safari do not tell memory: a computer keeps whisper-base.
  assert.equal(whisperModelFor({ webgpu: false, shaderF16: false }), BASE);
});

test('phones, tablets and weak computers get whisper-tiny', () => {
  assert.equal(whisperModelFor({ webgpu: true, shaderF16: true, deviceMemory: 8, mobile: true }), TINY);
  assert.equal(whisperModelFor({ webgpu: true, shaderF16: true, deviceMemory: 1 }), TINY);
  assert.equal(whisperModelFor({ webgpu: false, shaderF16: false, deviceMemory: 2 }), TINY);
  assert.equal(whisperModelFor({ webgpu: false, shaderF16: false, deviceMemory: 8, cores: 2 }), TINY);
  assert.equal(whisperSetup({ webgpu: false, shaderF16: false, mobile: true }).model, TINY);
});

test('a GPU that refuses the model leaves the CPU, and never another model', () => {
  const setups = (capabilities: Parameters<typeof whisperSetups>[0], model?: string) =>
    whisperSetups(capabilities, model).map(setup => [setup.model, setup.device.encoder_model]);

  assert.deepEqual(setups({ webgpu: true, shaderF16: true, deviceMemory: 8 }), [
    [BASE, 'webgpu'],
    [BASE, 'wasm'],
  ]);
  assert.deepEqual(setups({ webgpu: false, shaderF16: false }), [[BASE, 'wasm']]);
  assert.deepEqual(setups({ webgpu: true, shaderF16: true, mobile: true }), [
    [TINY, 'webgpu'],
    [TINY, 'wasm'],
  ]);
  // The user's choice holds whatever the device.
  assert.deepEqual(setups({ webgpu: false, shaderF16: false, deviceMemory: 1 }, BASE), [[BASE, 'wasm']]);
});

const WINDOWS_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const LINUX_FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';

test('the device is told apart by its browser, and an iPad by its touch screen', () => {
  assert.equal(devicePlatform({ userAgent: WINDOWS_CHROME }), 'windows');
  assert.equal(devicePlatform({ userAgent: ANDROID_CHROME }), 'android');
  assert.equal(devicePlatform({ userAgent: IPHONE }), 'ios');
  assert.equal(devicePlatform({ userAgent: MAC_SAFARI, platform: 'MacIntel', maxTouchPoints: 0 }), 'mac');
  assert.equal(devicePlatform({ userAgent: MAC_SAFARI, platform: 'MacIntel', maxTouchPoints: 5 }), 'ios');
  assert.equal(devicePlatform({ userAgent: LINUX_FIREFOX }), 'other');
  // Chromium's client hints win over the user agent string.
  assert.equal(devicePlatform({ userAgent: LINUX_FIREFOX, userAgentData: { platform: 'Windows', mobile: false } }), 'windows');

  assert.equal(isMobileDevice({ userAgent: ANDROID_CHROME }), true);
  assert.equal(isMobileDevice({ userAgent: IPHONE }), true);
  assert.equal(isMobileDevice({ userAgent: MAC_SAFARI, platform: 'MacIntel', maxTouchPoints: 5 }), true);
  assert.equal(isMobileDevice({ userAgent: WINDOWS_CHROME, userAgentData: { mobile: false, platform: 'Windows' } }), false);
  assert.equal(isMobileDevice({ userAgent: LINUX_FIREFOX }), false);
  assert.equal(isMobileDevice({}), false);
});

test('where the browser cannot transcribe, the system dictation is suggested', () => {
  assert.deepEqual(systemDictationTip('windows').keys, ['Win', 'H']);
  assert.match(systemDictationTip('android').text, /microphone on the keyboard/);
  assert.match(systemDictationTip('ios').text, /microphone on the keyboard/);
  assert.match(systemDictationTip('mac').text, /Start Dictation/);
  assert.match(systemDictationTip('other').text, /Win \+ H/);
  assert.deepEqual(
    [...SUGGESTS_SYSTEM_DICTATION].sort(),
    ['capture', 'download', 'failed', 'interrupted', 'memory', 'model', 'unsupported', 'worker']
  );
  // Windows' own dictation needs the internet too.
  assert.equal(SUGGESTS_SYSTEM_DICTATION.has('offline'), false);
});

test('Whisper picks among the browser languages, Spanish and English', () => {
  assert.deepEqual(candidateLanguages(['es-ES', 'es', 'en-US']), ['es', 'en']);
  assert.deepEqual(candidateLanguages(['en-GB']), ['en', 'es']);
  assert.deepEqual(candidateLanguages(['fr-FR', 'de', 'it']), ['fr', 'de', 'es', 'en']);
  assert.deepEqual(candidateLanguages([]), ['es', 'en']);
  assert.deepEqual(candidateLanguages(['*', '', 'x-klingon']), ['es', 'en']);
});

test('the prompt lets Whisper detect the language, then transcribes without timestamps', () => {
  assert.deepEqual(promptStep(1, PROMPT), { allow: [50262, 50259] });
  assert.deepEqual(promptStep(2, PROMPT), { allow: [50359] });
  assert.deepEqual(promptStep(3, PROMPT), { allow: [50363] });
  assert.deepEqual(promptStep(4, PROMPT), { suppress: [220, 50257] });
  assert.equal(promptStep(5, PROMPT), null);
});

test('the gate keeps the scores of allowed tokens, so the likeliest language wins', () => {
  const scores = Float32Array.from({ length: 8 }, (_, i) => i);
  gateScores(scores, { allow: [2, 5] });
  assert.deepEqual([...scores], [-Infinity, -Infinity, 2, -Infinity, -Infinity, 5, -Infinity, -Infinity]);
});

test('a forced token goes even when Whisper had suppressed it', () => {
  const scores = new Float32Array([1, -Infinity, 3]);
  gateScores(scores, { allow: [1] });
  assert.deepEqual([...scores], [-Infinity, 0, -Infinity]);
});

test('the start of the text may not be a blank or the end', () => {
  const scores = new Float32Array([1, 2, 3]);
  gateScores(scores, { suppress: [0, 2, 99] });
  assert.deepEqual([...scores], [-Infinity, 2, -Infinity]);
  gateScores(scores, null);
  assert.deepEqual([...scores], [-Infinity, 2, -Infinity]);
});

test('silence is told from speech', () => {
  assert.equal(isSilent(new Float32Array(WHISPER_SAMPLE_RATE)), true);
  assert.equal(isSilent(tone(1, 0.002)), true);
  assert.equal(isSilent(join(new Float32Array(WHISPER_SAMPLE_RATE), tone(0.2))), false);
  assert.equal(isSilent(new Float32Array(0)), true);
});

test('up to 30 seconds is one window', () => {
  const audio = tone(12);
  const windows = splitIntoWindows(audio);
  assert.equal(windows.length, 1);
  assert.equal(windows[0].length, audio.length);
  assert.equal(splitIntoWindows(new Float32Array(0)).length, 1);
});

test('longer recordings are cut at a pause near the end of each window', () => {
  // Speech, a pause at 27-27.5 s, and speech again until 50 s.
  const audio = join(tone(27), new Float32Array(WHISPER_SAMPLE_RATE / 2), tone(22.5));
  const windows = splitIntoWindows(audio);
  assert.equal(windows.length, 2);
  const cut = windows[0].length / WHISPER_SAMPLE_RATE;
  assert.ok(cut > 27 && cut < 27.5, `cut at ${cut} s`);
  assert.equal(windows[0].length + windows[1].length, audio.length);
  for (const window of windows) assert.ok(window.length <= 30 * WHISPER_SAMPLE_RATE);
});

test('a minute without pauses is still cut into windows Whisper can read', () => {
  const audio = tone(60);
  const windows = splitIntoWindows(audio);
  assert.ok(windows.length >= 2 && windows.length <= 3);
  assert.equal(
    windows.reduce((sum, window) => sum + window.length, 0),
    audio.length
  );
  for (const window of windows) assert.ok(window.length <= 30 * WHISPER_SAMPLE_RATE);
});

test('a transcript goes after what is typed, never replacing it', () => {
  assert.equal(appendTranscript('', '  Añade un plan PRO.  '), 'Añade un plan PRO.');
  assert.equal(appendTranscript('Hola', 'qué tal'), 'Hola qué tal');
  assert.equal(appendTranscript('Hola\n', 'qué tal'), 'Hola\nqué tal');
  assert.equal(appendTranscript('Hola', '   '), 'Hola');
  assert.equal(appendTranscript('   ', 'texto'), 'texto');
  assert.equal(cleanTranscript(' uno\n  dos\tTres '), 'uno dos Tres');
});

test('the text shows while speaking only on a computer whose GPU runs the model', () => {
  assert.equal(transcribesLive('webgpu', false), true);
  assert.equal(transcribesLive('wasm', false), false);
  assert.equal(transcribesLive('webgpu', true), false);
  assert.equal(transcribesLive('wasm', true), false);
});

test('a live recording is fixed at a pause once its open part is long, never close to its end', () => {
  const rate = WHISPER_SAMPLE_RATE;
  // Under 12 s nothing is fixed.
  assert.equal(liveCommitPoint(tone(11.9)), null);
  // Speech, a pause at 9 s, speech: the cut falls in the pause.
  const paused = new Float32Array([...tone(9), ...new Float32Array(rate / 2), ...tone(4)]);
  const cut = liveCommitPoint(paused);
  assert.ok(cut !== null && cut > 9 * rate && cut < 9.5 * rate);
  // A pause in the last second and a half is what is being said now: the cut stays before it.
  const late = new Float32Array([...tone(12), ...new Float32Array(rate / 2), ...tone(0.5)]);
  const early = liveCommitPoint(late);
  assert.ok(early !== null && early >= 6 * rate && early <= late.length - 1.5 * rate);
});

test('words two passes agree on stay as they are', () => {
  let words = stabilizeTranscript(NO_LIVE_WORDS, 'Añade un plan');
  assert.deepEqual(words, { confirmed: [], pending: ['Añade', 'un', 'plan'] });

  words = stabilizeTranscript(words, 'Añade un plan llamado');
  assert.deepEqual(words, { confirmed: ['Añade', 'un', 'plan'], pending: ['llamado'] });

  // A later pass hears "Añadir": the confirmed words do not change, and "llamado" is confirmed now.
  words = stabilizeTranscript(words, 'Añadir un plan llamado profesional.');
  assert.deepEqual(words, { confirmed: ['Añade', 'un', 'plan', 'llamado'], pending: ['profesional.'] });
  assert.equal(liveWordsText(words), 'Añade un plan llamado profesional.');

  // Case and punctuation do not make words differ; they are confirmed as the newest pass writes them.
  assert.deepEqual(stabilizeTranscript({ confirmed: [], pending: ['hola,', 'ORBIT'] }, 'Hola, orbit.').confirmed, ['Hola,', 'orbit.']);
});

test('a pass that hears a word as two still goes on after the confirmed words', () => {
  const words = stabilizeTranscript({ confirmed: ['Añade', 'un', 'plan'], pending: [] }, 'A ñade un plan anual');
  assert.equal(liveWordsText(words), 'Añade un plan anual');
  // One that lost a word too.
  assert.equal(liveWordsText(stabilizeTranscript({ confirmed: ['Añade', 'un', 'plan'], pending: [] }, 'un plan anual')), 'Añade un plan anual');
  // And a pass with nothing yet leaves the confirmed words alone.
  assert.equal(liveWordsText(stabilizeTranscript({ confirmed: ['Hola'], pending: ['ORBIT'] }, '')), 'Hola');
});

test('the waveform keeps the latest readings, the newest last', () => {
  let levels: number[] = [];
  for (let i = 0; i < WAVEFORM_BARS + 5; i++) levels = pushLevel(levels, i / 100);
  assert.equal(levels.length, WAVEFORM_BARS);
  assert.equal(levels[levels.length - 1], (WAVEFORM_BARS + 4) / 100);
  assert.equal(levels[0], 5 / 100);
  assert.deepEqual(pushLevel([], 3), [1]);
  assert.deepEqual(pushLevel([], -1), [0]);

  assert.equal(levelOf(new Float32Array(800)), 0);
  // Speech fills most of the bar; a shout fills it.
  assert.ok(levelOf(tone(0.05, 0.1)) > 0.6);
  assert.equal(levelOf(tone(0.05, 1)), 1);
});

test('timers and sizes read as people read them', () => {
  assert.equal(formatClock(0), '0:00');
  assert.equal(formatClock(7.9), '0:07');
  assert.equal(formatClock(60), '1:00');
  assert.equal(formatClock(-3), '0:00');
  assert.equal(formatMegabytes(77 * 1_048_576), '77 MB');
});

test('the download is the sum of every file of the model', () => {
  const total = totalProgress({
    'onnx/encoder_model_quantized.onnx': { loaded: 10, total: 20 },
    'onnx/decoder_model_merged_quantized.onnx': { loaded: 5, total: 50 },
    'tokenizer.json': { loaded: 30, total: 10 },
  });
  assert.deepEqual(total, { loaded: 25, total: 80 });
  assert.equal(progressPercent(total), 31);
  assert.equal(progressPercent({ loaded: 3, total: 0 }), 0);
  assert.equal(progressPercent({ loaded: 9, total: 4 }), 100);
});

test('browser errors tell what to do about the microphone', () => {
  const named = (name: string) => Object.assign(new Error(name), { name });
  assert.equal(voiceErrorKind(named('NotAllowedError')), 'permission');
  assert.equal(voiceErrorKind(named('SecurityError')), 'permission');
  assert.equal(voiceErrorKind(named('NotFoundError')), 'no-microphone');
  assert.equal(voiceErrorKind(named('NotReadableError')), 'microphone-busy');
  assert.equal(voiceErrorKind(named('NotSupportedError')), 'unsupported');
  assert.equal(voiceErrorKind(new VoiceInputError('model')), 'model');
  assert.equal(voiceErrorKind(new VoiceInputError('no-speech')), 'no-speech');
  assert.equal(voiceErrorKind('boom'), 'failed');
});
