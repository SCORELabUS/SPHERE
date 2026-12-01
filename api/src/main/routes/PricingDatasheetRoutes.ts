import express from 'express';
import PricingDatasheetController from '../controllers/PricingDatasheetController';
import { requireBetaFeatures } from '../middlewares/BetaFeaturesMiddleware';

const loadFileRoutes = function (app: express.Application) {
  const pricingDatasheetController = new PricingDatasheetController();

  const baseUrl = (process.env.BASE_URL_PATH ?? "") + '/api/v1';

  // Beta: only for users who turned beta features on. Kept outside /pricings/**,
  // like /pricing-graphs, so it cannot clash with a version named "datasheet";
  // PricingDatasheetService applies the pricing's read and PUT rules itself.
  app
    .route(baseUrl + '/pricing-datasheets/:organizationId/:pricingSlug')
    .get(requireBetaFeatures, pricingDatasheetController.show)
    .put(requireBetaFeatures, pricingDatasheetController.replace)
    .delete(requireBetaFeatures, pricingDatasheetController.destroy);
};

export default loadFileRoutes;
