import { useSyncExternalStore } from 'react';
import type { VoiceSettings } from '../utils/speech-model';
import { getVoiceSettings, subscribeToVoiceSettings } from '../utils/voice-settings';

/** Settings → AI models → Voice input, up to date with this page's changes and the browser's other tabs'. */
export const useVoiceSettings = (): VoiceSettings =>
  useSyncExternalStore(subscribeToVoiceSettings, getVoiceSettings, getVoiceSettings);
