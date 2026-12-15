import { useEffect, useMemo, useState } from 'react';

import { countBySeverity, lintPricing2Yaml, type LintResult } from '../services/pricing2yaml/linter';
import type { EditorPreferences } from './useEditorPreferences';

const DEFAULT_DELAY_MS = 400;

const EMPTY_RESULT: LintResult = { diagnostics: [], hasSyntaxError: false };
const EMPTY_STATE = { result: EMPTY_RESULT, lintedValue: null };

export interface Pricing2YamlLintState extends LintResult {
  errors: number;
  warnings: number;
  /** The text this result belongs to, `null` before the first run. */
  lintedValue: string | null;
}

/**
 * Lints the given YAML off the typing critical path.
 *
 * The delay is shorter than the one guarding the preview parse: linting is a
 * pure, local computation, so it can react quickly without hitting the API.
 */
export function usePricing2YamlLinter(
  value: string,
  { lintEnabled, enforceabilityEnabled }: EditorPreferences,
  delayMs: number = DEFAULT_DELAY_MS
): Pricing2YamlLintState {
  const [state, setState] = useState<{ result: LintResult; lintedValue: string | null }>({
    result: EMPTY_RESULT,
    lintedValue: null,
  });

  useEffect(() => {
    if (!lintEnabled || !value) {
      setState(EMPTY_STATE);

      return;
    }

    const timeout = setTimeout(() => {
      setState({ result: lintPricing2Yaml(value, { enforceability: enforceabilityEnabled }), lintedValue: value });
    }, delayMs);

    return () => clearTimeout(timeout);
  }, [value, delayMs, lintEnabled, enforceabilityEnabled]);

  return useMemo(() => {
    const { result, lintedValue } = lintEnabled ? state : EMPTY_STATE;
    // Remove optional warnings immediately when the switch is turned off.
    const diagnostics = enforceabilityEnabled
      ? result.diagnostics
      : result.diagnostics.filter(diagnostic => diagnostic.code !== 'pricing-not-enforceable');
    return { ...result, diagnostics, ...countBySeverity(diagnostics), lintedValue };
  }, [state, lintEnabled, enforceabilityEnabled]);
}
