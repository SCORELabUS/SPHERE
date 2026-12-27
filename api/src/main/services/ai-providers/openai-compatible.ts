import { EndpointError, UpstreamError, safeRequest } from './safe-endpoint';
import { REASONING_FIELDS, REASONING_LEVELS, withReasoning, type Reasoning, type ReasoningLevel } from './reasoning';

/**
 * The OpenAI-compatible API of a provider a user added (OpenAI, Anthropic's and
 * Gemini's compatibility endpoints, Groq, OpenRouter, Ollama, LM Studio, vLLM...).
 * Every failure is reduced to a reason with a fixed message: what the provider answered
 * is never shown, since it may echo the key or describe the server's network.
 */

/** Where a provider is and the key to call it with. */
export interface ProviderConnection {
  baseUrl: string;
  apiKey: string | null;
}

/** A model of a provider, with the reasoning the user picked for it. */
export interface ProviderEndpoint extends ProviderConnection {
  model: string;
  reasoning: Reasoning;
}

export type ProviderFailure =
  | 'unauthorized'
  | 'no_credit'
  | 'rate_limited'
  | 'model_not_found'
  | 'too_long'
  | 'tools_unsupported'
  | 'bad_request'
  | 'provider_error'
  | 'timeout'
  | 'unreachable'
  | 'blocked_address'
  | 'invalid_response'
  | 'key_unreadable';

const FAILURES: Record<ProviderFailure, string> = {
  unauthorized: 'the provider rejected the API key.',
  no_credit: 'the provider says the account has no credit or quota left.',
  rate_limited: 'the provider is limiting your requests. Wait a moment and try again.',
  model_not_found: 'the provider does not offer this model to your account.',
  too_long: 'the request is longer than this model takes.',
  tools_unsupported: 'this model cannot call tools, which this feature needs.',
  bad_request: 'the provider refused the request.',
  provider_error: 'the provider failed to answer.',
  timeout: 'the provider took too long to answer.',
  unreachable: 'the provider could not be reached.',
  blocked_address: 'its address is on a private or reserved network, which SPHERE does not call.',
  invalid_response: 'the provider did not answer like an OpenAI-compatible API.',
  key_unreadable: 'its stored API key can no longer be read. Enter it again in Settings, AI models.',
};

/** What to tell the user about a failure; with a name, of the model that failed. */
export function failureMessage(reason: ProviderFailure, modelName?: string): string {
  const text = FAILURES[reason];
  return modelName ? `Your model "${modelName}" did not answer: ${text}` : text[0].toUpperCase() + text.slice(1);
}

/**
 * A user's own model failed. The message is safe to show; the provider's words stay in
 * `provider*`, for code that has to tell what it refused.
 */
export class AiModelError extends Error {
  readonly providerStatus?: number;
  readonly providerDetail?: string;
  readonly providerParam?: string;
  readonly failedGeneration?: string | null;

  constructor(
    public readonly reason: ProviderFailure,
    modelName: string,
    provider: { status?: number; detail?: string; param?: string; failedGeneration?: string | null } = {}
  ) {
    super(failureMessage(reason, modelName));
    this.providerStatus = provider.status;
    this.providerDetail = provider.detail;
    this.providerParam = provider.param;
    this.failedGeneration = provider.failedGeneration;
  }
}

/** What a model's provider turned out not to take, so later calls leave it out from the start. */
export interface LearnedLimits {
  refusedFields: Set<string>;
  streamingRefused: boolean;
  /** It only calls tools with its reasoning off. */
  toolsNeedNoReasoning: boolean;
}

export const newLearnedLimits = (): LearnedLimits => ({
  refusedFields: new Set(),
  streamingRefused: false,
  toolsNeedNoReasoning: false,
});

// Fields that only tune an answer. Some providers refuse them, so a refused one is
// dropped and the request sent again, as with the reasoning.
const TUNING_FIELDS = ['max_completion_tokens', 'prompt_cache_key', 'parallel_tool_calls'];

const ANTHROPIC = 'api.anthropic.com';
const DEEPSEEK = 'api.deepseek.com';
const OPENROUTER = 'openrouter.ai';

export const hostOf = (baseUrl: string) => new URL(baseUrl).hostname.toLowerCase();

/** A request in the words of the provider it goes to, without what it is known not to take. */
export function adaptToProvider(
  body: Record<string, any>,
  options: { host: string; reasoning: Reasoning; learned: LearnedLimits }
): Record<string, any> {
  const { host, learned } = options;
  // DeepSeek thinks by default, and then wants its thoughts back with every later call.
  const toolsWithoutReasoning = Boolean(body.tools) && (learned.toolsNeedNoReasoning || host === DEEPSEEK);
  const adapted = { ...withReasoning(body, host, toolsWithoutReasoning ? 'none' : options.reasoning) };
  // Anthropic's compatible API answers 400 to JSON mode; the prompts ask for JSON in words too.
  if (host === ANTHROPIC) delete adapted.response_format;
  for (const field of learned.refusedFields) delete adapted[field];
  return adapted;
}

