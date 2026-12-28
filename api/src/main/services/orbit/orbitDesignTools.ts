import type { Pricing } from 'pricing4ts';
import { retrievePricingFromText } from 'pricing4ts/server';
import container from '../../config/container';
import type PricingService from '../PricingService';
import type { LeanOrbitConversation } from '../../types/models/Orbit';
import type { LlmTool } from './OrbitLlmClient';
import type { OrbitActor } from './orbitAccess';
import { readVersion, requesterOf, requireOrganizationId, resolvePricingSlug, showVisible } from './orbitPricingTools';
import { PricingReview, PRIFICATION_METHOD, reviewPricing } from './orbitPricingReview';

/**
 * Pricing design suggestions in ORBIT's chat and MCP server (beta feature
 * `orbit-pricing-suggestions`). One read tool: the method ORBIT suggests
 * pricings with and, given a pricing, how it fares against it. It calls no
 * language model, so through MCP it costs nothing and in the chat only the
 * tokens of its result; the assistant writes the suggestions.
 */

export const PRICING_DESIGN_TOOL_NAME = 'review_pricing_design';
/** The most text taken as `yaml`: the same as ORBIT reads in the editor. */
export const MAX_REVIEWED_YAML_BYTES = 64 * 1024;

export const PRICING_DESIGN_TOOL: LlmTool = {
  type: 'function',
  function: {
    name: PRICING_DESIGN_TOOL_NAME,
    description:
      'The method to suggest SaaS pricings with (features, usage limits, plans, add-ons, prices) and, given a pricing, how it fares against it: plans by tier, common and key features, checks (number of plans, tags and order of the features among them), the features in the recommended order when they are not in it, and configuration space. ' +
      'Name one in SPHERE (organizationId and pricing, optionally version), an attached YAML (attachmentId) or pass its text (yaml). With none, it returns only the method, to design a pricing from a description.',
    parameters: {
      type: 'object',
      properties: {
        organizationId: { type: 'string' },
        pricing: { type: 'string', description: 'Name or slug of the pricing.' },
        version: { type: 'string', description: 'Version label; the newest one you can see by default.' },
        attachmentId: { type: 'string', description: 'A YAML file attached to the conversation.' },
        yaml: { type: 'string', description: 'The Pricing2Yaml text itself.' },
      },
      additionalProperties: false,
    },
  },
};

export const PRICING_DESIGN_TOOL_LABELS: Record<string, string> = {
  [PRICING_DESIGN_TOOL_NAME]: 'Reviewing the pricing design',
};

/** ORBIT's tools for this user: the design tool only joins them with beta features on. */
export function withDesignTool(tools: LlmTool[], actor: OrbitActor): LlmTool[] {
  return actor.betaFeatures ? [...tools, PRICING_DESIGN_TOOL] : tools;
}

/** Runs the design tool; failures come back as data for the model. */
export async function runPricingDesignTool(args: any, actor: OrbitActor, conversation: LeanOrbitConversation): Promise<unknown> {
  if (!actor.betaFeatures) return { ok: false, error: `Unknown tool "${PRICING_DESIGN_TOOL_NAME}".` };
  const target = await readTarget(args ?? {}, actor, conversation);
  if (target === null) {
    return {
      ok: true,
      method: PRIFICATION_METHOD,
      note: 'No pricing was given: design one from the description with this method. Suggest it in words (plans with their price and what each includes, add-ons, usage limits), with the reasons and your assumptions.',
    };
  }
  let parsed: Pricing;
  try {
    // A stored version was already parsed from its text when it was read.
    parsed = target.parsed ?? retrievePricingFromText(target.text);
  } catch (err: any) {
    return {
      ok: false,
      error: `The pricing does not pass SPHERE's validation: ${String(err?.message ?? err).split('\n')[0].slice(0, 400)}`,
      method: PRIFICATION_METHOD,
    };
  }
  return {
    ok: true,
    method: PRIFICATION_METHOD,
    ...(target.pricing ? { pricing: target.pricing } : {}),
    review: forModel(reviewPricing(parsed)),
  };
}

interface Target {
  text: string;
  parsed?: Pricing;
  pricing?: { name: string; version: string };
}

async function readTarget(args: any, actor: OrbitActor, conversation: LeanOrbitConversation): Promise<Target | null> {
  if (typeof args.yaml === 'string' && args.yaml.trim()) {
    if (Buffer.byteLength(args.yaml, 'utf8') > MAX_REVIEWED_YAML_BYTES) {
      throw new Error(`INVALID DATA: The YAML is larger than ${MAX_REVIEWED_YAML_BYTES / 1024} KB`);
    }
    return { text: args.yaml };
  }
  if (typeof args.attachmentId === 'string' && args.attachmentId.trim()) {
    const attachment = conversation.attachments.find(item => item.id === args.attachmentId.trim());
    if (!attachment) throw new Error(`NOT FOUND: There is no attachment "${args.attachmentId}" in this conversation`);
    return { text: attachment.content };
  }
  if (args.organizationId === undefined && args.pricing === undefined) return null;

  const organizationId = requireOrganizationId(args.organizationId);
  const slug = await resolvePricingSlug(organizationId, args.pricing);
  const pricingService: PricingService = container.resolve('pricingService');
  // Seen through show(), so only a version the user may read is reviewed.
  const visible: any = await showVisible(pricingService, slug, organizationId, requesterOf(actor), args.pricing);
  const label = typeof args.version === 'string' && args.version.trim() ? args.version.trim() : visible.versions[0]?.version;
  return {
    text: '',
    parsed: await readVersion(organizationId, slug, visible, label),
    pricing: { name: visible.name, version: String(label) },
  };
}

/** What the model needs of a review: skipped checks and empty lists left out. */
function forModel(review: PricingReview) {
  const { tags, featureOrder, ...rest } = review;
  return {
    ...rest,
    ...(tags.length ? { tags } : {}),
    ...(featureOrder ? { featureOrder } : {}),
    checks: review.checks
      .filter(check => check.status !== 'skip')
      .map(check => ({ title: check.title, status: check.status, ...(check.findings.length ? { findings: check.findings.map(finding => finding.message) } : {}) })),
  };
}
