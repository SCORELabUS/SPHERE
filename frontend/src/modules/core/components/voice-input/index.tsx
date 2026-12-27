import type { ReactNode } from 'react';
import { MdCheckCircle, MdClose, MdMic, MdStop } from 'react-icons/md';
import { BUSY_PHASES, type VoiceInput } from '../../hooks/useVoiceInput';
import { WHISPER_MODELS } from '../../utils/speech-model';
import { WAVEFORM_BARS, formatClock, formatMegabytes, progressPercent } from '../../utils/voice-input';
import ModelOfferNotice from './model-offer';
import VoiceError from './voice-error';

/**
 * Dictation for a message box, in two parts over one `VoiceInput` (`useDictation`): the
 * microphone beside the text box, and the bar inside the box under the text, with the
 * question before the model is downloaded, its download, the waveform and the time, and what
 * went wrong. Speech is transcribed in this browser (Whisper in a worker), so the audio never
 * leaves the device. Where the browser cannot, the bar suggests the system's own dictation.
 */

const LABELS: Record<VoiceInput['phase'], string> = {
  idle: 'Dictate a message',
  checking: 'Getting ready to dictate',
  asking: 'Dictate a message',
  downloading: 'Downloading the AI model',
  ready: 'Dictate a message',
  starting: 'Waiting for the microphone',
  recording: 'Stop recording',
  transcribing: 'Transcribing',
  error: 'Dictate a message',
};

/** The microphone: click to speak, click again to stop. While recording it grows with the voice. */
export default function VoiceInputButton({ voice, disabled = false }: { voice: VoiceInput; disabled?: boolean }) {
  const { phase } = voice;
  const recording = phase === 'recording';
  const busy = BUSY_PHASES.includes(phase);

  return (
    <button
      type="button"
      onClick={recording ? voice.stop : voice.start}
      disabled={(disabled && !recording) || busy}
      aria-label={LABELS[phase]}
      aria-pressed={recording}
      title={recording ? LABELS.recording : 'Dictate a message: it is transcribed on this device'}
      data-voice-phase={phase}
      className={`relative flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors disabled:cursor-not-allowed ${
        recording
          ? 'bg-tp-severity-error text-tp-on-primary hover:opacity-90'
          : 'text-tp-steel hover:bg-tp-hairline-soft hover:text-tp-ink disabled:opacity-40'
      }`}
    >
      {recording ? (
        <>
          {/* Grows with the voice, so it is plain the microphone hears. */}
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-lg ring-2 ring-tp-severity-error/40 transition-transform duration-75"
            style={{ transform: `scale(${1 + voice.level * 0.35})` }}
          />
          <MdStop size={18} />
        </>
      ) : busy ? (
        <span aria-hidden className="h-4 w-4 animate-spin rounded-full border-2 border-tp-hairline-strong border-t-tp-primary" />
      ) : (
        <MdMic size={18} />
      )}
    </button>
  );
}

/**
 * The bar under the text: the question before a download, the download, a waveform of what
 * the microphone hears with the time against the limit, then the transcription, and errors.
 * It sits inside the message box (`HarveyChatInput`'s `footer`), never over the text.
 */
export function VoiceInputBar({ voice, badge }: { voice: VoiceInput; badge?: ReactNode }) {
  const { phase } = voice;
  if (phase === 'idle' || phase === 'checking') return null;
  return (
    <div
      role={phase === 'error' ? 'alert' : phase === 'asking' ? 'group' : 'status'}
      aria-label={phase === 'asking' ? 'Download an AI model to this browser' : undefined}
      data-voice-bar={phase}
      className="mt-2 animate-fade-in border-t border-tp-hairline pt-2 text-[12px] text-tp-ink"
    >
      {phase === 'asking' && voice.offer ? (
        // Another offer starts from its own model.
        <ModelOfferNotice key={voice.offer.size} offer={voice.offer} onAccept={voice.accept} onDecline={voice.cancel} badge={badge} />
      ) : phase === 'downloading' ? (
        <Downloading voice={voice} badge={badge} />
      ) : phase === 'ready' && voice.ready ? (
        <Ready ready={voice.ready} onDismiss={voice.dismiss} badge={badge} />
      ) : phase === 'error' && voice.error ? (
        <VoiceError voice={voice} failure={voice.error} />
      ) : (
        <Recording voice={voice} badge={badge} />
      )}
    </div>
  );
}

function CloseButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="-mr-1 shrink-0 cursor-pointer rounded p-0.5 text-tp-steel transition-colors hover:bg-tp-hairline-soft hover:text-tp-ink"
    >
      <MdClose size={14} />
    </button>
  );
}

function Recording({ voice, badge }: { voice: VoiceInput; badge?: ReactNode }) {
  const { phase } = voice;
  const recording = phase === 'recording';
  return (
    <>
      <div className="flex items-center gap-2">
        {phase === 'starting' ? (
          <span className="min-w-0 flex-1 truncate text-tp-steel">Allow the microphone to start</span>
        ) : (
          <>
            <span
              aria-hidden
              className={`h-2 w-2 shrink-0 rounded-full ${recording ? 'animate-pulse bg-tp-severity-error' : 'bg-tp-muted'}`}
            />
            <Waveform
              levels={voice.levels}
              active={recording}
              title={voice.live ? 'The text appears as you speak' : 'The text appears when you stop'}
            />
            {recording ? (
              <span
                className="shrink-0 font-mono text-[11px] tabular-nums text-tp-steel"
                title={`Up to ${formatClock(voice.maxSeconds)}`}
              >
                <span className="sr-only">Listening: </span>
                {formatClock(voice.seconds)} / {formatClock(voice.maxSeconds)}
              </span>
            ) : (
              <span className="shrink-0 text-[11px] text-tp-steel">Transcribing…</span>
            )}
          </>
        )}
        {badge}
        <CloseButton label={recording ? 'Discard the recording' : 'Cancel'} onClick={voice.cancel} />
      </div>
      {/* Rare: a GPU that refuses the model makes it download its version for the CPU. */}
      {voice.download ? <DownloadProgress download={voice.download} /> : null}
    </>
  );
}

function Downloading({ voice, badge }: { voice: VoiceInput; badge?: ReactNode }) {
  const { download } = voice;
  if (!download) return null;
  return (
    <>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium">
          {download.finishing ? 'Starting' : 'Downloading'} {WHISPER_MODELS[download.size].name}
        </span>
        {badge}
        <CloseButton label="Cancel the download" onClick={voice.cancel} />
      </div>
      <DownloadProgress download={download} />
    </>
  );
}

function DownloadProgress({ download }: { download: NonNullable<VoiceInput['download']> }) {
  const percent = download.finishing ? 100 : progressPercent(download);
  return (
    <div className="mt-1.5">
      <div
        role="progressbar"
        aria-label="AI model download"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1 w-full overflow-hidden rounded-full bg-tp-hairline"
      >
        <div className="h-full rounded-full bg-tp-primary transition-[width]" style={{ width: `${percent}%` }} />
      </div>
      <p className="mt-1 text-[11px] text-tp-steel">
        {download.finishing
          ? 'Downloaded. It is getting ready, which takes a few seconds.'
          : `${formatMegabytes(download.loaded)} of ${formatMegabytes(download.total)}, only this time. You can keep typing.`}
      </p>
    </div>
  );
}

function Ready({ ready, onDismiss, badge }: { ready: NonNullable<VoiceInput['ready']>; onDismiss: () => void; badge?: ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      <MdCheckCircle size={14} aria-hidden className="mt-0.5 shrink-0 text-tp-severity-success" />
      <p className="min-w-0 flex-1 leading-snug text-tp-ink-tint">
        {WHISPER_MODELS[ready.size].name} is ready. Press the microphone and speak.
        {ready.kept ? null : ' This browser did not keep it, so it will ask again the next time you open SPHERE.'}
      </p>
      {badge}
      <CloseButton label="Dismiss" onClick={onDismiss} />
    </div>
  );
}

/** The latest readings as bars, the newest on the right; they come in from the right as the user speaks. */
function Waveform({ levels, active, title }: { levels: number[]; active: boolean; title: string }) {
  const bars = Array.from({ length: WAVEFORM_BARS }, (_, index) => levels[levels.length - WAVEFORM_BARS + index] ?? 0);
  return (
    <div
      data-waveform
      title={title}
      className={`flex h-6 min-w-0 flex-1 items-center justify-end gap-[2px] overflow-hidden transition-opacity ${active ? '' : 'opacity-40'}`}
    >
      {bars.map((level, index) => (
        <span
          key={index}
          aria-hidden
          className="w-[3px] shrink-0 rounded-full bg-tp-primary transition-[height] duration-75"
          style={{ height: `${Math.max(12, Math.round(level * 100))}%` }}
        />
      ))}
    </div>
  );
}
