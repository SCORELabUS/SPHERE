import express from 'express';
import HealthController from '../controllers/HealthController';

const loadFileRoutes = function (app: express.Application) {
  const baseUrl = (process.env.BASE_URL_PATH ?? "") + '/api/v1';
  const healthController = new HealthController();

  // Public routes (they do not require an API key)
  app.route(`${baseUrl}/healthcheck`).get(healthController.live);
  app.route(`${baseUrl}/healthcheck/ready`).get(healthController.ready);
};

export default loadFileRoutes;
