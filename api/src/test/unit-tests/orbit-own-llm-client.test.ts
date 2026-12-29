import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import OrbitOwnLlmClient from '../../main/services/orbit/OrbitOwnLlmClient';
import type { LlmMessage, LlmTool } from '../../main/services/orbit/OrbitLlmClient';
import { AiModelError, newLearnedLimits } from '../../main/services/ai-providers/openai-compatible';
import type { Reasoning } from '../../main/services/ai-providers/reasoning';
import { setResolverForTests } from '../../main/services/ai-providers/safe-endpoint';
import { FakeProvider, refuses, says } from '../utils/ai-models/fakeProvider';

const { sent } = vi.hoisted(() => ({ sent: [] as Array<{ url: string; body: any }> }));
// Requests to a known provider's host are answered here; the rest go to the fake server.
vi.mock('../../main/services/ai-providers/safe-endpoint', async importOriginal => {
  const original = await importOriginal<typeof import('../../main/services/ai-providers/safe-endpoint')>();
  return {
    ...original,
    safeFetch: async (target: URL, options: any) => {
      if (target.hostname === '127.0.0.1') return original.safeFetch(target, options);
      sent.push({ url: target.href, body: JSON.parse(options.body) });
      return new Response(JSON.stringify(says('Hi').payload), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  };
});

const TOOLS: LlmTool[] = [{ type: 'function', function: { name: 'list', description: 'Lists', parameters: { type: 'object' } } }];
const HI: LlmMessage[] = [{ role: 'user', content: 'Hi' }];

/** ORBIT's client for the user's own model: what it adapts to each provider and how it tells failures. */
describe('OrbitOwnLlmClient', () => {
  const provider = new FakeProvider();
  const originalHosts = process.env.LLM_PROVIDER_ALLOWED_HOSTS;

  beforeAll(async () => {
    await provider.start();
  });
  beforeEach(() => {
    process.env.LLM_PROVIDER_ALLOWED_HOSTS = provider.host;
  });
  afterEach(() => {
    provider.reset();
    sent.length = 0;
    setResolverForTests();
  });
  afterAll(async () => {
    if (originalHosts === undefined) delete process.env.LLM_PROVIDER_ALLOWED_HOSTS;
    else process.env.LLM_PROVIDER_ALLOWED_HOSTS = originalHosts;
    await provider.stop();
  });

  const client = (options: { baseUrl?: string; reasoning?: Reasoning; model?: string; apiKey?: string | null; timeLimitMs?: number; learned?: ReturnType<typeof newLearnedLimits> } = {}) =>
    new OrbitOwnLlmClient(
      {
        endpoint: {
          baseUrl: options.baseUrl ?? provider.url,
          model: options.model ?? 'mine',
          apiKey: options.apiKey ?? null,
          reasoning: options.reasoning ?? 'default',
        },
        name: 'My model',
        learned: options.learned ?? newLearnedLimits(),
      },
      options.timeLimitMs
    );
  const failure = async (promise: Promise<unknown>): Promise<AiModelError> => {
    const err = await promise.then(() => null, (reason: unknown) => reason);
    expect(err).toBeInstanceOf(AiModelError);
    return err as AiModelError;
  };

  it('uses the user’s key and model and nothing of SPHERE’s, and no Authorization without a key', async () => {
    vi.stubEnv('ORBIT_OPENAI_API_KEY', 'sk-sphere');
    vi.stubEnv('ORBIT_OPENAI_MODEL', 'sphere-model');
    await client({ apiKey: 'sk-user' }).chat({ messages: HI });
    await client().chat({ messages: HI });
    vi.unstubAllEnvs();
    expect(provider.chats.map(hit => [hit.authorization, hit.body.model])).toEqual([['Bearer sk-user', 'mine'], [undefined, 'mine']]);
  });

  it('tells failures by reason and keeps the provider’s words out of the message', async () => {
    provider.reply = () => refuses(401, { message: 'Bad key sk-user at 10.0.0.3' });
    const err = await failure(client().chat({ messages: HI }));
    expect(err.reason).toBe('unauthorized');
    expect(err.message).toBe('Your model "My model" did not answer: the provider rejected the API key.');
    expect(err.providerDetail).toContain('10.0.0.3');
  });

  it('waits when asked to, but not for an account without credit', async () => {
    let calls = 0;
    provider.reply = () => (calls++ === 0 ? refuses(429, { message: 'Slow down, try again in 0.05s' }) : says('Hello'));
    expect((await client().chat({ messages: HI })).content).toBe('Hello');

    provider.hits.length = 0;
    provider.reply = () => refuses(429, { message: 'Quota', code: 'insufficient_quota' }, { 'retry-after': '1' });
    expect((await failure(client().chat({ messages: HI }))).reason).toBe('no_credit');
    expect(provider.chats).toHaveLength(1);
  });

  it('turns reasoning off for a model that only calls tools without it, and remembers', async () => {
    provider.reply = body =>
      body.tools && body.reasoning_effort !== 'none'
        ? refuses(400, { message: 'Function tools with reasoning_effort are not supported in /v1/chat/completions', param: 'reasoning_effort' })
        : says('Fine');
    const learned = newLearnedLimits();
    await client({ learned }).chat({ messages: HI, tools: TOOLS });
    await client({ learned }).chat({ messages: HI, tools: TOOLS });
    await client({ learned }).chat({ messages: HI, reasoningEffort: 'low' });
    expect(provider.chats.map(hit => hit.body.reasoning_effort)).toEqual([undefined, 'none', 'none', 'low']);
  });

  it('drops fields refused one by one, and gives up when the refusal is about something else', async () => {
    provider.reply = body => {
      const refused = ['max_completion_tokens', 'prompt_cache_key'].find(field => field in body);
      // As Mistral words it.
      return refused ? { status: 422, payload: { message: { detail: [{ type: 'extra_forbidden', loc: ['body', refused] }] } } } : says('Fine');
    };
    await client().chat({ messages: HI, maxOutputTokens: 100, cacheKey: 'k' });
    expect(provider.chats).toHaveLength(3);

    provider.hits.length = 0;
    provider.reply = () => refuses(400, { message: 'messages is wrong' });
    expect((await failure(client().chat({ messages: HI, maxOutputTokens: 100 }))).reason).toBe('bad_request');
    expect(provider.chats).toHaveLength(1);
  });

  it('puts a stream back together, Gemini’s signatures included', async () => {
    provider.reply = () => ({
      chunks: [
        { choices: [{ delta: { tool_calls: [{ index: 0, id: 'a', function: { name: 'list', arguments: '{"x"' }, extra_content: { google: { thought_signature: 's' } } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ':1}' } }] } }] },
      ],
    });
    const answer = await client().chatStream({ messages: HI, tools: TOOLS }, () => undefined);
    expect(answer.toolCalls).toEqual([
      { id: 'a', type: 'function', function: { name: 'list', arguments: '{"x":1}' }, extra_content: { google: { thought_signature: 's' } } },
    ]);
  });

  it('reads a whole answer from a server that does not stream, and tells one that says nothing', async () => {
    const written: string[] = [];
    provider.reply = () => says('All at once');
    expect((await client().chatStream({ messages: HI }, text => written.push(text))).content).toBe('All at once');
    expect(written).toEqual(['All at once']);

    provider.reply = () => ({ chunks: [] });
    expect((await failure(client().chatStream({ messages: HI }, () => undefined))).reason).toBe('invalid_response');
    provider.reply = () => ({ status: 200, payload: { hello: 'world' } });
    expect((await failure(client().chat({ messages: HI }))).reason).toBe('invalid_response');
    provider.reply = () => ({ chunks: [{ error: { code: 402, message: 'Insufficient credits' } }] });
    expect((await failure(client().chatStream({ messages: HI }, () => undefined))).reason).toBe('no_credit');
  });

  it('gives up on a model that takes too long, and never calls a private address', async () => {
    const slow = new FakeProvider();
    slow.reply = () => {
      const until = Date.now() + 1;
      while (Date.now() < until);
      return { chunks: [] };
    };
    await slow.start();
    process.env.LLM_PROVIDER_ALLOWED_HOSTS = slow.host;
    // Answers nothing: the request is left open.
    (slow as any).server.removeAllListeners('request');
    (slow as any).server.on('request', () => undefined);
    expect((await failure(client({ baseUrl: slow.url, timeLimitMs: 150 }).chat({ messages: HI }))).reason).toBe('timeout');
    await slow.stop();

    delete process.env.LLM_PROVIDER_ALLOWED_HOSTS;
    expect((await failure(client().chat({ messages: HI }))).reason).toBe('blocked_address');
    expect(provider.hits).toHaveLength(0);
  });

  describe('what each provider takes', () => {
    const CONVERSATION: LlmMessage[] = [
      { role: 'system', content: 'You are ORBIT' },
      { role: 'user', content: 'Hi' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'call_abcdef123', type: 'function', function: { name: 'list', arguments: '{}' }, extra_content: { google: { thought_signature: 's' } } }],
      },
      { role: 'tool', content: '{"ok":true}', tool_call_id: 'call_abcdef123' },
      { role: 'system', content: 'Answer now' },
    ];
    const ask = async (baseUrl: string, request: Partial<Parameters<OrbitOwnLlmClient['chat']>[0]> = {}) => {
      await client({ baseUrl }).chat({ messages: CONVERSATION, ...request });
      return sent[0].body;
    };

    it('keeps a single system message, first, and joins later instructions to what precedes them', async () => {
      const body = await ask('https://api.openai.com/v1');
      expect(body.messages.map((message: any) => message.role)).toEqual(['system', 'user', 'assistant', 'tool']);
      expect(body.messages[3].content).toContain('Answer now');
      expect(body.messages[2].tool_calls[0]).toEqual({ id: 'call_abcdef123', type: 'function', function: { name: 'list', arguments: '{}' } });
      // The conversation itself is left as it was.
      expect(CONVERSATION[3].content).toBe('{"ok":true}');
    });

    it('sends corrections after an answer as the user’s, and never an empty message', async () => {
      const body = await ask('https://api.anthropic.com/v1', {
        messages: [...HI, { role: 'assistant', content: '' }, { role: 'system', content: 'Again' }],
      });
      expect(body.messages.slice(1)).toEqual([
        { role: 'assistant', content: '(no answer)' },
        { role: 'user', content: 'Again' },
      ]);
    });

    it('does not ask Anthropic for JSON mode, which it refuses', async () => {
      expect(await ask('https://api.anthropic.com/v1', { json: true })).not.toHaveProperty('response_format');
      sent.length = 0;
      expect(await ask('https://api.groq.com/openai/v1', { json: true })).toMatchObject({ response_format: { type: 'json_object' } });
    });

    it('gives Gemini its signatures back, and Mistral ids it takes', async () => {
      const gemini = await ask('https://generativelanguage.googleapis.com/v1beta/openai');
      expect(gemini.messages[2].tool_calls[0].extra_content).toEqual({ google: { thought_signature: 's' } });
      sent.length = 0;
      const mistral = await ask('https://api.mistral.ai/v1');
      expect(mistral.messages[2].tool_calls[0].id).toMatch(/^[a-z0-9]{9}$/);
      expect(mistral.messages[3].tool_call_id).toBe(mistral.messages[2].tool_calls[0].id);
    });

    it('turns DeepSeek’s thinking off only to call tools', async () => {
      expect(await ask('https://api.deepseek.com', { tools: TOOLS })).toMatchObject({ thinking: { type: 'disabled' } });
      sent.length = 0;
      expect(await ask('https://api.deepseek.com')).not.toHaveProperty('thinking');
    });

    it('can show the tools and keep the model from calling them', async () => {
      expect(await ask('https://api.openai.com/v1', { tools: TOOLS, toolChoice: 'none' })).toMatchObject({ tool_choice: 'none', tools: TOOLS });
    });
  });

  it('sends the reasoning the user picked over the one each part of ORBIT asks for', async () => {
    await client({ reasoning: 'high' }).chat({ messages: HI, reasoningEffort: 'low' });
    await client({ reasoning: 'high' }).chat({ messages: HI, tools: TOOLS });
    await client().chat({ messages: HI, reasoningEffort: 'low' });
    expect(provider.chats.map(hit => hit.body.reasoning_effort)).toEqual(['high', 'high', 'low']);
  });
});
