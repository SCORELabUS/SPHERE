import { beforeEach, describe, expect, it, vi } from 'vitest';
import { adaptToProvider, learnFromRefusal, listProviderModels, newLearnedLimits } from '../../main/services/ai-providers/openai-compatible';
import { reasoningLevelsOf, withReasoning, type Reasoning } from '../../main/services/ai-providers/reasoning';

const { calls, answers } = vi.hoisted(() => ({ calls: [] as string[], answers: {} as Record<string, { status: number; payload: unknown }> }));
vi.mock('../../main/services/ai-providers/safe-endpoint', async importOriginal => ({
  ...(await importOriginal<object>()),
  safeRequest: async (target: URL) => {
    calls.push(target.href);
    const { status, payload } = answers[target.pathname] ?? { status: 404, payload: {} };
    return { status, headers: {}, body: Buffer.from(JSON.stringify(payload)) };
  },
}));

beforeEach(() => {
  calls.length = 0;
  for (const path of Object.keys(answers)) delete answers[path];
});

/** The reasoning a user picks, in the words of each provider's documentation. */
describe('reasoning by provider', () => {
  const asked = { messages: [], reasoning_effort: 'high' };
  it.each<[string, string, Reasoning, object]>([
    ['leaves the feature’s own request alone by default', 'api.openai.com', 'default', { reasoning_effort: 'high' }],
    ['OpenAI, Gemini, Groq, Mistral, Ollama...', 'api.openai.com', 'xhigh', { reasoning_effort: 'xhigh' }],
    ['a server of the user’s own', 'llm.example.com', 'none', { reasoning_effort: 'none' }],
    ['OpenRouter', 'openrouter.ai', 'low', { reasoning: { effort: 'low' } }],
    ['DeepSeek, thinking', 'api.deepseek.com', 'max', { thinking: { type: 'enabled' }, reasoning_effort: 'max' }],
    ['DeepSeek, not thinking', 'api.deepseek.com', 'none', { thinking: { type: 'disabled' } }],
    ['Anthropic, not thinking', 'api.anthropic.com', 'none', { thinking: { type: 'disabled' } }],
  ])('%s', (_name, host, reasoning, expected) => {
    expect(withReasoning(asked, host, reasoning)).toEqual({ messages: [], ...expected });
  });

  it('offers the levels each provider documents, and all of them for one it does not know', () => {
    expect(reasoningLevelsOf('api.anthropic.com')).toEqual(['none']);
    expect(reasoningLevelsOf('api.deepseek.com')).toEqual(['none', 'low', 'high', 'max']);
    expect(reasoningLevelsOf('llm.example.com')).toHaveLength(7);
  });

  it('turns it off only to call tools, where a model needs that', () => {
    const tools = { messages: [], tools: [{}] };
    const learned = newLearnedLimits();
    const options = { host: 'api.openai.com', reasoning: 'high' as const, learned };
    expect(adaptToProvider(tools, options).reasoning_effort).toBe('high');
    expect(learnFromRefusal(learned, { status: 400, param: 'reasoning_effort' }, { tools: true, json: false })).toBe(true);
    expect(adaptToProvider(tools, options).reasoning_effort).toBe('none');
    expect(adaptToProvider({ messages: [] }, options).reasoning_effort).toBe('high');
    // DeepSeek wants its thoughts back with every call after a tool's.
    expect(adaptToProvider(tools, { ...options, host: 'api.deepseek.com', learned: newLearnedLimits() })).toEqual({ ...tools, thinking: { type: 'disabled' } });
  });

  it('stops sending it, in every form, once a provider refuses it, and gives up when nothing is left to drop', () => {
    const learned = newLearnedLimits();
    const refusal = { status: 400, text: 'Reasoning is not supported by this model' };
    expect(learnFromRefusal(learned, refusal, { tools: false, json: false })).toBe(true);
    expect(adaptToProvider(asked, { host: 'openrouter.ai', reasoning: 'high', learned })).toEqual({ messages: [] });
    expect(learnFromRefusal(learned, refusal, { tools: false, json: false })).toBe(false);
    expect(learnFromRefusal(newLearnedLimits(), { status: 500, text: 'reasoning' }, { tools: false, json: false })).toBe(false);
  });
});

describe('the reasoning levels in a provider’s list', () => {
  const list = async (baseUrl: string, apiKey: string | null = null) => {
    const listed = await listProviderModels({ baseUrl, apiKey });
    return listed.ok ? Object.fromEntries(listed.models.map(model => [model.id, model.reasoning])) : listed.reason;
  };

  it('OpenRouter tells the efforts of each model, and checks the key apart, since its list is public', async () => {
    const supported = ['tools', 'reasoning'];
    answers['/api/v1/models'] = {
      status: 200,
      payload: {
        data: [
          { id: 'a/some', supported_parameters: supported, reasoning: { supported_efforts: ['high', 'medium'] } },
          { id: 'a/all', supported_parameters: supported, reasoning: { supported_efforts: null, mandatory: true } },
          { id: 'a/on-off', supported_parameters: supported, reasoning: {} },
          { id: 'a/unclear', supported_parameters: supported },
          { id: 'a/plain', supported_parameters: ['tools'] },
        ],
      },
    };
    answers['/api/v1/key'] = { status: 200, payload: {} };
    expect(await list('https://openrouter.ai/api/v1', 'key')).toEqual({
      'a/some': ['none', 'medium', 'high'],
      'a/all': ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
      'a/on-off': ['none'],
      'a/unclear': undefined,
      'a/plain': [],
    });
    answers['/api/v1/key'] = { status: 401, payload: {} };
    expect(await list('https://openrouter.ai/api/v1', 'wrong')).toBe('unauthorized');
    calls.length = 0;
    await list('https://openrouter.ai/api/v1');
    expect(calls).toEqual(['https://openrouter.ai/api/v1/models']);
  });

  it('Anthropic only says whether thinking can be turned off', async () => {
    const thinking = (disabled: boolean) => ({ capabilities: { thinking: { supported: true, types: { disabled: { supported: disabled } } } } });
    answers['/v1/models'] = { status: 200, payload: { data: [{ id: 'one', ...thinking(true) }, { id: 'two', ...thinking(false) }] } };
    expect(await list('https://api.anthropic.com/v1', 'key')).toEqual({ one: ['none'], two: [] });
  });

  it('says nothing for a provider that says nothing', async () => {
    answers['/v1/models'] = { status: 200, payload: { data: [{ id: 'gpt' }] } };
    expect(await list('https://api.openai.com/v1', 'key')).toEqual({ gpt: undefined });
  });
});
