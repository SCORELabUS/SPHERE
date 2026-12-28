import { listTerms } from '../services/artifacts/service';
import { hasBetaFeatures } from '../middlewares/BetaFeaturesMiddleware';
import container from '../config/container';
import PricingCollectionService from '../services/PricingCollectionService.js';
import PricingService from '../services/PricingService.js';
import CollectionImportService from '../services/CollectionImportService.js';
import { CollectionIndexQueryParams } from '../types/services/PricingCollection.js';
import path from 'path';
import archiver from 'archiver';
import { handleError } from '../utils/users/helpers';
import { parseIdListFilter } from '../utils/id-list-filter';
import { memberAudience } from '../services/OrganizationMemberViewService';
import { MAX_STORED_PRICING_BYTES, readPricingFile } from '../utils/pricing-files';

class PricingCollectionController {
  private readonly pricingCollectionService: PricingCollectionService;
  private readonly pricingService: PricingService;
  private readonly collectionImportService: CollectionImportService;

  constructor() {
    this.pricingCollectionService = container.resolve('pricingCollectionService');
    this.pricingService = container.resolve('pricingService');
    this.collectionImportService = container.resolve('collectionImportService');
    this.index = this.index.bind(this);
    this.indexByOrganizationId = this.indexByOrganizationId.bind(this);
    this.indexByOrganizationAsMember = this.indexByOrganizationAsMember.bind(this);
    this.indexByAuthenticatedUser = this.indexByAuthenticatedUser.bind(this);
    this.show = this.show.bind(this);
    this.downloadCollection = this.downloadCollection.bind(this);
    this.create = this.create.bind(this);
    this.bulkCreate = this.bulkCreate.bind(this);
    this.addPricingToCollection = this.addPricingToCollection.bind(this);
    // this.generateAnalytics = this.generateAnalytics.bind(this);
    this.update = this.update.bind(this);
    this.destroy = this.destroy.bind(this);
    this.removePricingFromCollection = this.removePricingFromCollection.bind(this);
  }

