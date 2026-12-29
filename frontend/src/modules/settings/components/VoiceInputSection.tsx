import { useCallback, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { FiAlertTriangle, FiLoader, FiTrash2 } from 'react-icons/fi';
import { useVoiceSettings } from '../../core/hooks/useVoiceSettings';
import {
  BASE_MAY_NOT_FIT,
  WHISPER_MODELS,
  WHISPER_SIZES,
  downloadBytes,
  modelPlan,
  type ModelChoice,
  type WhisperSize,
} from '../../core/utils/speech-model';
import {
  deleteStoredModel,
  deviceCapabilities,
  missingModel,
  storedModels,
  subscribeToModelStore,
} from '../../core/utils/speech-model-store';
import { getSpeechTranscriber, isVoiceInputSupported } from '../../core/utils/speech-transcriber';
import { formatMegabytes, type DeviceCapabilities } from '../../core/utils/voice-input';
import { saveVoiceSettings } from '../../core/utils/voice-settings';

interface Held {
  bytes: Record<WhisperSize, number>;
  /** Whether every file is here: a download can be cut short. */
  complete: Record<WhisperSize, boolean>;
  runtime: number;
}

async function readHeld(capabilities: DeviceCapabilities): Promise<Held> {
  const [stored, base, tiny] = await Promise.all([
    storedModels(),
    ...WHISPER_SIZES.map(size => missingModel(modelPlan(size, capabilities).setups[0])),
  ]);
  return { bytes: stored.models, complete: { base: base.stored, tiny: tiny.stored }, runtime: stored.runtime };
}

/**
 * Voice input, the last block of Settings → AI models (beta feature `orbit-voice-input`):
 * whether ORBIT's message boxes have a microphone, which speech model they use and what it
 * takes. It is apart from the features above it because it has no provider nor key: all of
 * it belongs to this browser, where the model lives, and nothing is stored in the account.
 */
export default function VoiceInputSection() {
  const settings = useVoiceSettings();
  const [supported] = useState(isVoiceInputSupported);
  const [capabilities, setCapabilities] = useState<DeviceCapabilities | null>(null);
  const [held, setHeld] = useState<Held | null>(null);
  const [deleting, setDeleting] = useState<WhisperSize | null>(null);
  const [deleted, setDeleted] = useState<WhisperSize | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const device = await deviceCapabilities();
    setCapabilities(device);
    setHeld(await readHeld(device));
  }, []);

  useEffect(() => {
    const update = () => void refresh().catch(() => setError('SPHERE could not read what this browser stores.'));
    update();
    // This page's message boxes, or another tab, may download or delete a model meanwhile.
    const unsubscribe = subscribeToModelStore(update);
    globalThis.addEventListener?.('focus', update);
    return () => {
      unsubscribe();
      globalThis.removeEventListener?.('focus', update);
    };
  }, [refresh]);

  const toggle = () => {
    const enabled = !settings.enabled;
    saveVoiceSettings({ enabled });
    // Off, nothing needs the model in memory. It stays downloaded until it is deleted.
    if (!enabled) getSpeechTranscriber().release();
  };

  const remove = async (size: WhisperSize) => {
    setDeleting(size);
    setError(null);
    setDeleted(null);
    try {
      // First out of memory: a download on its way would write its files back.
      getSpeechTranscriber().release();
      await deleteStoredModel(size);
      await refresh();
      setDeleted(size);
    } catch {
      setError(`${WHISPER_MODELS[size].name} could not be deleted. Try again, or clear this site's data in your browser.`);
    } finally {
      setDeleting(null);
    }
  };

  const recommended = capabilities ? modelPlan('auto', capabilities).size : null;
  const plan = capabilities ? modelPlan(settings.model, capabilities) : null;
  const sizeText = (size: WhisperSize) =>
    capabilities ? `about ${formatMegabytes(downloadBytes(modelPlan(size, capabilities).setups[0]))}` : '';
  const options: Array<{ choice: ModelChoice; name: string; about: string; note: string }> = [
    {
      choice: 'auto',
      name: 'Automatic (recommended)',
      about: 'SPHERE picks the model that suits this device.',
      note: recommended ? `${WHISPER_MODELS[recommended].name} here, ${sizeText(recommended)}` : '',
    },
    ...WHISPER_SIZES.map(size => ({
      choice: size,
      name: WHISPER_MODELS[size].name,
      about: WHISPER_MODELS[size].about,
      note: sizeText(size),
    })),
  ];
  const present = held ? WHISPER_SIZES.filter(size => held.bytes[size] > 0) : [];

  return (
    <section aria-labelledby="voice-input-title" className="space-y-4">
      <div>
        <h3 id="voice-input-title" className="text-sm font-medium text-tp-ink">
          Voice input
        </h3>
        <p className="mt-0.5 text-xs text-tp-steel">
          Dictate your messages to ORBIT with an AI model that runs in this browser, with no provider or key: your audio
          never leaves this device. These settings are for this browser only, because the model is stored in it
        </p>
      </div>

      {supported ? null : (
        <div className="flex items-start gap-3 rounded-[12px] border border-tp-severity-warning-border bg-tp-severity-warning-bg px-6 py-4">
          <FiAlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-tp-severity-warning" />
          <p className="text-sm text-tp-ink">This browser cannot transcribe speech here, so the microphone will not work.</p>
        </div>
      )}

      <div className="divide-y divide-tp-hairline rounded-[12px] border border-tp-hairline bg-tp-canvas">
        <div className="flex items-center justify-between gap-4 px-6 py-4">
          <div>
            <p className="text-sm font-medium text-tp-ink">Use voice input</p>
            <p className="text-xs text-tp-steel">
              Show the microphone in ORBIT&apos;s message box, in the chat and in the pricing editor
            </p>
          </div>
          <motion.button
            whileTap={{ scale: 0.9 }}
            type="button"
            role="switch"
            aria-checked={settings.enabled}
            aria-label="Use voice input"
            onClick={toggle}
            className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors duration-200 ${
              settings.enabled ? 'bg-tp-primary' : 'bg-tp-hairline-strong'
            }`}
          >
            <motion.div
              className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-sm"
              animate={{ left: settings.enabled ? 22 : 2 }}
              transition={{ type: 'spring', stiffness: 500, damping: 30 }}
            />
          </motion.button>
        </div>

        <fieldset className="px-6 py-4">
          <legend className="sr-only">Speech model</legend>
          <p aria-hidden className="text-sm font-medium text-tp-ink">
            Speech model
          </p>
          <p className="text-xs text-tp-steel">SPHERE asks before downloading it, the first time you press the microphone</p>
          <div className="mt-3 space-y-2">
            {options.map(option => {
              const active = settings.model === option.choice;
              return (
                <label
                  key={option.choice}
                  className={`flex cursor-pointer items-start gap-3 rounded-[8px] border px-4 py-3 transition-colors ${
                    active ? 'border-tp-primary bg-tp-primary/5' : 'border-tp-hairline hover:border-tp-hairline-strong'
                  }`}
                >
                  <input
                    type="radio"
                    name="voice-input-model"
                    value={option.choice}
                    checked={active}
                    onChange={() => saveVoiceSettings({ model: option.choice })}
                    className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-tp-primary"
                  />
                  {/* On a phone the size goes under the description, where it has room. */}
                  <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:justify-between sm:gap-3">
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-tp-ink">{option.name}</span>
                      <span className="block text-xs text-tp-steel">{option.about}</span>
                    </span>
                    <span className="shrink-0 text-xs text-tp-steel sm:text-right">{option.note}</span>
                  </span>
                </label>
              );
            })}
          </div>
          {plan && !plan.fits ? (
            <p className="mt-3 flex items-start gap-2 text-xs text-tp-ink" data-model-warning>
              <FiAlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-tp-severity-warning" />
              {BASE_MAY_NOT_FIT} SPHERE will use it anyway, and will not change it for another one without telling you.
            </p>
          ) : null}
        </fieldset>

        <div>
          <div className="px-6 py-4">
            <p className="text-sm font-medium text-tp-ink">Downloaded in this browser</p>
            <p className="text-xs text-tp-steel">
              {held === null
                ? 'Looking…'
                : present.length === 0
                  ? 'Nothing: no AI model takes space here.'
                  : `${formatMegabytes(present.reduce((sum, size) => sum + held.bytes[size], held.runtime))} in all, with the ${formatMegabytes(
                      held.runtime
                    )} of the engine that runs them. Deleting the last model deletes it too.`}
            </p>
          </div>
          {held && present.length > 0 ? (
            <ul>
              {present.map(size => (
                <li
                  key={size}
                  data-stored-model={size}
                  className="flex items-center justify-between gap-4 border-t border-tp-hairline px-6 py-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm text-tp-ink">{WHISPER_MODELS[size].name}</p>
                    <p className="text-xs text-tp-steel">
                      {formatMegabytes(held.bytes[size])}
                      {held.complete[size] ? null : ', incomplete: SPHERE asks before downloading the rest'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void remove(size)}
                    disabled={deleting !== null}
                    aria-label={`Delete ${WHISPER_MODELS[size].name}`}
                    className="flex shrink-0 cursor-pointer items-center gap-2 rounded-[8px] border border-tp-hairline-strong px-3 py-1.5 text-xs font-medium text-tp-severity-error transition-colors hover:bg-tp-severity-error-bg disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {deleting === size ? (
                      <FiLoader className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FiTrash2 className="h-3.5 w-3.5" />
                    )}
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>

      {/* Gone once it is downloaded again. */}
      {deleted && held?.bytes[deleted] === 0 ? (
        <p role="status" className="text-xs text-tp-steel">
          {WHISPER_MODELS[deleted].name} was deleted. SPHERE will ask before downloading it again.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-tp-severity-error">
          {error}
        </p>
      ) : null}
    </section>
  );
}
