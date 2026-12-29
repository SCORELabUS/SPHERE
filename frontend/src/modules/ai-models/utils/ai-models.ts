/**
 * The language models a user brings (beta feature `ai-models`): the providers they connect
 * and the model each of SPHERE's features uses. Pure helpers shared by Settings and the
 * assistants' chats; which features there are comes from the API.
 */

export const ORBIT_FEATURE = 'sphere/orbit';
export const HARVEY_FEATURE = 'sphere/harvey';
export const AMINT_FEATURE = 'sphere/a-mint';

export const SPHERE_MODEL_NAME = 'SPHERE’s model';
export const AI_MODELS_SETTINGS_PATH = '/me/settings?section=ai-models';

export type ReasoningLevel = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type Reasoning = 'default' | ReasoningLevel;

export interface AiProvider {
  id: string;
  name: string;
  type: string;
  baseUrl: string;
  apiKey: { last4: string | null; readable: boolean } | null;
  /** Its models picked so far, which every chat offers. */
  models: string[];
  /** The reasoning levels it documents; each model takes some of them. */
  reasoning: ReasoningLevel[];
  updatedAt: string;
}

export interface AiAssignment {
  /** False while the feature uses SPHERE's model; the rest is what to go back to. */
  own: boolean;
  providerId: string;
  model: string;
  reasoning: Reasoning;
}

/** One of SPHERE's features that run on a language model. */
export interface AiFeature {
  id: string;
  name: string;
  description: string;
  needs: Array<'tools' | 'json'>;
  /** The usage limit with SPHERE's model; null when it has none. */
  limit: string | null;
  assignment: AiAssignment | null;
}

export interface AiSettings {
  /** False when this SPHERE server cannot store keys, so no provider can be added. */
  available: boolean;
  providers: AiProvider[];
  features: AiFeature[];
  maxProviders: number;
}

export interface ProviderPreset {
  id: string;
  label: string;
  baseUrl: string;
  /** An example model, shown as the model field's placeholder. */
  modelHint: string;
  /** Whether the provider is used without an API key. */
  keyless?: boolean;
  /** Shown in the form while this preset is picked. */
  note?: string;
}