  async index(req: any, res: any) {
    try {
      const queryParams: CollectionIndexQueryParams = this._transformIndexQueryParams(req.query);

      const result = await this.pricingCollectionService.index(queryParams);
      // result contains { collections, total }
      res.json(result);
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async indexByAuthenticatedUser(req: any, res: any) {
    try {
      const queryParams: CollectionIndexQueryParams = this._transformIndexQueryParams(req.query);
      const targetUserUsername = req.params.username === 'me' ? req.user.username : req.params.username;

      const pricings = await this.pricingCollectionService.indexByUser(
        targetUserUsername,
        req.user,
        queryParams
      );
      res.json(pricings);
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async show(req: any, res: any) {
    try {
      const collection = await this.pricingCollectionService.show(
        req.params.organizationId,
        req.params.collectionSlug,
        req.user
      );
      res.json(collection);
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async indexByOrganizationId(req: any, res: any) {
    try {
      const queryParams: CollectionIndexQueryParams = this._transformIndexQueryParams(req.query);
      const collections = await this.pricingCollectionService.indexByOrganizationId(
        req.params.organizationId,
        req.user,
        queryParams
      );
      res.json(collections);
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  /** The organization's collections as any plain member, or one member, gets them; for its owners and admins. */
  async indexByOrganizationAsMember(req: any, res: any) {
    try {
      const audience = await memberAudience(req);
      const queryParams: CollectionIndexQueryParams = this._transformIndexQueryParams(req.query);
      const collections =
        audience.kind === 'any'
          ? await this.pricingCollectionService.indexByOrganizationIdAsPlainMember(
              req.params.organizationId,
              queryParams
            )
          : await this.pricingCollectionService.indexByOrganizationId(
              req.params.organizationId,
              audience.reader,
              queryParams
            );
      res.set('Cache-Control', 'no-store');
      res.json(collections);
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async downloadCollection(req: any, res: any) {
    try {
      const collectionSlug = req.params.collectionSlug;
      const organizationId = req.params.organizationId;
      const collection = await this.pricingCollectionService.show(organizationId, collectionSlug, req.user);
      const pricings = await this.pricingService.indexByCollection(collection.id);
      // Private versions and unlisted pricings only for who may read the
      // private versions (GET on the collection reaches the pricings in it);
      // anyone else gets the public versions of the listed pricings, as the
      // collection lists them.
      const reader = await container
        .resolve('permissionService')
        .privateReader(req.user, organizationId, req.authType);
      const pricingsToDownload = pricings.filter(
        pricing =>
          (pricing.private !== true && pricing.unlisted !== true) ||
          reader('pricing', String(pricing.slug), collection.slug)
      );

      const terms = hasBetaFeatures(req.user)
        ? await listTerms(req.user, organizationId, String(collection.id), false, true)
        : [];
      if (!terms.length && pricingsToDownload.length === 0) {
        res.status(400).send({ error: 'No pricings to download.' });
        return;
      }

      if (!process.env.COLLECTIONS_FOLDER) {
        throw new Error('Collections folder not defined in the environment.');
      }

      // Read before anything is sent: files may be stored compressed, and a
      // missing one is left out of the archive, as before.
      const entries: Array<{ name: string; content: Buffer }> = [];
      for (const term of terms)
        for (const version of [...(term.versions ?? [])].reverse()) {
          entries.push({
            name: 'consumption-terms/' + term.slug + '/' + version.version + '.md',
            content: Buffer.from(version.content),
          });
        }
      for (const pricing of pricingsToDownload) {
        let content: Buffer;
        try {
          // Only files inside the pricing folders, whatever a stored path says.
          content = await readPricingFile(pricing.yaml, MAX_STORED_PRICING_BYTES);
        } catch {
          continue;
        }
        const extension = path.extname(pricing.yaml) || '.yml';
        // Archive names are a public collection format.  Do not leak or couple
        // them to the internal, organization-namespaced storage path.
        entries.push({ name: path.posix.join(pricing.name, `${pricing.version}${extension}`), content });
      }

      const zipFileName = `${collectionSlug}.zip`;
      res.setHeader('Content-Disposition', `attachment; filename=${zipFileName}`);
      res.setHeader('Content-Type', 'application/zip');

      const archive = archiver('zip', { zlib: { level: 9 } });
      archive.on('error', err => {
        console.error('❌ ERROR with archiver:', err);
        res.status(500).send({ error: 'Error generating the ZIP.' });
      });

      // Event that confirms when the zip has been generated and closes the connection
      archive.on('end', () => {
        res.end();
      });

      archive.pipe(res);

      for (const entry of entries) {
        archive.append(entry.content, { name: entry.name });
      }

      archive.on('error', (err: any) => {
        throw new Error(err);
      });
      archive.finalize();
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async create(req: any, res: any) {
    try {
      const pricing = await this.pricingCollectionService.create(
        req.body,
        req.params.organizationId,
        req.user
      );
      res.status(201).json(pricing);
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  /**
   * Creates a collection from a ZIP. Its pricings are added in the background
   * (CollectionImportService): with `Prefer: respond-async` the answer is 202
   * with the import, at once; without it the request waits for the end and
   * answers 201 as it always did.
   */
  async bulkCreate(req: any, res: any) {
    try {
      const background = /(^|[\s,])respond-async([\s,;]|$)/i.test(String(req.get?.('Prefer') ?? ''));
      const { job, collection } = await this.collectionImportService.start(
        req.file,
        req.body,
        req.params.organizationId,
        req.user
      );
      if (background) {
        const baseUrl = (process.env.BASE_URL_PATH ?? '') + '/api/v1';
        res.set('Preference-Applied', 'respond-async');
        res.set('Location', `${baseUrl}/collection-imports/${job.id}`);
        res.status(202).json({ import: job, collection });
        return;
      }
      const finished = await this.collectionImportService.waitFor(job.id);
      if (finished.status === 'failed') throw new Error(finished.error ?? 'The collection upload failed.');
      const { importing: _importing, ...created } = collection as typeof collection & { importing?: unknown };
      res.status(201).json({ collection: created, pricingsWithErrors: finished.pricingsWithErrors });
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async addPricingToCollection(req: any, res: any) {
    try {
      const result = await this.pricingService.addPricingToCollection(
        req.body.pricingSlug,
        req.params.organizationId,
        req.params.collectionSlug,
        req.user,
        req.body.unassignedPricingId
      );

      if (!result) {
        res
          .status(404)
          .send({ error: 'ERROR: Pricing not found or you are not a member of the organization' });
        return;
      }

      res.json({ message: 'Pricing added to collection successfully' });
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async update(req: any, res: any) {
    try {
      const collection = await this.pricingCollectionService.update(
        req.params.organizationId,
        req.params.collectionSlug,
        req.body,
        req.user
      );
      await this.pricingService.updatePricingsCollectionName(
        req.params.collectionSlug,
        collection.name,
        collection.id
      );
      res.json(collection);
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async destroy(req: any, res: any) {
    try {
      const { cascade } = req.query;
      const deleteCascade = String(cascade).toLowerCase() === 'true';

      const result = await this.pricingCollectionService.destroy(
        req.params.organizationId,
        req.params.collectionSlug,
        deleteCascade,
        false,
        req.user,
        req.query.includeTerms === 'true'
      );
      const message = result ? 'Successfully deleted.' : 'Could not delete collection.';
      res.status(200).json({ message: message });
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  async removePricingFromCollection(req: any, res: any) {
    try {
      await this.pricingCollectionService.removePricingFromCollection(
        req.params.pricingSlug,
        req.params.organizationId,
        req.params.collectionSlug,
        req.user
      );
      res.json({ message: 'Pricing removed from collection successfully.' });
    } catch (err: any) {
      const { status, message } = handleError(err);
      res.status(status).send({ error: message });
    }
  }

  _transformIndexQueryParams(indexQueryParams: Record<string, string>): CollectionIndexQueryParams {
    const transformedData: CollectionIndexQueryParams = {
      name: indexQueryParams.name,
      sortBy: indexQueryParams.sortBy,
      sort: indexQueryParams.sort ?? 'asc',
      organizationIds: indexQueryParams.organizationIds
        ? indexQueryParams.organizationIds.split(',')
        : undefined,
      collectionIds: parseIdListFilter(indexQueryParams.collectionIds, 'collectionIds'),
      limit: parseInt(indexQueryParams.limit) || 10,
      offset: parseInt(indexQueryParams.offset) || 0,
      writableOnly: indexQueryParams.writableOnly === 'true',
    };

    const optionalFields = ['name', 'sortBy', 'sort', 'organizationIds', 'collectionIds'] as const;

    optionalFields.forEach(field => {
      if (!transformedData[field]) {
        delete transformedData[field];
      }
    });

    return transformedData;
  }
}

export default PricingCollectionController;