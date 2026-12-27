import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createLiveTranscription, type LiveTranscription } from '../utils/live-transcription';
import {
  WHISPER_MODELS,
  WHISPER_SIZES,
  errorText,
  failureReport,
  modelPlan,
  type ModelPlan,
  type WhisperSize,
} from '../utils/speech-model';
import { deviceCapabilities, missingModel, modelStoreChanged } from '../utils/speech-model-store';
import {
  getSpeechTranscriber,
  isVoiceInputSupported,
  toWhisperRate,
  type SpeechTranscriber,
} from '../utils/speech-transcriber';
import { openVoiceCapture, type VoiceCapture } from '../utils/voice-capture';
import { getVoiceSettings, saveVoiceSettings } from '../utils/voice-settings';
import {
  MAX_RECORDING_SECONDS,
  VoiceCancelled,
  VoiceInputError,
  candidateLanguages,
  levelOf,
  pushLevel,
  transcribesLive,
  voiceErrorKind,
  type DeviceCapabilities,
  type VoiceErrorKind,
} from '../utils/voice-input';

/**
 * `asking` waits for the user to agree to download the model; `ready` says it arrived. While
 * asking, downloading or ready the microphone is off and the message box works as usual.
 */
export type VoicePhase =
  | 'idle'
  | 'checking'
  | 'asking'
  | 'downloading'
  | 'ready'
  | 'starting'
  | 'recording'
  | 'transcribing'
  | 'error';

/** Phases in which the microphone button does nothing. */
export const BUSY_PHASES: readonly VoicePhase[] = ['checking', 'downloading', 'starting', 'transcribing'];

/** What the notice before a download offers. */
export interface ModelOffer {
  /** The model the user's settings mean on this device: the one picked at first. */
  size: WhisperSize;
  recommended: WhisperSize;
  options: Array<{
    size: WhisperSize;
    /** What it would download now; 0 bytes of model when it is here already. */
    bytes: number;
    stored: boolean;
    fits: boolean;
  }>;
}

export interface ModelDownload {
  size: WhisperSize;
  loaded: number;
  total: number;
  /** Everything arrived and the model is starting. */
  finishing: boolean;
}

export interface VoiceFailure {
  kind: VoiceErrorKind;
  /** The technical details, to copy. */
  report: string;
  /** Whisper Base did not fit or start here: Whisper Tiny may. It is offered, never switched to. */
  offersTiny: boolean;
}

export interface VoiceInput {
  /** Whether this browser can transcribe here; without it, starting suggests the system's dictation. */
  supported: boolean;
  phase: VoicePhase;
  /** Seconds recorded so far. */
  seconds: number;
  maxSeconds: number;
  /** How loud the microphone hears now, 0 to 1, while recording. */
  level: number;
  /** The latest loudness readings, oldest first: the waveform. */
  levels: number[];
  /** Whether the text shows while the user speaks; otherwise it comes when the recording stops. */
  live: boolean;
  /** While `asking`: the models to choose from. */
  offer: ModelOffer | null;
  /** The model's download, while there is one. */
  download: ModelDownload | null;
  /** While `ready`: the model that arrived, and whether the browser kept it for the next time. */
  ready: { size: WhisperSize; kept: boolean } | null;
  error: VoiceFailure | null;
  /** Starts recording, or asks to download the model when this browser does not have it. */
  start: () => void;
  /** Stops recording and transcribes what is left. */
  stop: () => void;
  /** Downloads a model, as the user agreed. It goes on if they leave the page's message box. */
  accept: (size: WhisperSize) => void;
  /** Drops the recording, the transcription on its way or the download, or says no to it. */
  cancel: () => void;
  /** Tries again what failed. */
  retry: () => void;
  /** Changes this browser's model to Whisper Tiny and starts again. */
  switchToTiny: () => void;
  dismiss: () => void;
}

interface Options {
  /** A recording starts. */
  onStart?: () => void;
  /** The text heard so far, while the user speaks (only where `live`). */
  onLiveText?: (text: string) => void;
  /** The whole text heard, once the recording stops. It is the caller's to show; nothing is ever sent. */
  onTranscript: (text: string) => void;
  /** The user discarded the recording. */
  onDiscard?: () => void;
  maxSeconds?: number;
  /** The page's shared transcriber by default. */
  transcriber?: SpeechTranscriber;
}

