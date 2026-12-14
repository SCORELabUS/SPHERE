import express from 'express';
import ServiceTreeController from '../controllers/ServiceTreeController';
import { requireBetaFeatures } from '../middlewares/BetaFeaturesMiddleware';

// A published tree has an anonymous view. Signed-in requests and writes
// still use the beta setting; the controller decides which tree is public.
const requireBetaForAuthenticatedReads: express.RequestHandler = (req, res, next) =>
  (req as any).user ? requireBetaFeatures(req, res, next) : next();

const loadFileRoutes = function (app: express.Application) {
  const serviceTreeController = new ServiceTreeController();

  const baseUrl = (process.env.BASE_URL_PATH ?? "") + '/api/v1';

  // Members with beta enabled and visitors to a published tree.
  app
    .route(baseUrl + '/orgs/:organizationId/services')
    .get(requireBetaForAuthenticatedReads, serviceTreeController.show)
    .put(requireBetaFeatures, serviceTreeController.replace);

  // The Markdown files of consumption terms, uploaded before the tree that names them is saved.
  app
    .route(baseUrl + '/orgs/:organizationId/services/documents')
    .post(requireBetaFeatures, serviceTreeController.uploadDocument);
  app
    .route(baseUrl + '/orgs/:organizationId/services/documents/:documentId')
    .get(requireBetaForAuthenticatedReads, serviceTreeController.showDocument);
};

export default loadFileRoutes;
