import { AMINT_FEATURE, HARVEY_FEATURE } from '../ai-models/utils/ai-models';

/** How SPHERE's web app and HARVEY agree on using the models a user chose, HARVEY's and A-MINT's. */

export const USER_MODEL_FEATURE = 'user-llm-provider';

interface HarveyService {
  name: string;
  /** Where HARVEY says whether this service can use a user's model. */
  health: string;
  /** The header its session token goes in. */
  header: string;
}

/** SPHERE's features that run behind HARVEY's API. */
const SERVICES: Record<string, HarveyService> = {
  [HARVEY_FEATURE]: { name: 'HARVEY', health: '/health', header: 'X-Harvey-Provider-Token' },
  [AMINT_FEATURE]: { name: 'A-MINT', health: '/health/a-mint', header: 'X-Amint-Provider-Token' },
};
export const HARVEY_SERVICES: Readonly<Record<string, HarveyService | undefined>> = SERVICES;

/** Whether a service can use a user's model here; `unreachable` when HARVEY did not say. */
export type UserModelSupport = 'yes' | 'no' | 'unreachable';

/** Whether a health answer says the user's own model can be used. */
export function supportsUserModel(health: unknown): boolean {
  const features = (health as { features?: unknown } | null)?.features;
  return Array.isArray(features) && features.includes(USER_MODEL_FEATURE);
}

/** Why a service cannot use the user's model, or null when it can. */
export function supportProblem(feature: string, support: UserModelSupport): string | null {
  const name = SERVICES[feature]?.name;
  if (!name || support === 'yes') return null;
  return support === 'no'
    ? `${name} on this server cannot use your own models yet.`
    : `HARVEY is not answering, so it is not known whether ${name} can use your own models here.`;
}

/** The session tokens as HARVEY takes them. */
export const sessionHeaders = (tokens: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(tokens).flatMap(([feature, token]) => (SERVICES[feature] ? [[SERVICES[feature].header, token]] : [])));