/** How often the waveform takes a reading. */
export const LEVEL_INTERVAL_MS = 80;

function browserLanguages(): string[] {
  if (typeof navigator === 'undefined') return [];
  return navigator.languages?.length ? [...navigator.languages] : navigator.language ? [navigator.language] : [];
}

/**
 * Records from the microphone and transcribes in the browser with Whisper, in a worker.
 * Nothing is downloaded until the user agrees to it (`asking`, then `accept`).
 * On a computer whose GPU runs the model the text grows while the user speaks; elsewhere it
 * comes when the recording stops. The text goes to the callbacks, never anywhere else.
 */
export function useVoiceInput({
  onStart,
  onLiveText,
  onTranscript,
  onDiscard,
  maxSeconds = MAX_RECORDING_SECONDS,
  transcriber,
}: Options): VoiceInput {
  const supported = useMemo(() => isVoiceInputSupported(), []);
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [seconds, setSeconds] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [live, setLive] = useState(false);
  const [offer, setOffer] = useState<ModelOffer | null>(null);
  const [download, setDownload] = useState<ModelDownload | null>(null);
  const [ready, setReady] = useState<VoiceInput['ready']>(null);
  const [error, setError] = useState<VoiceFailure | null>(null);

  const callbacks = useRef({ onStart, onLiveText, onTranscript, onDiscard });
  callbacks.current = { onStart, onLiveText, onTranscript, onDiscard };
  const phaseRef = useRef<VoicePhase>('idle');
  // Each recording or download is a session; anything that answers for an older one is ignored.
  const sessionRef = useRef(0);
  const streamRef = useRef<MediaStream | null>(null);
  const captureRef = useRef<VoiceCapture | null>(null);
  const transcriptionRef = useRef<LiveTranscription | null>(null);
  const modelRef = useRef<Promise<unknown> | null>(null);
  const timersRef = useRef<Array<ReturnType<typeof setInterval>>>([]);
  const levelRef = useRef(0);
  const capabilitiesRef = useRef<DeviceCapabilities | null>(null);
  const planRef = useRef<ModelPlan | null>(null);
  // The download to try again when one failed; null when it was a recording.
  const failedDownloadRef = useRef<WhisperSize | null>(null);

  const moveTo = useCallback((next: VoicePhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  /** Lets the microphone go: its light turns off as soon as recording ends. */
  const releaseMicrophone = useCallback(() => {
    timersRef.current.forEach(timer => clearInterval(timer));
    timersRef.current = [];
    captureRef.current?.close();
    captureRef.current = null;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    levelRef.current = 0;
  }, []);

  /** Ends the session: nothing it still hands over counts. */
  const drop = useCallback(() => {
    sessionRef.current++;
    transcriptionRef.current?.cancel();
    transcriptionRef.current = null;
    modelRef.current = null;
    releaseMicrophone();
    setDownload(null);
    setLive(false);
  }, [releaseMicrophone]);

  /** A clean slate for what comes next. */
  const begin = useCallback(() => {
    const session = ++sessionRef.current;
    failedDownloadRef.current = null;
    setError(null);
    setOffer(null);
    setReady(null);
    setDownload(null);
    setSeconds(0);
    setLevels([]);
    setLive(false);
    return session;
  }, []);

  const fail = useCallback(
    (session: number, failure: unknown, step: string) => {
      if (session !== sessionRef.current) return;
      drop();
      // Another message box of the page, or Settings, stopped it.
      if (failure instanceof VoiceCancelled) {
        moveTo('idle');
        return;
      }
      const online = typeof navigator === 'undefined' ? undefined : navigator.onLine;
      const cause = voiceErrorKind(failure);
      // SPHERE's own script does not arrive offline either.
      const kind = cause === 'worker' && online === false ? 'offline' : cause;
      const model = planRef.current ? WHISPER_MODELS[planRef.current.size] : null;
      setError({
        kind,
        offersTiny: model?.size === 'base' && (kind === 'memory' || kind === 'model'),
        report: failureReport({
          kind,
          step,
          model: model?.id,
          detail: failure instanceof VoiceInputError ? failure.detail : errorText(failure),
          capabilities: capabilitiesRef.current,
          online,
          userAgent: typeof navigator === 'undefined' ? undefined : navigator.userAgent,
        }),
      });
      moveTo('error');
    },
    [drop, moveTo]
  );

  const stop = useCallback(() => {
    if (phaseRef.current !== 'recording') return;
    const session = sessionRef.current;
    const transcription = transcriptionRef.current;
    moveTo('transcribing');
    releaseMicrophone();
    if (!transcription) return;
    transcription.finish(modelRef.current ?? undefined).then(
      text => {
        if (session !== sessionRef.current) return;
        transcriptionRef.current = null;
        modelRef.current = null;
        setDownload(null);
        setLive(false);
        moveTo('idle');
        callbacks.current.onTranscript(text);
      },
      failure => fail(session, failure, 'transcribing')
    );
  }, [fail, moveTo, releaseMicrophone]);

  /** Follows the download of a model, or joins the one on its way, until it is ready. */
  const fetchModel = useCallback(
    (session: number, plan: ModelPlan, expected: number) => {
      planRef.current = plan;
      setDownload({ size: plan.size, loaded: 0, total: expected, finishing: false });
      moveTo('downloading');
      const engine = transcriber ?? getSpeechTranscriber();
      engine
        .load({ setups: plan.setups }, ({ loaded, total }) => {
          if (session !== sessionRef.current) return;
          setDownload({ size: plan.size, loaded, total: Math.max(expected, total), finishing: total > 0 && loaded >= total });
        })
        // Cut short or not, some files may have arrived.
        .finally(modelStoreChanged)
        .then(() => missingModel(plan.setups[0]))
        .then(
          ({ stored }) => {
            if (session !== sessionRef.current) return;
            setDownload(null);
            setReady({ size: plan.size, kept: stored });
            moveTo('ready');
          },
          failure => {
            if (session === sessionRef.current) failedDownloadRef.current = plan.size;
            fail(session, failure, 'downloading the model');
          }
        );
    },
    [fail, moveTo, transcriber]
  );

  const accept = useCallback(
    (size: WhisperSize) => {
      const session = begin();
      moveTo('checking');
      void (async () => {
        try {
          const capabilities = await deviceCapabilities();
          capabilitiesRef.current = capabilities;
          // Picking the other model is a choice for the next times too, and Settings shows it.
          if (modelPlan(getVoiceSettings().model, capabilities).size !== size) saveVoiceSettings({ model: size });
          const plan = modelPlan(size, capabilities);
          const { bytes } = await missingModel(plan.setups[0]);
          if (session === sessionRef.current) fetchModel(session, plan, bytes);
        } catch (failure) {
          fail(session, failure, 'preparing the download');
        }
      })();
    },
    [begin, fail, fetchModel, moveTo]
  );

  const record = useCallback(
    (session: number, plan: ModelPlan, capture: VoiceCapture) => {
      const mobile = capabilitiesRef.current?.mobile === true;
      setSeconds(0);
      moveTo('starting');
      callbacks.current.onStart?.();

      const engine = transcriber ?? getSpeechTranscriber();
      const transcription = createLiveTranscription({
        transcriber: engine,
        resample: toWhisperRate,
        sampleRate: capture.sampleRate,
        languages: candidateLanguages(browserLanguages()),
        onText: text => {
          if (session === sessionRef.current) callbacks.current.onLiveText?.(text);
        },
      });
      transcriptionRef.current = transcription;

      // The model loads from the browser's cache while the user speaks. Only a GPU that refuses
      // it makes it download the version for the CPU, which shows.
      const model = engine.load({ setups: plan.setups, stored: true }, ({ loaded, total }) => {
        if (session !== sessionRef.current) return;
        setDownload(total > 0 && loaded < total ? { size: plan.size, loaded, total, finishing: false } : null);
      });
      modelRef.current = model;
      model.then(
        loaded => {
          if (session !== sessionRef.current) return;
          setDownload(null);
          if (transcribesLive(loaded.device, mobile) && (phaseRef.current === 'starting' || phaseRef.current === 'recording')) {
            transcription.goLive();
            setLive(true);
          }
        },
        // A model that cannot load stops the recording at once, rather than after the user has spoken.
        failure => {
          if (phaseRef.current === 'starting' || phaseRef.current === 'recording') fail(session, failure, 'loading the model');
        }
      );

      void (async () => {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          });
        } catch (failure) {
          fail(session, failure, 'opening the microphone');
          return;
        }
        if (session !== sessionRef.current) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        streamRef.current = stream;
        try {
          await capture.attach(stream, samples => {
            transcription.append(samples);
            levelRef.current = levelOf(samples);
          });
        } catch (failure) {
          fail(session, new VoiceInputError('capture', errorText(failure)), 'listening to the microphone');
          return;
        }
        if (session !== sessionRef.current) return;
        moveTo('recording');
        const startedAt = Date.now();
        timersRef.current.push(
          setInterval(() => {
            const elapsed = (Date.now() - startedAt) / 1000;
            setSeconds(Math.min(elapsed, maxSeconds));
            if (elapsed >= maxSeconds) stop();
          }, 250),
          setInterval(() => setLevels(current => pushLevel(current, levelRef.current)), LEVEL_INTERVAL_MS)
        );
      })();
    },
    [fail, maxSeconds, moveTo, stop, transcriber]
  );

  const start = useCallback(() => {
    if (phaseRef.current === 'recording' || BUSY_PHASES.includes(phaseRef.current)) return;
    const session = begin();
    planRef.current = null;
    if (!supported) {
      fail(session, new VoiceInputError('unsupported'), 'starting');
      return;
    }
    let capture: VoiceCapture;
    try {
      // From the click itself, so the browser lets the audio run.
      capture = openVoiceCapture();
    } catch (failure) {
      fail(session, new VoiceInputError('capture', errorText(failure)), 'starting');
      return;
    }
    captureRef.current = capture;
    moveTo('checking');

    void (async () => {
      try {
        const capabilities = await deviceCapabilities();
        capabilitiesRef.current = capabilities;
        const plan = modelPlan(getVoiceSettings().model, capabilities);
        const missing = await missingModel(plan.setups[0]);
        if (session !== sessionRef.current) return;
        planRef.current = plan;
        const { model, state } = (transcriber ?? getSpeechTranscriber()).status();
        const inMemory = model === WHISPER_MODELS[plan.size].id;
        if (missing.stored || (inMemory && state === 'loaded')) {
          record(session, plan, capture);
          return;
        }
        // Without the model the microphone stays off.
        releaseMicrophone();
        if (inMemory && state === 'loading') {
          fetchModel(session, plan, missing.bytes);
          return;
        }
        const options = await Promise.all(
          WHISPER_SIZES.map(async size => {
            const { setups, fits } = modelPlan(size, capabilities);
            return { size, fits, ...(await missingModel(setups[0])) };
          })
        );
        if (session !== sessionRef.current) return;
        setOffer({ size: plan.size, recommended: plan.recommended, options });
        moveTo('asking');
      } catch (failure) {
        fail(session, failure, 'looking for the model');
      }
    })();
  }, [begin, fail, fetchModel, moveTo, record, releaseMicrophone, supported, transcriber]);

  const cancel = useCallback(() => {
    const { current } = phaseRef;
    const discarding = current === 'starting' || current === 'recording' || current === 'transcribing';
    drop();
    // Stopping the worker is what stops its downloads. The files that arrived stay for the next time.
    if (current === 'downloading') (transcriber ?? getSpeechTranscriber()).release();
    setError(null);
    setOffer(null);
    setReady(null);
    setLevels([]);
    moveTo('idle');
    if (discarding) callbacks.current.onDiscard?.();
  }, [drop, moveTo, transcriber]);

  const retry = useCallback(() => {
    if (phaseRef.current !== 'error') return;
    const size = failedDownloadRef.current;
    if (size) accept(size);
    else start();
  }, [accept, start]);

  const switchToTiny = useCallback(() => {
    saveVoiceSettings({ model: 'tiny' });
    start();
  }, [start]);

  const dismiss = useCallback(() => {
    setError(null);
    setReady(null);
    if (phaseRef.current === 'error' || phaseRef.current === 'ready') moveTo('idle');
  }, [moveTo]);

  // Leaving the page while recording lets the microphone go and drops what was on its way.
  // A download goes on: the user agreed to it, and the next message box joins it.
  useEffect(() => () => drop(), [drop]);

  const level = phase === 'recording' && levels.length > 0 ? levels[levels.length - 1] : 0;
  return {
    supported,
    phase,
    seconds,
    maxSeconds,
    level,
    levels,
    live,
    offer,
    download,
    ready,
    error,
    start,
    stop,
    accept,
    cancel,
    retry,
    switchToTiny,
    dismiss,
  };
}
