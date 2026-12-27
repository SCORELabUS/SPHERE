import express from 'express';
import { AI_GATEWAY_PATH } from '../config/aiProviders';
import AiProviderController from '../controllers/AiProviderController';
import { requireBetaFeatures } from '../middlewares/BetaFeaturesMiddleware';
import { aiGatewayRateLimiter, aiModelCheckRateLimiter } from '../middlewares/RateLimitMiddleware';

const loadFileRoutes = function (app: express.Application) {
  const controller = new AiProviderController();
  const basePath = process.env.BASE_URL_PATH ?? '';
  const settingsUrl = basePath + '/api/v1/users/me/settings/ai-models';
  const own = [controller.requireWebSession, requireBetaFeatures];

  // The providers a user connects and the model each feature uses (beta feature `ai-models`).
  app.route(settingsUrl).get(...own, controller.settings);
  app.route(settingsUrl + '/providers').post(...own, controller.addProvider);
  // Before the routes of one provider, whose id it would otherwise be taken for.
  app.route(settingsUrl + '/providers/check').post(...own, aiModelCheckRateLimiter, controller.checkConnection);
  app.route(settingsUrl + '/providers/:providerId').put(...own, controller.updateProvider).delete(...own, controller.removeProvider);
  app.route(settingsUrl + '/assignments').put(...own, controller.assign);
  app.route(settingsUrl + '/assignments/test').post(...own, aiModelCheckRateLimiter, controller.tryAssignment);
  // What the browser hands to the services that run a feature with the user's model.
  app.route(settingsUrl + '/sessions').post(...own, controller.openSessions);

  // Those services' calls to the user's model: public, authenticated by the session token.
  const gatewayUrl = basePath + AI_GATEWAY_PATH + '/:product/:feature';
  app.route(gatewayUrl + '/session').get(aiGatewayRateLimiter, controller.describeSession);
  app.route(gatewayUrl + '/chat/completions').post(aiGatewayRateLimiter, controller.complete);
};

export default loadFileRoutes;
