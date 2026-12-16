import container from '../config/container';
import PricingFavoriteService from '../services/PricingFavoriteService';
import { handleError } from '../utils/users/helpers';

class PricingFavoriteController {
  private pricingFavoriteService: PricingFavoriteService;

  constructor() {
    this.pricingFavoriteService = container.resolve('pricingFavoriteService');
    this.index = this.index.bind(this);
    this.ids = this.ids.bind(this);
    this.add = this.add.bind(this);
    this.remove = this.remove.bind(this);
  }

  async index(req: any, res: any) {
    try {
      const result = await this.pricingFavoriteService.index(req.user, {
        limit: req.query.limit,
        offset: req.query.offset,
        name: req.query.name,
      });
      res.set('Cache-Control', 'no-store');
      res.json(result);
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async ids(req: any, res: any) {
    try {
      const result = await this.pricingFavoriteService.ids(req.user);
      res.set('Cache-Control', 'no-store');
      res.json(result);
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async add(req: any, res: any) {
    try {
      res.json(await this.pricingFavoriteService.add(req.params.pricingId, req.user));
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async remove(req: any, res: any) {
    try {
      res.json(await this.pricingFavoriteService.remove(req.params.pricingId, req.user));
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }
}

export default PricingFavoriteController;
