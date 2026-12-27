import { EnvHttpProxyAgent, fetch as fetchThroughProxy } from 'undici';
import { OrbitToolCall } from '../../types/models/Orbit';
import { newLearnedLimits, type LearnedLimits } from '../ai-providers/openai-compatible';

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: OrbitToolCall[];
  tool_call_id?: string;
}

export interface LlmTool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, any>;
  };
}

export interface LlmChatRequest {
  messages: LlmMessage[];
  tools?: LlmTool[];
  /** `none` shows the tools but keeps the model from calling them; `auto` by default. */
  toolChoice?: 'auto' | 'none';
  /** Ask for a single JSON object back instead of free text. */
  json?: boolean;
  /** Told how long the client waits when the provider asks it to slow down. */
  onRateLimit?: (waitSeconds: number) => void;
  /** How much a reasoning model thinks before answering; its thoughts are billed as output. */
  reasoningEffort?: string;
  /** The most the answer may take, thoughts included. */
  maxOutputTokens?: number;
  /** Groups requests that share a prefix, so the provider can answer them from its cache. */
  cacheKey?: string;
}

export interface LlmUsage {
  promptTokens: number;
  cachedTokens: number;
  completionTokens: number;
  reasoningTokens: number;
}

export interface LlmChatResponse {
  content: string | null;
  toolCalls: OrbitToolCall[];
  /** Why the model stopped: 'length' means the answer was cut at maxOutputTokens. */
  finishReason?: string | null;
  usage?: LlmUsage | null;
}

// Request fields that only tune cost. Not every OpenAI-compatible provider takes
// them, so one that is refused is dropped and the request sent again without it.
const OPTIONAL_FIELDS = ['reasoning_effort', 'max_completion_tokens', 'prompt_cache_key'] as const;
type OptionalField = (typeof OPTIONAL_FIELDS)[number];

/** The cost-tuning field a provider's 400 answer complains about, if any. */
function refusedField(err: any): OptionalField | null {
  if (err?.providerStatus !== 400) return null;
  const named = String(err.providerParam ?? '');
  const detail = String(err.providerDetail ?? '');
  return OPTIONAL_FIELDS.find(field => named === field || detail.includes(field)) ?? null;
}

function usageOf(payload: any): LlmUsage | null {
  const usage = payload?.usage;
  if (!usage || typeof usage !== 'object') return null;
  return {
    promptTokens: Number(usage.prompt_tokens) || 0,
    cachedTokens: Number(usage.prompt_tokens_details?.cached_tokens) || 0,
    completionTokens: Number(usage.completion_tokens) || 0,
    reasoningTokens: Number(usage.completion_tokens_details?.reasoning_tokens) || 0,
  };
}

function answerOf(payload: any): LlmChatResponse {
  const choice = payload?.choices?.[0] ?? {};
  const message = choice.message ?? {};
  return {
    content: typeof message.content === 'string' ? message.content : null,
    toolCalls: Array.isArray(message.tool_calls) ? message.tool_calls : [],
    finishReason: typeof choice.finish_reason === 'string' ? choice.finish_reason : null,
    usage: usageOf(payload),
  };
}

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
// ORBIT shares HARVEY's model and key in Compose unless configured separately.
const DEFAULT_MODEL = 'gpt-6-luna';
const REQUEST_TIMEOUT_MS = 90_000;
// Free tiers answer 429 with a short wait; waiting that long beats failing the turn.
const MAX_RATE_LIMIT_WAIT_SECONDS = 60;
const MAX_RATE_LIMIT_RETRIES = 2;