/**
 * Remembers what a refusal says the provider does not take, so it is left out from then
 * on; false when there is nothing to change and the refusal stands.
 */
export function learnFromRefusal(
  learned: LearnedLimits,
  refusal: { status?: number; text?: string; param?: string },
  asked: { tools: boolean; json: boolean }
): boolean {
  if (refusal.status !== 400 && refusal.status !== 422) return false;
  const { refusedFields } = learned;
  const said = `${refusal.param ?? ''} ${refusal.text ?? ''}`;
  if (/reasoning|thinking/i.test(said) && !refusedFields.has(REASONING_FIELDS[0])) {
    // Some of OpenAI's models only call tools here with their reasoning off.
    if (asked.tools && !learned.toolsNeedNoReasoning) learned.toolsNeedNoReasoning = true;
    else for (const field of REASONING_FIELDS) refusedFields.add(field);
    return true;
  }
  if (asked.json && !refusedFields.has('response_format') && /response_format|json_(object|schema)|json mode/i.test(said)) {
    refusedFields.add('response_format');
    return true;
  }
  const field = TUNING_FIELDS.find(name => said.includes(name) && !refusedFields.has(name));
  if (field) refusedFields.add(field);
  return field !== undefined;
}

// What a service may ask of the provider through the gateway. The model and its reasoning
// are the user's; streaming is not offered.
const FORWARDED_FIELDS = [
  'messages',
  'temperature',
  'top_p',
  'max_tokens',
  'max_completion_tokens',
  'reasoning_effort',
  'response_format',
  'stop',
  'seed',
  'n',
  'presence_penalty',
  'frequency_penalty',
  'tools',
  'tool_choice',
  'parallel_tool_calls',
];

export const MAX_PROVIDER_RESPONSE_BYTES = 4 * 1024 * 1024;

const numberFromEnv = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

/** How long one call to a user's provider may take: a long answer can take minutes. */
export const providerTimeoutMs = () => numberFromEnv('LLM_PROVIDER_TIMEOUT_SECONDS', 180) * 1000;

/** The request body sent to the provider: known fields only, with the user's model. */
export function completionBody(input: Record<string, unknown>, model: string): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const field of FORWARDED_FIELDS) {
    if (input[field] !== undefined) body[field] = input[field];
  }
  body.model = model;
  body.stream = false;
  return body;
}

export function errorDetail(payload: any): { text: string; param: string; code: string; type: string } {
  // Gemini wraps its errors in a list.
  const root = Array.isArray(payload) ? payload[0] : payload;
  const error = root?.error ?? root;
  // Mistral lists the fields it refuses in an object where others write a sentence.
  const message = typeof error === 'string' ? error : error?.message ?? error?.detail ?? '';
  const text = typeof message === 'string' ? message : JSON.stringify(message);
  return {
    text,
    param: String(error?.param ?? ''),
    code: String(error?.code ?? error?.details?.error_code ?? ''),
    type: String(error?.type ?? ''),
  };
}

// How providers say an account ran out of credit or quota. OpenAI and Gemini use 429 for
// it, as for a passing rate limit; Anthropic also 400.
const NO_CREDIT_CODE = /insufficient_quota|credit_balance|(spend|usage)_limit|quota_exceeded|payment_required|billing/i;
const NO_CREDIT_TEXT = /credit balance|out of credits?|insufficient (credit|balance|quota|fund)|billing|spend(ing)? limit|api usage limit|(used|exhausted) (up )?(all|your).*(credit|quota)/i;
const QUOTA_TEXT = /quota|credit|balance/i;
const BAD_KEY_TEXT = /api[ _-]?key\b.*(not valid|invalid|incorrect|expired)|(invalid|incorrect|expired)\b.*api[ _-]?key/i;
const TOO_LONG_TEXT = /context[ _](length|window|size)|(prompt|input|request) is too (long|large)|too many (input )?tokens|maximum.*tokens/i;
const NO_TOOLS_TEXT = /(tools?|tool[ _-](use|call(ing|s)?)|function[ _-]call(ing|s)?)\b.*(not|n't|unsupported)|(not|n't|no endpoints).*support.*(tool|function)/i;
const NO_MODEL_TEXT = /\bmodel\b.*(not (found|exist)|does not exist|unknown|invalid)/i;

