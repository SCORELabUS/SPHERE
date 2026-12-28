import container from '../../config/container';
import type AiProviderService from '../ai-providers/AiProviderService';
import type { AiSettingsView, FeatureView, ProviderView } from '../ai-providers/AiProviderService';
import { REASONING_LEVELS, type Reasoning } from '../ai-providers/reasoning';
import type { OrbitAiModelChoice, OrbitOperation, OrbitPlanDraft } from '../../types/models/Orbit';
import type { LlmTool } from './OrbitLlmClient';
import type { OrbitActor } from './orbitAccess';

/**
 * Which model each feature of SPHERE uses (beta feature `ai-models`), from ORBIT's chat
 * and the MCP server: reading it, and changing it in a plan. The providers themselves are
 * only added, edited and removed in Settings, because that takes their API keys, which
 * never go through a conversation: nothing here takes one, or says anything about one.
 */

export const AI_MODELS_TOOL_NAME = 'get_ai_models';

const AI_MODELS_TOOL: LlmTool = {
  type: 'function',
  function: {
    name: AI_MODELS_TOOL_NAME,
    description:
      "Which AI model each feature of SPHERE uses for this user (ORBIT, HARVEY, A-MINT): SPHERE's own, with its usage limit, or one of the user's, and the providers the user connected with the models picked of each. Never their API keys.",
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
};

export const AI_MODELS_TOOL_LABELS: Record<string, string> = {
  [AI_MODELS_TOOL_NAME]: 'Checking your AI models',
};

const AI_MODELS_PLAN_PART = {
  type: 'array',
  description:
    "The AI model each feature uses for this user: one of a provider they connected, or SPHERE's own. Look them up with get_ai_models first.",
  items: {
    type: 'object',
    properties: {
      feature: { type: 'string', description: 'Its id or name, e.g. "ORBIT".' },
      provider: { type: 'string', description: "The name of one of the user's providers, or SPHERE for SPHERE's own model." },
      model: { type: 'string', description: "The provider's id of the model, as the user gave it or as get_ai_models lists it." },
      reasoning: {
        type: 'string',
        enum: ['default', ...REASONING_LEVELS],
        description: 'How much it thinks. Leave it out unless the user asks.',
      },
    },
    required: ['feature', 'provider'],
    additionalProperties: false,
  },
};

/** ORBIT's tools for this user: with beta features on, also what reads and plans their AI models. */
export function withAiModels(tools: LlmTool[], actor: OrbitActor): LlmTool[] {
  if (!actor.betaFeatures) return tools;
  const planning = tools.map(tool => {
    if (tool.function.name !== 'propose_plan') return tool;
    const parameters = tool.function.parameters as { properties: Record<string, unknown> };
    return {
      ...tool,
      function: { ...tool.function, parameters: { ...parameters, properties: { ...parameters.properties, aiModels: AI_MODELS_PLAN_PART } } },
    };
  });
  return [...planning, AI_MODELS_TOOL];
}

/** What the assistant is told about them, in the chat's prompt and the MCP server's instructions. */
export const AI_MODELS_INSTRUCTIONS =
  "- AI models (beta): tell which model each feature of SPHERE uses for the user (get_ai_models) and change it (aiModels in propose_plan): one of a provider they already connected, or SPHERE's own. Connecting, editing or removing a provider is only done in Settings → AI models (/me/settings?section=ai-models), because it takes its API key: never ask for a key, and if the user writes one, tell them not to share it here and to revoke it.";

const service = (): AiProviderService => container.resolve('aiProviderService');

export async function runAiModelsTool(actor: OrbitActor): Promise<unknown> {
  if (!actor.betaFeatures) return { ok: false, error: `Unknown tool "${AI_MODELS_TOOL_NAME}".` };
  const settings = await service().settings(actor.id);
  return {
    features: settings.features.map(feature => ({
      id: feature.id,
      name: feature.name,
      description: feature.description,
      uses: describeChoice(choiceOf(settings, feature)),
      limitWithSphereModel: feature.limit ?? 'No set limit.',
    })),
    providers: settings.providers.map(provider => ({
      name: provider.name,
      address: new URL(provider.baseUrl).host,
      models: provider.models,
      reasoning: ['default', ...provider.reasoning],
    })),
    note: 'HARVEY and A-MINT run in other services; Settings says whether the ones of this server can already use models of the user.',
    page: '/me/settings?section=ai-models',
  };
}

function choiceOf({ providers }: AiSettingsView, { assignment }: FeatureView): OrbitAiModelChoice | null {
  const provider = assignment?.own && providers.find(item => item.id === assignment.providerId);
  return assignment && provider
    ? { providerId: provider.id, provider: provider.name, model: assignment.model, reasoning: assignment.reasoning }
    : null;
}

/** "OpenAI · gpt-6-luna (high reasoning)", or SPHERE's model. */
export function describeChoice(choice: OrbitAiModelChoice | null): string {
  if (!choice) return "SPHERE's model";
  const reasoning = { default: '', none: ' (no reasoning)' }[choice.reasoning as string] ?? ` (${choice.reasoning} reasoning)`;
  return `${choice.provider} · ${choice.model}${reasoning}`;
}

/** How a plan asks for SPHERE's own model. */
const OWN_MODEL = 'SPHERE';

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Validates the part of a plan that changes which model each feature uses. */
export async function buildAiModelSteps(
  actor: OrbitActor,
  items: NonNullable<OrbitPlanDraft['aiModels']>,
  errors: string[],
  warnings: string[]
): Promise<OrbitOperation[]> {
  if (items.length === 0) return [];
  if (!actor.betaFeatures) {
    errors.push("Changing AI models needs beta features, which the user can turn on in Settings → Beta features.");
    return [];
  }
  const settings = await service().settings(actor.id);
  const operations: OrbitOperation[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const named = String(item?.feature ?? '');
    const feature = settings.features.find(candidate => sameText(candidate.id, named) || sameText(candidate.name, named));
    if (!feature) {
      errors.push(`"${named}" is not a feature with a model to choose. Use one of: ${settings.features.map(one => one.name).join(', ')}.`);
      continue;
    }
    if (seen.has(feature.id)) {
      errors.push(`${feature.name} appears more than once; give each feature once.`);
      continue;
    }
    seen.add(feature.id);

    const from = choiceOf(settings, feature);
    let to: OrbitAiModelChoice | null = null;
    if (!sameText(String(item.provider ?? OWN_MODEL), OWN_MODEL)) {
      const chosen = chooseModel(settings.providers, feature, item);
      if (typeof chosen === 'string') {
        errors.push(chosen);
        continue;
      }
      to = chosen;
    }
    if (describeChoice(from) === describeChoice(to) && from?.providerId === to?.providerId) {
      warnings.push(`${feature.name} already uses ${describeChoice(to)}; left out.`);
      continue;
    }
    if (to && !settings.providers.some(provider => provider.id === to!.providerId && provider.models.includes(to!.model))) {
      warnings.push(`${to.provider} · ${to.model} has not been used before and SPHERE has not tried it; it can be tested in Settings → AI models.`);
    }
    operations.push({ type: 'set_ai_model', feature: { id: feature.id, label: feature.name }, from, to });
  }
  return operations;
}

/** The model an item asks for, or what is wrong with it. */
function chooseModel(
  providers: ProviderView[],
  feature: FeatureView,
  item: NonNullable<OrbitPlanDraft['aiModels']>[number]
): OrbitAiModelChoice | string {
  const named = String(item.provider ?? '');
  const found = providers.filter(provider => sameText(provider.name, named));
  if (found.length === 0) {
    return providers.length
      ? `The user has no provider called "${named}". They have: ${providers.map(provider => provider.name).join(', ')}. New ones are connected in Settings → AI models.`
      : 'The user has not connected any provider. They do it in Settings → AI models, since it takes an API key.';
  }
  if (found.length > 1) return `The user has more than one provider called "${named}": they have to rename one, or change it in Settings → AI models.`;

  const [provider] = found;
  const before = feature.assignment?.providerId === provider.id ? feature.assignment : null;
  const model = String(item.model ?? before?.model ?? '').trim();
  if (!model || model.length > 200) return `Say which model of ${provider.name} ${feature.name} should use.`;
  const levels: string[] = ['default', ...provider.reasoning];
  if (item.reasoning && !levels.includes(item.reasoning)) {
    return `The reasoning for ${provider.name} is one of: ${levels.join(', ')}.`;
  }
  const kept = feature.assignment && levels.includes(feature.assignment.reasoning) ? feature.assignment.reasoning : 'default';
  return { providerId: provider.id, provider: provider.name, model, reasoning: (item.reasoning as Reasoning | undefined) ?? kept };
}

export async function applyAiModel(actor: OrbitActor, operation: Extract<OrbitOperation, { type: 'set_ai_model' }>) {
  const { feature, to } = operation;
  await service().assign(actor.id, { feature: feature.id, ...(to ?? { providerId: null }) });
  return { feature: feature.label, uses: describeChoice(to) };
}
