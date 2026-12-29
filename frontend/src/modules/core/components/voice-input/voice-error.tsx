import { Fragment, useState } from 'react';
import { MdClose } from 'react-icons/md';
import type { VoiceFailure, VoiceInput } from '../../hooks/useVoiceInput';
import { WHISPER_MODELS } from '../../utils/speech-model';
import { SUGGESTS_SYSTEM_DICTATION, VOICE_ERROR_MESSAGES, devicePlatform, systemDictationTip } from '../../utils/voice-input';

const ACTION =
  'cursor-pointer rounded-lg border border-tp-hairline-strong px-2.5 py-1 text-[12px] font-medium text-tp-ink transition-colors hover:bg-tp-hairline-soft';

/** What went wrong and what to do about it, with the technical details one click away to copy. */
export default function VoiceError({ voice, failure }: { voice: VoiceInput; failure: VoiceFailure }) {
  const tip = SUGGESTS_SYSTEM_DICTATION.has(failure.kind)
    ? systemDictationTip(devicePlatform(typeof navigator === 'undefined' ? {} : navigator))
    : null;

  return (
    <div data-voice-error={failure.kind}>
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 leading-snug text-tp-ink-tint">{VOICE_ERROR_MESSAGES[failure.kind]}</p>
        <button
          type="button"
          onClick={voice.dismiss}
          aria-label="Dismiss"
          title="Dismiss"
          className="-mr-1 shrink-0 cursor-pointer rounded p-0.5 text-tp-steel transition-colors hover:bg-tp-hairline-soft hover:text-tp-ink"
        >
          <MdClose size={14} />
        </button>
      </div>

      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        {/* A browser that lacks what it takes will lack it again. */}
        {failure.kind === 'unsupported' ? null : (
          <button type="button" onClick={voice.retry} className={ACTION}>
            Try again
          </button>
        )}
        {failure.offersTiny ? (
          <button type="button" onClick={voice.switchToTiny} className={ACTION}>
            Use {WHISPER_MODELS.tiny.name}
          </button>
        ) : null}
      </div>

      {tip ? (
        <p className="mt-1.5 leading-snug text-tp-steel" data-system-dictation>
          {tip.text}
          {tip.keys ? (
            <>
              {' '}
              {tip.keys.map((key, index) => (
                <Fragment key={key}>
                  {index > 0 ? ' + ' : null}
                  <kbd className="rounded border border-tp-hairline-strong bg-tp-hairline-soft px-1 font-mono text-[11px] text-tp-ink">
                    {key}
                  </kbd>
                </Fragment>
              ))}
              .
            </>
          ) : null}
        </p>
      ) : null}

      <TechnicalDetails report={failure.report} />
    </div>
  );
}

function TechnicalDetails({ report }: { report: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // The clipboard can be blocked: the text can still be selected.
    }
  };

  return (
    <details className="mt-1.5 text-[11px] text-tp-steel">
      <summary className="cursor-pointer select-none hover:text-tp-ink">Technical details</summary>
      <pre
        data-voice-report
        className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded border border-tp-hairline bg-tp-canvas p-2 font-mono text-[10px] leading-snug"
      >
        {report}
      </pre>
      <button type="button" onClick={() => void copy()} className="mt-1 cursor-pointer text-tp-link hover:underline">
        {copied ? 'Copied' : 'Copy details'}
      </button>
    </details>
  );
}
