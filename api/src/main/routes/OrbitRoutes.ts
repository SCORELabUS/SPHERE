import express from 'express';
import OrbitController from '../controllers/OrbitController';
import { requireBetaFeatures } from '../middlewares/BetaFeaturesMiddleware';

const loadFileRoutes = function (app: express.Application) {
  const orbitController = new OrbitController();
  const baseUrl = (process.env.BASE_URL_PATH ?? '') + '/api/v1';

  app.route(baseUrl + '/orbit/status').get(orbitController.status);

  app
    .route(baseUrl + '/orbit/conversations')
    .get(orbitController.listConversations)
    .post(orbitController.createConversation);

  app
    .route(baseUrl + '/orbit/conversations/:conversationId')
    .get(orbitController.showConversation)
    .delete(orbitController.deleteConversation);

  app
    .route(baseUrl + '/orbit/conversations/:conversationId/messages')
    .post(orbitController.sendMessage);

  // Beta: ORBIT in the pricing editor. Nothing is stored; the answer is a
  // proposal the editor shows as a diff.
  app.route(baseUrl + '/orbit/editor/messages').post(requireBetaFeatures, orbitController.sendEditorMessage);
  // A pricing suggested by the SaaS pricing design method, as a proposal for the editor (beta).
  app.route(baseUrl + '/orbit/editor/suggestions').post(requireBetaFeatures, orbitController.suggestEditorPricing);

  app.route(baseUrl + '/orbit/plans/:planId').get(orbitController.showPlan);

  app.route(baseUrl + '/orbit/plans/:planId/confirm').post(orbitController.confirmPlan);

  app.route(baseUrl + '/orbit/plans/:planId/cancel').post(orbitController.cancelPlan);

  app
    .route(baseUrl + '/orbit/mcp')
    .post(orbitController.mcp)
    .get(orbitController.mcp)
    .delete(orbitController.mcp);
};

export default loadFileRoutes;
