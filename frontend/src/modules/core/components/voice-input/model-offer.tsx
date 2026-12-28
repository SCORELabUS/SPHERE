import { useId, useState, type ReactNode } from 'react';
import type { ModelOffer } from '../../hooks/useVoiceInput';
import { BASE_MAY_NOT_FIT, VOICE_SETTINGS_PATH, WHISPER_MODELS, type WhisperSize } from '../../utils/speech-model';
import { formatMegabytes } from '../../utils/voice-input';

interface Props {
  offer: ModelOffer;
  onAccept: (size: WhisperSize) => void;
  onDecline: () => void;
  badge?: ReactNode;
}

/** Asked before anything is downloaded: what, how much, where it stays and how to delete it. */
export default function ModelOfferNotice({ offer, onAccept, onDecline, badge }: Props) {
  const [size, setSize] = useState(offer.size);
  const group = useId();
  const picked = offer.options.find(option => option.size === size) ?? offer.options[0];

  return (
    <div>
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-[13px] font-medium leading-snug">Download an AI model to this browser?</p>
        {badge}
      </div>
      <p className="mt-1 leading-snug text-tp-steel">
        To turn your voice into text, SPHERE runs an AI model in this browser. It is downloaded once, from Hugging Face, and your
        audio never leaves this device.
      </p>

      <fieldset className="mt-2 space-y-1">
        <legend className="sr-only">AI model</legend>
        {offer.options.map(option => {
          const { name, about } = WHISPER_MODELS[option.size];
          const active = option.size === size;
          return (
            <label
              key={option.size}
              className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-1.5 transition-colors ${
                active ? 'border-tp-primary bg-tp-primary/5' : 'border-tp-hairline hover:border-tp-hairline-strong'
              }`}
            >
              <input
                type="radio"
                name={group}
                value={option.size}
                checked={active}
                onChange={() => setSize(option.size)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer accent-tp-primary"
              />
              <span className="min-w-0 flex-1 leading-snug">
                <span className="font-medium">{name}</span>
                {option.size === offer.recommended ? <span className="text-tp-steel"> · recommended for this device</span> : null}
                <span className="block text-[11px] text-tp-steel">{about}</span>
              </span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums leading-snug text-tp-steel">
                {option.stored ? 'Downloaded' : formatMegabytes(option.bytes)}
              </span>
            </label>
          );
        })}
      </fieldset>

      {picked.fits ? null : (
        <p className="mt-1.5 leading-snug text-tp-severity-warning" data-model-warning>
          {BASE_MAY_NOT_FIT}
        </p>
      )}

      <p className="mt-1.5 text-[11px] leading-snug text-tp-steel">
        You can delete it, or turn voice input off, in{' '}
        {/* In another tab: what is typed in this message box would go otherwise. */}
        <a href={VOICE_SETTINGS_PATH} target="_blank" rel="noopener" className="cursor-pointer text-tp-link hover:underline">
          Settings → Voice input
        </a>
        .
      </p>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onAccept(size)}
          className="cursor-pointer rounded-lg bg-tp-primary px-3 py-1.5 text-[12px] font-medium text-tp-on-primary transition-opacity hover:opacity-90"
        >
          {picked.stored ? `Use ${WHISPER_MODELS[size].name}` : `Download ${formatMegabytes(picked.bytes)}`}
        </button>
        <button
          type="button"
          onClick={onDecline}
          className="cursor-pointer rounded-lg px-3 py-1.5 text-[12px] font-medium text-tp-steel transition-colors hover:bg-tp-hairline-soft hover:text-tp-ink"
        >
          Not now
        </button>
      </div>
    </div>
  );
}