/**
 * Why the provider turned a request down. `retryInSeconds` is the wait it asked for: a
 * short one says it is a passing limit, whatever its words.
 */
export function failureOf(
  status: number,
  payload: any,
  options: { retryInSeconds?: number | null; withTools?: boolean } = {}
): ProviderFailure {
  const { text, code, type } = errorDetail(payload);
  if (status === 402 || NO_CREDIT_CODE.test(code) || NO_CREDIT_CODE.test(type)) return 'no_credit';
  if (status === 429) {
    return !options.retryInSeconds && (NO_CREDIT_TEXT.test(text) || QUOTA_TEXT.test(text)) ? 'no_credit' : 'rate_limited';
  }
  if (status < 500 && NO_CREDIT_TEXT.test(text)) return 'no_credit';
  if (status === 401 || status === 403 || (status === 400 && BAD_KEY_TEXT.test(text))) return 'unauthorized';
  if (status >= 500) return 'provider_error';
  if (options.withTools && NO_TOOLS_TEXT.test(text)) return 'tools_unsupported';
  if (status === 413 || code === 'context_length_exceeded' || TOO_LONG_TEXT.test(text)) return 'too_long';
  if (status === 404 || code === 'model_not_found' || NO_MODEL_TEXT.test(text)) return 'model_not_found';
  return 'bad_request';
}

/** The reason behind an error of the safe transport. */
export function transportFailure(err: unknown): ProviderFailure {
  if (err instanceof EndpointError) return err.problem === 'blocked_address' ? 'blocked_address' : 'unreachable';
  if (err instanceof UpstreamError) {
    if (err.kind === 'timeout') return 'timeout';
    if (err.kind === 'too_large' || err.kind === 'redirect') return 'invalid_response';
  }
  return 'unreachable';
}

function parseJson(body: Buffer): any {
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    return undefined;
  }
}

/** The address of one of the API's operations, such as `/chat/completions`. */
export const operationUrl = (baseUrl: string, operation: string) => new URL(baseUrl.replace(/\/+$/, '') + operation);

export const authorizationOf = (apiKey: string | null): Record<string, string> =>
  apiKey ? { authorization: `Bearer ${apiKey}` } : {};

