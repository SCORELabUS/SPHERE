import type UserAiModelsRepository from '../repositories/mongoose/UserAiModelsRepository';
import type UserRepository from '../repositories/mongoose/UserRepository';
import { hasBetaFeatures } from '../middlewares/BetaFeaturesMiddleware';
import AiProviderService from '../services/ai-providers/AiProviderService';
import { AiFeatureRegistry } from '../services/ai-providers/features';
import { SessionTokens } from '../services/ai-providers/session-token';
import { ORBIT_MESSAGES_PER_HOUR } from '../types/models/Orbit';
import { serverHmac } from '../utils/users/helpers';

/**
 * What SPHERE gives `services/ai-providers`, which knows nothing of SPHERE: its features
 * that run on a language model, the secret that signs sessions and who may use models of
 * their own. A new feature is an entry in the registry (docs/ai-providers.md).
 */

export const ORBIT_FEATURE = 'sphere/orbit';
export const HARVEY_FEATURE = 'sphere/harvey';
export const AMINT_FEATURE = 'sphere/a-mint';

export const aiFeatures = new AiFeatureRegistry([
  {
    id: ORBIT_FEATURE,
    name: 'ORBIT',
    description: 'Manages your organizations and pricings in its chat, and edits and suggests pricings in the editor.',
    needs: { tools: true, json: true },
    limit: `${ORBIT_MESSAGES_PER_HOUR} messages an hour`,
  },
  {
    id: HARVEY_FEATURE,
    name: 'HARVEY',
    description: 'Answers questions about pricings: it decides which analyses to run and explains their results.',
    needs: { json: true },
    limit: null,
    gateway: { sessionMinutes: 15 },
  },
  {
    id: AMINT_FEATURE,
    name: 'A-MINT',
    description: 'Reads the pricing pages you give HARVEY by URL and turns them into pricings. It takes many long calls.',
    needs: { json: true },
    limit: null,
    // An extraction may take 30 minutes, after HARVEY has planned it, and a question may
    // name more than one page.
    gateway: { sessionMinutes: 90, callTimeoutSeconds: 540 },
  },
]);

export const aiSessions = new SessionTokens(serverHmac);

/** Where other services reach users' models: `<path>/<product>/<feature>/chat/completions`. */
export const AI_GATEWAY_PATH = '/api/v1/ai-gateway';

export const isAiGatewayPath = (path: string) => path.startsWith(`${process.env.BASE_URL_PATH ?? ''}${AI_GATEWAY_PATH}/`);

export function createAiProviderService(cradle: {
  userAiModelsRepository: UserAiModelsRepository;
  userRepository: UserRepository;
}): AiProviderService {
  const { userAiModelsRepository, userRepository } = cradle;
  return new AiProviderService({
    store: userAiModelsRepository,
    features: aiFeatures,
    sessions: aiSessions,
    allows: async userId => hasBetaFeatures(await userRepository.findById(userId)),
  });
}
