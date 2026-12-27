import type { SpeechTranscriber } from './speech-transcriber';
import {
  LIVE_FIRST_PASS_SECONDS,
  LIVE_LANGUAGE_SECONDS,
  LIVE_PASS_NEW_SECONDS,
  NO_LIVE_WORDS,
  VoiceInputError,
  WHISPER_SAMPLE_RATE,
  cleanTranscript,
  isSilent,
  liveCommitPoint,
  liveWordsText,
  stabilizeTranscript,
  voiceErrorKind,
  type LiveWords,
} from './voice-input';

/**
 * One recording's transcription. Whisper is not a streaming model, so the text shows while
 * the user speaks by transcribing again what was said so far, each time a little more has
 * been heard. Words two passes agree on stay as they are, and a long stretch is fixed at a
 * pause so each pass stays short. When the recording stops, only what the last pass did
 * not hear is left to read.
 */

export interface LiveTranscriptionOptions {
  transcriber: Pick<SpeechTranscriber, 'transcribe'>;
  /** Brings audio at `sampleRate` to Whisper's 16 kHz. */
  resample: (samples: Float32Array, sampleRate: number) => Promise<Float32Array>;
  /** The rate of the microphone's samples. */
  sampleRate: number;
  /** Languages Whisper may pick among; its choice holds once it heard `LIVE_LANGUAGE_SECONDS`. */
  languages: readonly string[];
  /** The text so far, after each pass while the user speaks. */
  onText: (text: string) => void;
  /** Waits between looks for new audio; for tests. */
  wait?: (ms: number) => Promise<void>;
}

export interface LiveTranscription {
  /** Adds what the microphone heard. */
  append(samples: Float32Array): void;
  /** Starts showing the text while the user speaks; until then it only comes at the end. */
  goLive(): void;
  /**
   * No more audio: reads what is left once `ready` (the model) settles and returns the whole
   * text. Silence is told at once, without waiting for the model.
   */
  finish(ready?: Promise<unknown>): Promise<string>;
  /** Drops the recording: nothing more is read or reported. */
  cancel(): void;
}

const POLL_MS = 100;
/** A last pass that heard all but this much of the recording already is the final text. */
const FINAL_SLACK_SECONDS = 0.3;

type State = 'recording' | 'live' | 'finishing' | 'done' | 'cancelled';

export function createLiveTranscription(options: LiveTranscriptionOptions): LiveTranscription {
  const { transcriber, resample, sampleRate, onText } = options;
  const wait = options.wait ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));

  const chunks: Float32Array[] = [];
  let length = 0;
  let state: State = 'recording';
  // The fixed part: its texts, and where it ends in the recording (at the microphone's rate).
  const fixed: string[] = [];
  let fixedUntil = 0;
  // The words read after it, and how much of the recording that reading covered.
  let words: LiveWords = NO_LIVE_WORDS;
  let heardUntil = -1;
  let heardFrom = -1;
  let language: string | null = null;
  // What the latest pass heard, while it is too little to settle the language.
  let lastLanguage: string | null = null;
  let running: Promise<void> | null = null;

  const text = () => cleanTranscript([...fixed, liveWordsText(words)].join(' '));
  const stopped = () => state === 'cancelled';

  const audioBetween = (start: number, end: number) => {
    const audio = new Float32Array(Math.max(0, end - start));
    let offset = 0;
    for (const chunk of chunks) {
      const chunkEnd = offset + chunk.length;
      if (chunkEnd > start && offset < end) {
        const from = Math.max(0, start - offset);
        const to = Math.min(chunk.length, end - offset);
        audio.set(chunk.subarray(from, to), offset + from - start);
      }
      offset = chunkEnd;
      if (offset >= end) break;
    }
    return audio;
  };

  const read = async (audio: Float32Array): Promise<string> => {
    if (isSilent(audio)) return '';
    try {
      const result = await transcriber.transcribe(audio, language ? [language] : options.languages);
      if (audio.length >= LIVE_LANGUAGE_SECONDS * WHISPER_SAMPLE_RATE) language ??= result.language;
      // Words heard in another language are no start for these.
      if (lastLanguage !== null && result.language !== lastLanguage) words = NO_LIVE_WORDS;
      lastLanguage = result.language;
      return cleanTranscript(result.text);
    } catch (error) {
      if (voiceErrorKind(error) === 'no-speech') return '';
      throw error;
    }
  };

  /** Reads what is not fixed yet; while live, it first fixes the start of a long stretch at a pause. */
  const pass = async (live: boolean) => {
    const end = length;
    let tail = await resample(audioBetween(fixedUntil, end), sampleRate);
    if (stopped()) return;
    const cut = live ? liveCommitPoint(tail) : null;
    if (cut !== null) {
      const fixedText = await read(tail.subarray(0, cut));
      if (stopped()) return;
      if (fixedText) fixed.push(fixedText);
      fixedUntil += Math.round((cut * sampleRate) / WHISPER_SAMPLE_RATE);
      words = NO_LIVE_WORDS;
      tail = tail.subarray(cut);
    }
    const heard = await read(tail);
    if (stopped()) return;
    words = stabilizeTranscript(words, heard);
    heardFrom = fixedUntil;
    heardUntil = end;
  };

  const loop = async () => {
    while (state === 'live') {
      const due =
        heardUntil < 0
          ? length >= LIVE_FIRST_PASS_SECONDS * sampleRate
          : length - heardUntil >= LIVE_PASS_NEW_SECONDS * sampleRate;
      if (!due) {
        await wait(POLL_MS);
        continue;
      }
      try {
        await pass(true);
      } catch (error) {
        // The text stops growing, and the whole recording is still read when it stops.
        console.warn('Live transcription stopped', error);
        if (state === 'live') state = 'recording';
        return;
      }
      if (state === 'live') onText(text());
    }
  };

  return {
    append(samples) {
      if (state !== 'recording' && state !== 'live') return;
      chunks.push(samples);
      length += samples.length;
    },

    goLive() {
      if (state !== 'recording') return;
      state = 'live';
      running = loop();
    },

    async finish(ready) {
      if (state === 'cancelled' || state === 'done') return text();
      state = 'finishing';
      if (!text() && isSilent(audioBetween(fixedUntil, length), sampleRate)) {
        state = 'done';
        throw new VoiceInputError('no-speech');
      }
      await ready;
      // The pass on its way finishes first: the worker reads one thing at a time.
      await running;
      if (stopped()) return text();
      // The last pass is the final text when what it did not hear is a moment, or silence:
      // people stop the recording a little after they stop speaking.
      const caughtUp =
        heardUntil >= 0 &&
        heardFrom === fixedUntil &&
        (length - heardUntil <= FINAL_SLACK_SECONDS * sampleRate || isSilent(audioBetween(heardUntil, length), sampleRate));
      if (!caughtUp) await pass(false);
      state = 'done';
      const result = text();
      if (!result) throw new VoiceInputError('no-speech');
      return result;
    },

    cancel() {
      state = 'cancelled';
    },
  };
}
