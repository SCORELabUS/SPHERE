import express from 'express';
import PricingFavoriteController from '../controllers/PricingFavoriteController';

const loadFileRoutes = function (app: express.Application) {
  const pricingFavoriteController = new PricingFavoriteController();

  const baseUrl = (process.env.BASE_URL_PATH ?? "") + '/api/v1';

  // Kept outside of /pricings/** on purpose, like /pricing-follows: that path checks entity
  // permissions on the pricing, which a user who only reads it lacks. Favorites are named by
  // the pricing's identity (pricingId), and PricingFavoriteService applies its visibility rule.
  app.route(baseUrl + '/pricing-favorites').get(pricingFavoriteController.index);
  app.route(baseUrl + '/pricing-favorites/ids').get(pricingFavoriteController.ids);
  app
    .route(baseUrl + '/pricing-favorites/:pricingId')
    .put(pricingFavoriteController.add)
    .delete(pricingFavoriteController.remove);
};

export default loadFileRoutes;
