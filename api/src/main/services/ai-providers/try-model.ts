import {
  newLearnedLimits,
  providerChat,
  type ProviderEndpoint,
  type ProviderFailure,
  type ProviderResult,
} from './openai-compatible';
import type { AiFeature } from './features';

/** What came of trying a model for a feature. */
export interface ModelTrial {
  ok: true;
  latencyMs: number;
  /** Whether it calls tools and answers in JSON, for a feature that needs it; null when it could not be told. */
  tools?: boolean | null;
  json?: boolean | null;
  /** Whether it takes the reasoning picked; only when one was. */
  reasoning?: 'used' | 'without_tools' | 'refused';
}

const TRIAL_TIMEOUT_MS = 30_000;
// Room for a model that thinks before it answers.
const PROBE_MAX_TOKENS = 1024;
const STATUS_TOOL = {
  type: 'function',
  function: {
    name: 'report_status',
    description: 'Reports a status.',
    parameters: { type: 'object', properties: { status: { type: 'string' } }, required: ['status'] },
  },
};

const user = (content: string) => [{ role: 'user', content }];

function callsTools(result: ProviderResult): boolean | null {
  if (!result.ok) return result.reason === 'tools_unsupported' ? false : null;
  const [choice] = result.payload.choices;
  const calls = Array.isArray(choice.message.tool_calls) ? choice.message.tool_calls : [];
  if (calls.some((call: any) => call?.function?.name === STATUS_TOOL.function.name)) return true;
  return choice.finish_reason === 'length' ? null : false;
}

function answersJson(result: ProviderResult): boolean | null {
  if (!result.ok) return null;
  const [choice] = result.payload.choices;
  const text = String(choice.message.content ?? '');
  try {
    return typeof JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) === 'object';
  } catch {
    return choice.finish_reason === 'length' ? null : false;
  }
}

/**
 * Tries a model as a feature will use it: that it answers, and that it does what the
 * feature needs with the reasoning picked. What later calls work around (a provider
 * without JSON mode, say) is worked around here too, so it is not reported missing.
 */
export async function tryModel(
  endpoint: ProviderEndpoint,
  needs: AiFeature['needs']
): Promise<ModelTrial | { ok: false; reason: ProviderFailure }> {
  const learned = newLearnedLimits();
  const ask = (body: Record<string, unknown>) => providerChat(endpoint, body, { learned, timeoutMs: TRIAL_TIMEOUT_MS });

  const started = Date.now();
  const answered = await ask({ messages: user('Reply with the word OK.'), max_completion_tokens: 16 });
  const latencyMs = Date.now() - started;
  if (!answered.ok) return { ok: false, reason: answered.reason };

  const [tools, json] = await Promise.all([
    needs.tools &&
      ask({
        messages: user('Call the tool "report_status" with status "ok". Do not write anything else.'),
        tools: [STATUS_TOOL],
        tool_choice: 'auto',
        max_completion_tokens: PROBE_MAX_TOKENS,
      }).then(callsTools),
    needs.json &&
      ask({
        messages: user('Answer with this JSON object and nothing else: {"status": "ok"}'),
        response_format: { type: 'json_object' },
        max_completion_tokens: PROBE_MAX_TOKENS,
      }).then(answersJson),
  ]);

  const reasoning = learned.refusedFields.has('reasoning_effort') ? 'refused' : learned.toolsNeedNoReasoning ? 'without_tools' : 'used';
  return {
    ok: true,
    latencyMs,
    ...(needs.tools ? { tools: tools as boolean | null } : {}),
    ...(needs.json ? { json: json as boolean | null } : {}),
    ...(endpoint.reasoning === 'default' ? {} : { reasoning }),
  };
}
