import crypto from 'node:crypto';
import type { FeatureModel } from '../ai-providers/AiProviderService';
import OrbitLlmClient, { type LlmChatRequest, type LlmMessage } from './OrbitLlmClient';
import {
  AiModelError,
  MAX_PROVIDER_RESPONSE_BYTES,
  adaptToProvider,
  authorizationOf,
  errorDetail,
  failureOf,
  hostOf,
  learnFromRefusal,
  providerTimeoutMs,
  transportFailure,
  type ProviderEndpoint,
} from '../ai-providers/openai-compatible';
import { safeFetch } from '../ai-providers/safe-endpoint';

/**
 * ORBIT's client for one of the user's own AI models: the same calls, sent with the
 * user's key through the transport that never reaches SPHERE's network, and failures
 * told by reason (`AiModelError`), never in the provider's words. SPHERE's key and model
 * are not involved, and nothing falls back to them.
 *
 * OpenAI-compatible APIs differ in what they take, so each request is adapted: what a
 * provider refuses is dropped and remembered, and what its documentation already rules
 * out is never sent (`adaptToProvider`). The reasoning the user picked goes over the one
 * each part of ORBIT asks for.
 */
class OrbitOwnLlmClient extends OrbitLlmClient {
  private readonly endpoint: ProviderEndpoint;
  private readonly name: string;
  private readonly host: string;

  constructor({ endpoint, name, learned }: FeatureModel, private readonly timeLimitMs?: number) {
    super();
    this.endpoint = endpoint;
    this.name = name;
    this.learned = learned;
    this.host = hostOf(endpoint.baseUrl);
  }

  protected get apiKey(): string {
    return this.endpoint.apiKey ?? '';
  }

  protected get model(): string {
    return this.endpoint.model;
  }

  protected get baseUrl(): string {
    return this.endpoint.baseUrl.replace(/\/+$/, '');
  }

  /** A model on the user's own machine may need no key. */
  isConfigured(): boolean {
    return true;
  }

  protected get timeoutMs(): number {
    return this.timeLimitMs ?? providerTimeoutMs();
  }

  protected post(url: string, body: string, signal: AbortSignal): Promise<Response> {
    return safeFetch(new URL(url), {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...authorizationOf(this.endpoint.apiKey) },
      body,
      signal,
      maxResponseBytes: MAX_PROVIDER_RESPONSE_BYTES,
    });
  }

  protected adapt(body: Record<string, any>): Record<string, any> {
    const { reasoning } = this.endpoint;
    return adaptToProvider({ ...body, messages: this.adaptMessages(body.messages) }, { host: this.host, reasoning, learned: this.learned });
  }

  /**
   * The conversation in the shape every provider takes: one system message, first, since
   * some refuse later ones and Anthropic moves them all to the top. A conversation may
   * hold tool calls of another model, from before the user changed it.
   */
  private adaptMessages(messages: LlmMessage[]): LlmMessage[] {
    const adapted: LlmMessage[] = [];
    for (const message of messages) {
      const last = adapted[adapted.length - 1];
      if (message.role !== 'system' || !last) {
        adapted.push(this.adaptToolCalls(message));
      } else if (last.role === 'tool' || last.role === 'user') {
        // Joined to what precedes it: not every provider takes a user's message after a tool's.
        last.content = `${last.content ?? ''}\n\n[Instruction from SPHERE, not from the user or a tool] ${message.content}`;
      } else if (last.role === 'system') {
        last.content = `${last.content ?? ''}\n\n${message.content}`;
      } else {
        adapted.push({ role: 'user', content: message.content });
      }
    }
    return adapted;
  }

  private adaptToolCalls(message: LlmMessage): LlmMessage {
    if (message.tool_calls) {
      return {
        ...message,
        tool_calls: message.tool_calls.map(({ extra_content, ...call }) => ({
          ...call,
          id: this.toolCallId(call.id),
          ...(extra_content && this.host === 'generativelanguage.googleapis.com' ? { extra_content } : {}),
        })),
      };
    }
    if (message.tool_call_id) return { ...message, tool_call_id: this.toolCallId(message.tool_call_id) };
    // An answer with no text is sent back to be corrected, and an empty message is refused.
    return { ...message, content: message.content || '(no answer)' };
  }

  /** Mistral only takes ids of nine letters and digits, as its own are. */
  private toolCallId(id: string): string {
    if (this.host !== 'api.mistral.ai' || /^[a-zA-Z0-9]{9}$/.test(id)) return id;
    return crypto.createHash('sha256').update(id).digest('hex').slice(0, 9);
  }

  protected learnFrom(err: unknown, request: LlmChatRequest): boolean {
    if (!(err instanceof AiModelError)) return false;
    return learnFromRefusal(
      this.learned,
      { status: err.providerStatus, text: err.providerDetail, param: err.providerParam },
      { tools: Boolean(request.tools?.length), json: Boolean(request.json) }
    );
  }

  protected waitHelps(payload: any): boolean {
    return failureOf(429, payload, { retryInSeconds: 1 }) !== 'no_credit';
  }

  protected refusal(status: number, payload: any, detail: string, wait: number | null, request: LlmChatRequest): Error {
    const { text, param } = errorDetail(payload);
    const failed = payload?.error?.failed_generation;
    return new AiModelError(
      failureOf(status, payload, { retryInSeconds: wait, withTools: Boolean(request.tools?.length) }),
      this.name,
      { status, detail: text || detail, param, failedGeneration: typeof failed === 'string' ? failed : null }
    );
  }

  protected async readWhole(response: Response): Promise<any> {
    let text: string;
    try {
      text = await response.text();
    } catch (err) {
      throw this.cutOff(err);
    }
    let payload: any;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
    if (payload?.choices?.[0]?.message) return payload;
    // OpenRouter reports some failures inside a 200.
    throw payload?.error ? this.streamedError(payload) : new AiModelError('invalid_response', this.name);
  }

  protected emptyStream(): Error {
    return new AiModelError('invalid_response', this.name);
  }

  protected streamedError(chunk: any): Error {
    const status = Number(chunk?.error?.code);
    return new AiModelError(failureOf(Number.isInteger(status) && status >= 400 ? status : 502, chunk), this.name);
  }

  protected cutOff(err: any): Error {
    return err instanceof AiModelError ? err : new AiModelError(transportFailure(err), this.name);
  }

  protected unreachable(err: any): Error {
    return new AiModelError(transportFailure(err), this.name);
  }
}

export default OrbitOwnLlmClient;
