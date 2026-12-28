import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLiveTranscription, type LiveTranscriptionOptions } from './live-transcription';
import { VoiceInputError } from './voice-input';

/** One recording's passes, with a scripted transcriber and audio already at 16 kHz unless a test says otherwise. */

const RATE = 16_000;
const speech = (seconds: number, rate = RATE) => {
  const samples = new Float32Array(Math.round(rate * seconds));
  for (let i = 0; i < samples.length; i++) samples[i] = 0.2 * Math.sin(i / 8);
  return samples;
};
const silence = (seconds: number, rate = RATE) => new Float32Array(Math.round(rate * seconds));

/** Lets the loop's passes run: each look for audio waits for the next macrotask. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve, 0));
};

function session(transcribe: LiveTranscriptionOptions['transcriber']['transcribe'], overrides: Partial<LiveTranscriptionOptions> = {}) {
  const onText = vi.fn();
  const transcriber = { transcribe: vi.fn(transcribe) };
  const live = createLiveTranscription({
    transcriber,
    resample: async samples => samples,
    sampleRate: RATE,
    languages: ['es', 'en'],
    onText,
    wait: () => new Promise(resolve => setTimeout(resolve, 0)),
    ...overrides,
  });
  return { live, onText, transcribe: transcriber.transcribe };
}

afterEach(() => vi.restoreAllMocks());

describe('Live transcription', () => {
  it('fixes a long stretch at its pause, then only reads what came after it', async () => {
    const { live, onText, transcribe } = session(async audio => ({
      text: audio.length > 7 * RATE ? 'Primera frase.' : 'Y la segunda',
      language: 'es',
      ms: 900,
    }));
    live.append(speech(8));
    live.append(silence(0.5));
    live.append(speech(5));

    live.goLive();
    await settle();

    // 13.5 s not fixed yet: the first 8 s go up to the pause, read on their own.
    expect(transcribe).toHaveBeenCalledTimes(2);
    const [fixed, rest] = transcribe.mock.calls.map(call => call[0].length);
    expect(fixed / RATE).toBeGreaterThan(8);
    expect(fixed / RATE).toBeLessThan(8.5);
    expect(fixed + rest).toBe(13.5 * RATE);
    expect(onText).toHaveBeenLastCalledWith('Primera frase. Y la segunda');

    // The last pass heard it all: the end costs no further pass.
    await expect(live.finish()).resolves.toBe('Primera frase. Y la segunda');
    expect(transcribe).toHaveBeenCalledTimes(2);
  });

  it('takes the last pass as the final text when only silence came after it', async () => {
    const { live, transcribe } = session(async () => ({ text: 'Añade un plan', language: 'es', ms: 900 }));
    live.append(speech(1.5));
    live.goLive();
    await settle();
    expect(transcribe).toHaveBeenCalledTimes(1);

    // The user stopped speaking two seconds before stopping the recording: nothing more to read.
    live.append(silence(0.5));
    live.append(silence(1.5));
    await expect(live.finish()).resolves.toBe('Añade un plan');
    expect(transcribe).toHaveBeenCalledTimes(1);
  });

  it('keeps the words two passes agreed on', async () => {
    const texts = ['Añade un plan', 'Añade un plan llamado', 'Añadir un plan llamado profesional'];
    const { live, onText } = session(async () => ({ text: texts.shift() ?? '', language: 'es', ms: 900 }));

    live.append(speech(1));
    live.goLive();
    await settle();
    live.append(speech(1));
    await settle();
    live.append(speech(1));
    await settle();

    expect(onText.mock.calls.map(call => call[0])).toEqual([
      'Añade un plan',
      'Añade un plan llamado',
      // "Añade un plan" was heard twice the same: a third pass does not turn it into "Añadir".
      'Añade un plan llamado profesional',
    ]);
    live.cancel();
  });

  it('does not hold a language heard in too little audio, nor the words that came with it', async () => {
    // "Añade" alone passes for English; with more to hear, it is Spanish.
    const heard = [
      { text: 'Anya de', language: 'en' },
      { text: 'Anya de', language: 'en' },
      { text: 'Añade un plan', language: 'es' },
      { text: 'Añade un plan anual', language: 'es' },
    ];
    const { live, onText, transcribe } = session(async () => ({ ...(heard.shift() ?? { text: '', language: 'es' }), ms: 900 }));

    for (const seconds of [1, 1, 2.5, 1]) {
      live.append(speech(seconds));
      live.goLive();
      await settle();
    }

    expect(onText).toHaveBeenLastCalledWith('Añade un plan anual');
    expect(transcribe.mock.calls.map(call => call[1])).toEqual([['es', 'en'], ['es', 'en'], ['es', 'en'], ['es']]);
    live.cancel();
  });

  it('reads the whole recording at the end when a live pass fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let call = 0;
    const { live, onText, transcribe } = session(async () => {
      if (call++ === 0) throw new VoiceInputError('failed');
      return { text: 'Todo lo que dije', language: 'es', ms: 900 };
    });

    live.append(speech(1));
    live.goLive();
    await settle();
    live.append(speech(2));
    await settle();
    // The live text stopped: no pass ran for the new audio.
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(onText).not.toHaveBeenCalled();

    await expect(live.finish()).resolves.toBe('Todo lo que dije');
    expect(transcribe.mock.calls[1][0]).toHaveLength(3 * RATE);
  });

  it('tells silence at once, without waiting for the model or asking it', async () => {
    const { live, transcribe } = session(async () => ({ text: 'no', language: 'es', ms: 1 }));
    live.append(silence(2));

    await expect(live.finish(new Promise(() => undefined))).rejects.toMatchObject({ kind: 'no-speech' });
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('takes a pass that hears nothing as no text yet', async () => {
    const { live, onText } = session(async () => {
      throw new VoiceInputError('no-speech');
    });
    live.append(speech(1));
    live.goLive();
    await settle();

    expect(onText).toHaveBeenLastCalledWith('');
    await expect(live.finish()).rejects.toMatchObject({ kind: 'no-speech' });
  });

  it('reports nothing once cancelled, not even the pass on its way', async () => {
    let answer: (value: { text: string; language: string; ms: number }) => void = () => undefined;
    const { live, onText } = session(() => new Promise(resolve => (answer = resolve)));
    live.append(speech(1));
    live.goLive();
    await settle();

    live.cancel();
    answer({ text: 'Demasiado tarde', language: 'es', ms: 900 });
    await settle();
    live.append(speech(1));
    await settle();

    expect(onText).not.toHaveBeenCalled();
  });

  it('brings the microphone to 16 kHz before reading it', async () => {
    const resample = vi.fn(async (samples: Float32Array, rate: number) => samples.filter((_, index) => index % (rate / RATE) === 0));
    const { live, transcribe } = session(async () => ({ text: 'Hola', language: 'es', ms: 900 }), { sampleRate: 48_000, resample });
    live.append(speech(2, 48_000));

    await expect(live.finish()).resolves.toBe('Hola');
    expect(resample).toHaveBeenCalledWith(expect.any(Float32Array), 48_000);
    expect(transcribe.mock.calls[0][0]).toHaveLength(2 * RATE);
    expect(transcribe.mock.calls[0][1]).toEqual(['es', 'en']);
  });
});
