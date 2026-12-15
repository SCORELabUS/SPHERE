import { useEffect, useState } from 'react';

const STORAGE_KEY = 'sphere.editor.preferences';

export interface EditorPreferences {
  lintEnabled: boolean;
  enforceabilityEnabled: boolean;
}

export const DEFAULT_EDITOR_PREFERENCES: EditorPreferences = {
  lintEnabled: true,
  enforceabilityEnabled: false,
};

function readPreferences(): EditorPreferences {
  try {
    const stored = globalThis.localStorage.getItem(STORAGE_KEY);
    if (!stored) return DEFAULT_EDITOR_PREFERENCES;
    const value: Partial<EditorPreferences> | null = JSON.parse(stored);
    return {
      lintEnabled: typeof value?.lintEnabled === 'boolean' ? value.lintEnabled : DEFAULT_EDITOR_PREFERENCES.lintEnabled,
      enforceabilityEnabled: value?.enforceabilityEnabled === true,
    };
  } catch {
    return DEFAULT_EDITOR_PREFERENCES;
  }
}

export function useEditorPreferences() {
  const [preferences, setPreferences] = useState(readPreferences);

  useEffect(() => {
    try {
      globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
    } catch {
      // Storage can be blocked. The editor still uses the preferences for this session.
    }
  }, [preferences]);

  const setEditorPreference = (key: keyof EditorPreferences, enabled: boolean) => {
    setPreferences(current => ({ ...current, [key]: enabled }));
  };

  return { preferences, setEditorPreference };
}
