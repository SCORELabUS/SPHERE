import { useEffect, useRef } from 'react';
import type { SpeechTranscriber } from '../utils/speech-transcriber';
import { appendTranscript } from '../utils/voice-input';
import { useVoiceInput, type VoiceInput } from './useVoiceInput';

interface Options {
  /** The message box's text, and how to change it. */
  value: string;
  onChange: (value: string) => void;
  /** Called once the whole text is in the box, such as to put the caret after it. */
  onDone?: () => void;
  maxSeconds?: number;
  /** False when voice input is turned off: a recording on its way is dropped, since its bar goes too. */
  enabled?: boolean;
  /** For tests; the page's shared transcriber otherwise. */
  transcriber?: SpeechTranscriber;
}

export interface Dictation {
  voice: VoiceInput;
  /** While true the box shows what is being dictated, so it should be neither edited nor sent. */
  active: boolean;
}

/**
 * Dictation into a message box: what is said goes after what the box held when the
 * recording started, and grows while the user speaks where the device allows it.
 * Discarding puts the box back as it was. Nothing is ever sent.
 */
export function useDictation({ value, onChange, onDone, maxSeconds, enabled = true, transcriber }: Options): Dictation {
  const latest = useRef({ value, onChange, onDone });
  latest.current = { value, onChange, onDone };
  // What the box held before the recording; null when no recording writes to it.
  const baseRef = useRef<string | null>(null);

  const voice = useVoiceInput({
    maxSeconds,
    transcriber,
    onStart: () => {
      baseRef.current = latest.current.value;
    },
    onLiveText: text => {
      if (baseRef.current !== null) latest.current.onChange(appendTranscript(baseRef.current, text));
    },
    onTranscript: text => {
      latest.current.onChange(appendTranscript(baseRef.current ?? latest.current.value, text));
      baseRef.current = null;
      latest.current.onDone?.();
    },
    onDiscard: () => {
      if (baseRef.current !== null) latest.current.onChange(baseRef.current);
      baseRef.current = null;
    },
  });

  const { cancel } = voice;
  useEffect(() => {
    if (!enabled) cancel();
  }, [cancel, enabled]);

  const active = voice.phase === 'starting' || voice.phase === 'recording' || voice.phase === 'transcribing';
  return { voice, active };
}
