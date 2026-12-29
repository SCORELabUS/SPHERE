import { DEFAULT_VOICE_SETTINGS, parseVoiceSettings, type VoiceSettings } from './speech-model';

/**
 * Settings → AI models → Voice input, kept in this browser (localStorage) rather than in the account:
 * the speech model lives in the browser, so another device chooses for itself.
 */
export const VOICE_SETTINGS_KEY = 'sphere:voiceInput';

let current: VoiceSettings | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());

function read(): VoiceSettings {
  try {
    return parseVoiceSettings(globalThis.localStorage.getItem(VOICE_SETTINGS_KEY));
  } catch {
    // Storage can be blocked: the settings then last as long as the page.
    return DEFAULT_VOICE_SETTINGS;
  }
}

export function getVoiceSettings(): VoiceSettings {
  current ??= read();
  return current;
}

export function saveVoiceSettings(changes: Partial<VoiceSettings>): void {
  current = { ...getVoiceSettings(), ...changes };
  try {
    globalThis.localStorage.setItem(VOICE_SETTINGS_KEY, JSON.stringify(current));
  } catch {
    // As above.
  }
  notify();
}

/** Another tab of this browser changed them. */
const onStorage = (event: StorageEvent) => {
  if (event.key !== null && event.key !== VOICE_SETTINGS_KEY) return;
  current = null;
  notify();
};

export function subscribeToVoiceSettings(listener: () => void): () => void {
  if (listeners.size === 0) globalThis.addEventListener?.('storage', onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) globalThis.removeEventListener?.('storage', onStorage);
  };
}
