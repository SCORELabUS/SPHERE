import container from '../config/container';
import CollectionImportService from '../services/CollectionImportService';
import { handleError } from '../utils/users/helpers';

/** The caller's own collection uploads (ZIPs whose pricings are added in the background). */
class CollectionImportController {
  private collectionImportService: CollectionImportService;

  constructor() {
    this.collectionImportService = container.resolve('collectionImportService');
    this.index = this.index.bind(this);
    this.show = this.show.bind(this);
  }

  async index(req: any, res: any) {
    try {
      const active = String(req.query.active ?? '').toLowerCase() === 'true';
      const collectionId = typeof req.query.collectionId === 'string' ? req.query.collectionId : undefined;
      const imports = await this.collectionImportService.list(req.user, { active, collectionId });
      res.set('Cache-Control', 'no-store');
      res.json({ imports });
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async show(req: any, res: any) {
    try {
      const job = await this.collectionImportService.show(req.params.importId, req.user);
      res.set('Cache-Control', 'no-store');
      res.json(job);
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }
}

export default CollectionImportController;
