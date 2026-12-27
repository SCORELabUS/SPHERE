/**
 * How much a model thinks before it answers. Providers name the setting differently and
 * take different levels, so a level the user picks is written here in each one's words.
 */
export const REASONING_LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ReasoningLevel = (typeof REASONING_LEVELS)[number];
/** `default` leaves it to the feature that asks, and to the model when it asks for nothing. */
export type Reasoning = 'default' | ReasoningLevel;

export const isReasoning = (value: unknown): value is Reasoning =>
  value === 'default' || (REASONING_LEVELS as readonly unknown[]).includes(value);

/** The fields that carry it, dropped together when a provider refuses one. */
export const REASONING_FIELDS = ['reasoning_effort', 'reasoning', 'thinking'] as const;

const ANTHROPIC = 'api.anthropic.com';
const DEEPSEEK = 'api.deepseek.com';
const OPENROUTER = 'openrouter.ai';

// The levels each provider documents for its OpenAI-compatible API (checked 2026-12-25).
// Each model takes some of them: one it refuses is dropped and the model answers with its
// default. Anthropic's compatible API takes no levels, only thinking turned off.
const LEVELS_BY_HOST: Record<string, readonly ReasoningLevel[]> = {
  [ANTHROPIC]: ['none'],
  [DEEPSEEK]: ['none', 'low', 'high', 'max'],
  'generativelanguage.googleapis.com': ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'],
  'api.groq.com': ['none', 'low', 'medium', 'high', 'xhigh'],
  'api.mistral.ai': ['none', 'low', 'medium', 'high', 'max'],
};

/** The levels to offer for a provider; all of them for one that is not known. */
export const reasoningLevelsOf = (host: string): readonly ReasoningLevel[] => LEVELS_BY_HOST[host] ?? REASONING_LEVELS;

/** The request with the reasoning the user picked, over whatever the feature asked for. */
export function withReasoning(body: Record<string, any>, host: string, reasoning: Reasoning): Record<string, any> {
  if (reasoning === 'default') return body;
  const { reasoning_effort: _effort, reasoning: _reasoning, thinking: _thinking, ...rest } = body;
  if (host === ANTHROPIC) return reasoning === 'none' ? { ...rest, thinking: { type: 'disabled' } } : rest;
  if (host === DEEPSEEK) {
    return reasoning === 'none'
      ? { ...rest, thinking: { type: 'disabled' } }
      : { ...rest, thinking: { type: 'enabled' }, reasoning_effort: reasoning };
  }
  if (host === OPENROUTER) return { ...rest, reasoning: { effort: reasoning } };
  return { ...rest, reasoning_effort: reasoning };
}
