import container from '../config/container';
import PricingDatasheetService from '../services/PricingDatasheetService';
import { handleError } from '../utils/users/helpers';

/** A `collection` query parameter picks among pricings that share a slug, like the pricing routes. */
function lookupOf(req: any): { collection?: string } {
  const collection = typeof req.query?.collection === 'string' ? req.query.collection.trim() : '';
  return collection ? { collection } : {};
}

class PricingDatasheetController {
  private pricingDatasheetService: PricingDatasheetService;

  constructor() {
    this.pricingDatasheetService = container.resolve('pricingDatasheetService');
    this.show = this.show.bind(this);
    this.replace = this.replace.bind(this);
    this.destroy = this.destroy.bind(this);
  }

  async show(req: any, res: any) {
    try {
      const view = await this.pricingDatasheetService.show(
        req.params.organizationId,
        req.params.pricingSlug,
        req.user,
        lookupOf(req)
      );
      res.set('Cache-Control', 'private, no-cache');
      res.json(view);
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async replace(req: any, res: any) {
    try {
      const view = await this.pricingDatasheetService.replace(
        req.params.organizationId,
        req.params.pricingSlug,
        req.body,
        req.user,
        lookupOf(req)
      );
      res.json(view);
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async destroy(req: any, res: any) {
    try {
      await this.pricingDatasheetService.destroy(req.params.organizationId, req.params.pricingSlug, req.user, lookupOf(req));
      res.status(204).send();
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }
}

export default PricingDatasheetController;