/** How long the provider asked to wait, from its header or from the error text. */
function retryAfterSeconds(response: Response, detail: string): number | null {
  const header = Number(response.headers.get('retry-after'));
  if (Number.isFinite(header) && header > 0) return header;
  const match = detail.match(/try again in\s+(?:(\d+)m)?\s*([\d.]+)\s*s/i);
  if (!match) return null;
  return Number(match[1] ?? 0) * 60 + Number(match[2]);
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const PROXY_VARIABLES = ['https_proxy', 'HTTPS_PROXY', 'http_proxy', 'HTTP_PROXY'];
const NO_PROXY_VARIABLES = ['no_proxy', 'NO_PROXY'];
let proxy: { settings: string; agent: EnvHttpProxyAgent } | null = null;

/**
 * The agent that sends requests through the outbound proxy, when one is set.
 * Production servers only reach the internet through it, and Node's built-in
 * fetch ignores the http(s)_proxy variables, so they are honoured here,
 * no_proxy included. Rebuilt only when those variables change.
 */
function proxyAgent(): EnvHttpProxyAgent | null {
  if (!PROXY_VARIABLES.some(name => process.env[name])) return null;
  const settings = [...PROXY_VARIABLES, ...NO_PROXY_VARIABLES].map(name => process.env[name] ?? '').join('|');
  if (proxy?.settings !== settings) {
    void proxy?.agent.close();
    proxy = { settings, agent: new EnvHttpProxyAgent() };
  }
  return proxy.agent;
}

/**
 * Whether the provider turned the request down because it was streamed: OpenAI,
 * for one, only streams some models to verified organizations.
 */
function isStreamingRefusal(err: any): boolean {
  if (err?.providerStatus !== 400 && err?.providerStatus !== 403) return false;
  return err.providerParam === 'stream' || /\bstream/i.test(String(err.providerDetail ?? ''));
}

/**
 * The only piece of ORBIT that talks to the language model, through OpenAI's
 * chat completions API. Kept behind this class so tests can swap it out.
 */
class OrbitLlmClient {
  protected learned: LearnedLimits = newLearnedLimits();

  protected get apiKey(): string {
    return (
      process.env.ORBIT_OPENAI_API_KEY ||
      process.env.HARVEY_API_KEY ||
      process.env.OPENAI_API_KEY ||
      ''
    );
  }

  protected get model(): string {
    return process.env.ORBIT_OPENAI_MODEL || DEFAULT_MODEL;
  }

  protected get baseUrl(): string {
    return (process.env.ORBIT_OPENAI_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  async chat(request: LlmChatRequest): Promise<LlmChatResponse> {
    let sent: { response: Response; done: () => void };
    try {
      sent = await this.sendTrimmingFields(request, false);
    } catch (err: any) {
      // Some providers (Groq) refuse an answer that is not valid JSON in JSON mode
      // and hand it back in the error. It is still the model's answer: the caller
      // decides what to do with it, such as asking again with what was wrong.
      if (request.json && typeof err?.failedGeneration === 'string') {
        return { content: err.failedGeneration, toolCalls: [], finishReason: null, usage: null };
      }
      throw err;
    }
    const { response, done } = sent;
    try {
      return answerOf(await this.readWhole(response));
    } finally {
      done();
    }
  }

  /** The body of an answer that comes whole. */
  protected async readWhole(response: Response): Promise<any> {
    return response.json().catch(() => ({}));
  }

  /** The error for a stream that said nothing at all, or null when that is just an empty answer. */
  protected emptyStream(): Error | null {
    return null;
  }

  /**
   * Remembers what a refusal says the provider does not take, so it is left out from
   * then on; false when there is nothing to change and the refusal stands.
   */
  protected learnFrom(err: unknown, _request: LlmChatRequest): boolean {
    const field = refusedField(err);
    if (!field || this.learned.refusedFields.has(field)) return false;
    this.learned.refusedFields.add(field);
    return true;
  }

  /**
   * Sends the request; when the provider refuses one of the cost-tuning fields,
   * sends it again without that field, and leaves it out from then on.
   */
  private async sendTrimmingFields(request: LlmChatRequest, stream: boolean) {
    for (;;) {
      try {
        return await this.send(request, stream);
      } catch (err) {
        if (!this.learnFrom(err, request)) throw err;
      }
    }
  }

  /**
   * Same as chat, but hands over the answer's text as it is generated, so the
   * user sees ORBIT writing instead of waiting for the whole reply. Tool calls
   * arrive in fragments too and are put back together here.
   */
  async chatStream(request: LlmChatRequest, onDelta: (text: string) => void): Promise<LlmChatResponse> {
    if (!this.learned.streamingRefused) {
      try {
        return await this.readStream(await this.sendTrimmingFields(request, true), onDelta);
      } catch (err) {
        if (!isStreamingRefusal(err)) throw err;
        // Asked once; from then on every answer is requested whole.
        this.learned.streamingRefused = true;
      }
    }
    const response = await this.chat(request);
    if (response.content) onDelta(response.content);
    return response;
  }

  private async readStream(
    { response, done }: { response: Response; done: () => void },
    onDelta: (text: string) => void
  ): Promise<LlmChatResponse> {
    let content = '';
    let chunks = 0;
    const toolCalls: OrbitToolCall[] = [];

    try {
      // Some servers answer whole even when asked to stream.
      if (response.headers.get('content-type')?.includes('application/json')) {
        const answer = answerOf(await this.readWhole(response));
        if (answer.content) onDelta(answer.content);
        return answer;
      }
      const reader = response.body?.getReader();
      if (!reader) throw new Error('ORBIT UNAVAILABLE: The language model sent an empty stream');
      const decoder = new TextDecoder();
      let buffer = '';

      for (;;) {
        const { done: finished, value } = await reader.read();
        if (finished) break;
        buffer += decoder.decode(value, { stream: true });

        let newline = buffer.indexOf('\n');
        while (newline !== -1) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf('\n');
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (!data || data === '[DONE]') continue;

          let chunk: any;
          try {
            chunk = JSON.parse(data);
          } catch {
            continue;
          }
          if (chunk?.error) throw this.streamedError(chunk);
          chunks++;
          const delta = chunk?.choices?.[0]?.delta ?? {};
          if (typeof delta.content === 'string' && delta.content) {
            content += delta.content;
            onDelta(delta.content);
          }
          for (const fragment of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
            const index = Number.isInteger(fragment.index) ? fragment.index : toolCalls.length;
            const call = (toolCalls[index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
            if (fragment.id) call.id = fragment.id;
            if (fragment.function?.name) call.function.name += fragment.function.name;
            if (fragment.function?.arguments) call.function.arguments += fragment.function.arguments;
            // Gemini signs its calls here and wants the signature back with them.
            if (fragment.extra_content) call.extra_content = fragment.extra_content;
          }
        }
      }
      const nothing = chunks === 0 ? this.emptyStream() : null;
      if (nothing) throw nothing;
    } catch (err) {
      throw this.cutOff(err);
    } finally {
      done();
    }

    return { content: content || null, toolCalls: toolCalls.filter(call => call && call.function.name) };
  }

  /** The error for a failure the provider reports in the middle of a streamed answer. */
  protected streamedError(chunk: any): Error {
    return new Error(`ORBIT UNAVAILABLE: The language model returned an error (${chunk.error.message ?? 'stream error'})`);
  }

  /** The error for an answer that stopped arriving. */
  protected cutOff(err: any): Error {
    const message = String(err?.message ?? err);
    if (message.startsWith('ORBIT UNAVAILABLE')) return err;
    const reason = err?.name === 'AbortError' ? 'the request timed out' : message;
    return new Error(`ORBIT UNAVAILABLE: The answer of the language model was cut off (${reason})`);
  }

  /** The error for a request that got no answer. */
  protected unreachable(err: any): Error {
    const reason = err?.name === 'AbortError' ? 'the request timed out' : String(err?.message ?? err);
    return new Error(`ORBIT UNAVAILABLE: Could not reach the language model (${reason})`);
  }

  /** The error for a request the provider turned down; `wait` is how long it asks to wait. */
  protected refusal(status: number, payload: any, detail: string, wait: number | null, _request: LlmChatRequest): Error {
    if (status === 429) {
      const when = wait !== null ? ` Try again in about ${Math.ceil(wait)} seconds.` : ' Try again in a moment.';
      return new Error(`ORBIT UNAVAILABLE: The AI provider is receiving too many requests right now.${when}`);
    }
    return Object.assign(new Error(`ORBIT UNAVAILABLE: The language model returned an error (${detail})`), {
      providerStatus: status,
      providerDetail: detail,
      providerParam: payload?.error?.param ?? null,
      failedGeneration: typeof payload?.error?.failed_generation === 'string' ? payload.error.failed_generation : null,
    });
  }

  /** Whether waiting as long as a 429 asks is worth it. */
  protected waitHelps(_payload: any): boolean {
    return true;
  }

  protected get timeoutMs(): number {
    return REQUEST_TIMEOUT_MS;
  }

  /** The last change to the request, for providers that want it a little different. */
  protected adapt(body: Record<string, any>): Record<string, any> {
    return body;
  }

  /** Makes the HTTP request. */
  protected async post(url: string, body: string, signal: AbortSignal): Promise<Response> {
    const init = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body,
      signal,
    };
    const agent = proxyAgent();
    return agent
      ? ((await fetchThroughProxy(url, { ...init, dispatcher: agent })) as unknown as Response)
      : fetch(url, init);
  }

  private async send(request: LlmChatRequest, stream: boolean, attempt = 0): Promise<{ response: Response; done: () => void }> {
    if (!this.isConfigured()) {
      throw new Error('ORBIT UNAVAILABLE: No OpenAI API key is configured for ORBIT');
    }

    const model = this.model;
    const body: Record<string, any> = {
      model,
      messages: request.messages,
    };
    if (stream) body.stream = true;
    if (request.tools?.length) {
      body.tools = request.tools;
      body.tool_choice = request.toolChoice ?? 'auto';
    }
    if (request.json && !this.learned.refusedFields.has('response_format')) {
      body.response_format = { type: 'json_object' };
    }
    const optional: Record<OptionalField, unknown> = {
      // Luna defaults to reasoning off across Chat Completions turns so it can call tools.
      reasoning_effort: request.reasoningEffort || (model === 'gpt-6-luna' ? 'none' : undefined),
      max_completion_tokens: request.maxOutputTokens || undefined,
      prompt_cache_key: request.cacheKey || undefined,
    };
    for (const field of OPTIONAL_FIELDS) {
      if (optional[field] !== undefined && !this.learned.refusedFields.has(field)) body[field] = optional[field];
    }

    // The timeout covers the whole exchange, streamed body included.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    const done = () => clearTimeout(timeout);

    let response: Response;
    try {
      response = await this.post(`${this.baseUrl}/chat/completions`, JSON.stringify(this.adapt(body)), controller.signal);
    } catch (err) {
      done();
      throw this.unreachable(err);
    }

    if (!response.ok) {
      const payload: any = await response.json().catch(() => ({}));
      done();
      const detail = String(payload?.error?.message ?? `HTTP ${response.status}`);

      const wait = response.status === 429 ? retryAfterSeconds(response, detail) : null;
      if (wait !== null && wait <= MAX_RATE_LIMIT_WAIT_SECONDS && attempt < MAX_RATE_LIMIT_RETRIES && this.waitHelps(payload)) {
        request.onRateLimit?.(Math.ceil(wait));
        await sleep(Math.ceil(wait * 1000) + 250);
        return this.send(request, stream, attempt + 1);
      }
      throw this.refusal(response.status, payload, detail, wait, request);
    }
    return { response, done };
  }
}

export default OrbitLlmClient;
