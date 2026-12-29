import express from 'express';
import CollectionImportController from '../controllers/CollectionImportController';

const loadFileRoutes = function (app: express.Application) {
  const collectionImportController = new CollectionImportController();

  const baseUrl = (process.env.BASE_URL_PATH ?? "") + '/api/v1';

  // A ZIP is uploaded with POST /collections/{organizationId}/bulk (with
  // `Prefer: respond-async` it answers 202 with the import). Imports are read
  // here, outside /collections/**, where `/collections/{org}/{slug}` would take
  // the path; CollectionImportService only shows a user their own.
  app.route(baseUrl + '/collection-imports').get(collectionImportController.index);
  app.route(baseUrl + '/collection-imports/:importId').get(collectionImportController.show);
};

export default loadFileRoutes;