/** The seconds a provider asks to wait before the next request, when it says. */
export function retryAfterOf(header: unknown): number | null {
  const seconds = Number(Array.isArray(header) ? header[0] : header);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

export type ProviderResult =
  | { ok: true; payload: any }
  | { ok: false; reason: ProviderFailure; retryInSeconds?: number | null };

/** Sends one chat completion, answered whole. */
export async function providerChat(
  endpoint: ProviderEndpoint,
  input: Record<string, unknown>,
  options: { learned?: LearnedLimits; timeoutMs?: number } = {}
): Promise<ProviderResult> {
  const learned = options.learned ?? newLearnedLimits();
  const asked = completionBody(input, endpoint.model);
  const host = hostOf(endpoint.baseUrl);

  for (;;) {
    const body = adaptToProvider(asked, { host, reasoning: endpoint.reasoning, learned });
    let response;
    try {
      response = await safeRequest(operationUrl(endpoint.baseUrl, '/chat/completions'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', ...authorizationOf(endpoint.apiKey) },
        body: JSON.stringify(body),
        timeoutMs: options.timeoutMs ?? providerTimeoutMs(),
        maxResponseBytes: MAX_PROVIDER_RESPONSE_BYTES,
      });
    } catch (err) {
      return { ok: false, reason: transportFailure(err) };
    }

    const payload = parseJson(response.body);
    if (response.status >= 200 && response.status < 300) {
      const choices = payload?.choices;
      if (Array.isArray(choices) && choices.length > 0 && typeof choices[0]?.message === 'object') return { ok: true, payload };
      // OpenRouter reports some failures inside a 200.
      const inside = Number(payload?.error?.code);
      if (payload?.error) return { ok: false, reason: failureOf(Number.isInteger(inside) ? inside : 502, payload) };
      return { ok: false, reason: 'invalid_response' };
    }

    // Each refusal rules out something more, so this ends.
    const refusal = { status: response.status, ...errorDetail(payload) };
    if (learnFromRefusal(learned, refusal, { tools: Boolean(body.tools), json: Boolean(body.response_format) })) continue;
    const retryInSeconds = retryAfterOf(response.headers['retry-after']);
    const reason = failureOf(response.status, payload, { retryInSeconds, withTools: 'tools' in body });
    return { ok: false, reason, retryInSeconds };
  }
}

export interface ProviderModel {
  id: string;
  /** How the provider names it, when it differs from the id. */
  name?: string;
  /** Whether it calls tools, when the provider says so. */
  tools?: boolean;
  /** The reasoning levels it takes, when the provider says so; empty for a model without them. */
  reasoning?: ReasoningLevel[];
}

export type ProviderModelList =
  | { ok: true; models: ProviderModel[] }
  /** `no_model_list`: something answered, but not with models. */
  | { ok: false; reason: ProviderFailure | 'no_model_list' };

const MAX_LISTED_MODELS = 1000;
// Models of the same API that do not chat. OpenAI's list does not tell them apart.
const NOT_CHAT = /embed|whisper|\btts\b|transcri|dall-e|image|moderation|realtime|\baudio\b|sora|veo|imagen|davinci|babbage|rerank|speech/i;

/** The reasoning levels a listed model takes; undefined when the list does not say. */
function reasoningOf(item: any): ReasoningLevel[] | undefined {
  // OpenRouter: only models that reason have `reasoning`, with the efforts they take (null
  // for all of them).
  if (Array.isArray(item.supported_parameters)) {
    const { reasoning } = item;
    if (!reasoning) return item.supported_parameters.some((name: unknown) => /reasoning/.test(String(name))) ? undefined : [];
    const efforts = reasoning.supported_efforts;
    return REASONING_LEVELS.filter(level =>
      level === 'none' ? reasoning.mandatory !== true : efforts === null || (Array.isArray(efforts) && efforts.includes(level))
    );
  }
  // Anthropic: its compatible API can only turn the thinking off, in the models that allow it.
  const thinking = item.capabilities?.thinking;
  if (thinking && typeof thinking === 'object') return thinking.types?.disabled?.supported === true ? ['none'] : [];
  return undefined;
}

/** The models the provider offers with this key (GET /models), those that chat only. */
export async function listProviderModels(endpoint: ProviderConnection): Promise<ProviderModelList> {
  const target = operationUrl(endpoint.baseUrl, '/models');
  const headers: Record<string, string> = { accept: 'application/json', ...authorizationOf(endpoint.apiKey) };
  if (target.hostname === ANTHROPIC) {
    // Its own API rather than the compatible one: 20 models a page unless asked for more.
    headers['anthropic-version'] = '2023-06-01';
    target.searchParams.set('limit', '1000');
  }
  const call = { method: 'GET' as const, headers, timeoutMs: 15_000, maxResponseBytes: MAX_PROVIDER_RESPONSE_BYTES };

  let response;
  try {
    // OpenRouter shows its models to anyone, so its list says nothing about the key.
    if (target.hostname === OPENROUTER && endpoint.apiKey) {
      const { status } = await safeRequest(operationUrl(endpoint.baseUrl, '/key'), call);
      if (status === 401 || status === 403) return { ok: false, reason: 'unauthorized' };
    }
    response = await safeRequest(target, call);
  } catch (err) {
    return { ok: false, reason: transportFailure(err) };
  }
  const payload = parseJson(response.body);
  if (response.status < 200 || response.status >= 300) {
    // A provider without the operation answers 404 or 405, and so does a mistaken address.
    const reason = [404, 405, 501].includes(response.status) ? 'no_model_list' : failureOf(response.status, payload);
    return { ok: false, reason };
  }
  const items = Array.isArray(payload) ? payload : payload?.data;
  if (!Array.isArray(items)) return { ok: false, reason: 'no_model_list' };

  const seen = new Set<string>();
  const listed: Array<ProviderModel & { created: number; chats: boolean }> = [];
  for (const item of items) {
    // Gemini prefixes its ids, which its chat takes without the prefix.
    const id = typeof item?.id === 'string' ? item.id.replace(/^models\//, '').trim() : '';
    if (!id || id.length > 200 || seen.has(id)) continue;
    seen.add(id);
    const name = [item.display_name, item.name].find(value => typeof value === 'string' && value.trim() && value !== item.id);
    const parameters = item.supported_parameters;
    const tools = Array.isArray(parameters) ? parameters.includes('tools') : item.capabilities?.function_calling;
    const reasoning = reasoningOf(item);
    listed.push({
      id,
      ...(name ? { name: String(name).slice(0, 200) } : {}),
      ...(typeof tools === 'boolean' ? { tools } : {}),
      ...(reasoning ? { reasoning } : {}),
      created: Number(item.created) || 0,
      chats: item.capabilities?.completion_chat !== false && !NOT_CHAT.test(id),
    });
  }
  const chatting = listed.filter(model => model.chats);
  const models = (chatting.length ? chatting : listed)
    // Newest first where the provider dates them all; otherwise in its own order.
    .sort((a, b) => (a.created && b.created ? b.created - a.created : 0))
    .slice(0, MAX_LISTED_MODELS)
    .map(({ created: _created, chats: _chats, ...model }) => model);
  return { ok: true, models };
}