// Base URLs and models from each provider's documentation, checked on 2026-12-22. All of
// them call tools and answer in JSON, as ORBIT needs.
export const PROVIDER_PRESETS: ProviderPreset[] = [
  { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', modelHint: 'gpt-6-luna' },
  { id: 'anthropic', label: 'Claude', baseUrl: 'https://api.anthropic.com/v1', modelHint: 'claude-sonnet-5-6' },
  {
    id: 'gemini',
    label: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    modelHint: 'gemini-helium',
  },
  { id: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', modelHint: 'openai/gpt-oss-120b' },
  { id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', modelHint: 'openai/gpt-5.2' },
  { id: 'mistral', label: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', modelHint: 'mistral-large-latest' },
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', modelHint: 'deepseek-flash' },
  {
    id: 'ollama',
    label: 'Ollama',
    baseUrl: 'http://localhost:11434/v1',
    modelHint: 'qwen3:8b',
    keyless: true,
    note: 'SPHERE calls the model from its server, not from your browser: a model on your own computer is not reachable. One on the server’s network needs your SPHERE administrator to allow its address.',
  },
];

export const CUSTOM_PRESET_ID = 'custom';

export const presetOf = (id: string) => PROVIDER_PRESETS.find(preset => preset.id === id);

/** The origin of a URL, or '' when it is not one. */
export function originOf(url: string): string {
  try {
    return new URL(url.trim()).origin;
  } catch {
    return '';
  }
}

/** The host to show for a base URL ("api.groq.com"), or the text itself. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * What is wrong with the base URL as typed, or null: an http(s) URL without credentials,
 * query or fragment. The server checks the rest (https, private addresses, DNS).
 */
export function baseUrlProblem(raw: string): string | null {
  const text = raw.trim();
  if (!text) return 'Enter the base URL of your provider.';
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return 'Enter a full URL, such as https://api.openai.com/v1.';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'The URL must start with https://.';
  if (url.username || url.password) return 'Do not put credentials in the URL: use the API key field.';
  if (url.search || url.hash) return 'Remove the query or fragment from the URL.';
  return null;
}

/** The key a provider is saved with: the one it has, one typed now, or none. */
export type KeyChoice = { kind: 'stored' } | { kind: 'typed'; value: string } | { kind: 'none' };

/** The key as the API takes it; left out, the stored one stays. */
export function keyFields(key: KeyChoice): { apiKey?: string | null } {
  if (key.kind === 'stored') return {};
  return { apiKey: (key.kind === 'typed' && key.value.trim()) || null };
}

/** A name for a provider the user did not name: its preset's or its host, told apart from the others. */
export function suggestedName(type: string, baseUrl: string, taken: readonly string[]): string {
  const base = (presetOf(type)?.label ?? hostOf(baseUrl.trim())).slice(0, 50);
  let name = base;
  for (let number = 2; base && taken.includes(name); number++) name = `${base} ${number}`;
  return name;
}

/** One of the user's models, to offer for a feature. */
export interface ModelChoice {
  providerId: string;
  model: string;
  label: string;
}

const choice = (provider: AiProvider, model: string): ModelChoice => ({
  providerId: provider.id,
  model,
  label: `${provider.name} · ${model}`,
});

/** Tells a model from another in a list; '' is SPHERE's. */
export const choiceKey = (picked: Pick<ModelChoice, 'providerId' | 'model'> | null) =>
  picked ? `${picked.providerId} ${picked.model}` : '';

export const featureOf = (settings: AiSettings | null, featureId: string) =>
  settings?.features.find(feature => feature.id === featureId) ?? null;

export const providerOf = (settings: AiSettings | null, providerId: string | undefined) =>
  settings?.providers.find(provider => provider.id === providerId) ?? null;

/** The user's model a feature uses, or null while it uses SPHERE's. */
export function modelInUse(settings: AiSettings | null, featureId: string): ModelChoice | null {
  const assignment = featureOf(settings, featureId)?.assignment;
  const provider = assignment?.own && providerOf(settings, assignment.providerId);
  return provider ? choice(provider, assignment.model) : null;
}

/** The user's models a chat offers: the ones picked so far of every provider whose key works. */
export function modelChoices(settings: AiSettings): ModelChoice[] {
  return settings.providers
    .filter(provider => provider.apiKey?.readable !== false)
    .flatMap(provider => provider.models.map(model => choice(provider, model)));
}

/** The models that could answer instead of the one in use, SPHERE's (null) first. */
export function otherChoices(settings: AiSettings, inUse: ModelChoice | null): Array<ModelChoice | null> {
  return [...(inUse ? [null] : []), ...modelChoices(settings).filter(option => choiceKey(option) !== choiceKey(inUse))];
}

/** The features that use a provider now, which go back to SPHERE's model without it. */
export const featuresUsing = (settings: AiSettings, providerId: string, model?: string) =>
  settings.features.filter(
    ({ assignment }) => assignment?.own && assignment.providerId === providerId && (model === undefined || assignment.model === model)
  );

/** "ORBIT", "ORBIT and HARVEY", "ORBIT, HARVEY and A-MINT". */
export const listed = (names: readonly string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

const REASONING_NAMES: Record<Reasoning, string> = {
  default: 'Default',
  none: 'Off',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Maximum',
};
export const reasoningName = (reasoning: Reasoning) => REASONING_NAMES[reasoning];

/** The reasoning levels to offer for a model: its own when the provider lists them, or else the provider's. */
export function reasoningLevels(provider: AiProvider, model: string, catalog: readonly CatalogModel[]): ReasoningLevel[] {
  return catalog.find(item => item.id === model)?.reasoning ?? provider.reasoning;
}

export interface CatalogModel {
  id: string;
  name?: string;
  tools?: boolean;
  reasoning?: ReasoningLevel[];
}

/** The provider's models that match what is typed, by id or name; all of them for a full id. */
export function matchingModels(models: readonly CatalogModel[], typed: string): CatalogModel[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0 || models.some(model => model.id === typed.trim())) return [...models];
  return models.filter(model => {
    const text = `${model.id} ${model.name ?? ''}`.toLowerCase();
    return words.every(word => text.includes(word));
  });
}
