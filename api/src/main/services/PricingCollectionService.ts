import {detachTerms} from './artifacts/detach';
import {authorize} from './artifacts/access';
import {prepareMembers,attachMembers,importTerms} from './artifacts/collections';
import {artifacts} from './artifacts/model';
import {hasBetaFeatures} from '../middlewares/BetaFeaturesMiddleware';
import container from '../config/container';
import PricingCollectionRepository from '../repositories/mongoose/PricingCollectionRepository';
import PricingRepository from '../repositories/mongoose/PricingRepository';
import { RetrievedCollection } from '../types/database/PricingCollection';
import { CollectionIndexQueryParams } from '../types/services/PricingCollection';
import { decompressZip } from '../utils/zip-manager';
import { PricingService as PricingAnalytics } from 'pricing4ts/server';
import { PricingDataError, readPricingForPublish } from '../utils/pricing-publish-validation';
import { finalizePricingFile } from '../utils/pricing-files';
import fs from 'fs';
import path from 'path';
import { analyticsMetric, calculateAnalyticsForPricings, withAnalytics } from '../utils/pricing-collections-utils';
import { LeanUser } from '../types/models/User';
import { PermissionEngine } from '../policies/PermissionEngine';
import { generateSlug } from '../repositories/mongoose/models/PricingCollectionMongoose';
import { OrgRole } from '../types/models/Organization';
import UserService from './UserService';
import PermissionService from './PermissionService';
import OrganizationService from './OrganizationService';
import { Organization } from '../types/database/Organization';
import { assertOrganizationReadable, scopeOrganizationIds } from '../policies/organizationVisibility';

class PricingCollectionService {
  private readonly pricingCollectionRepository: PricingCollectionRepository;
  private readonly pricingRepository: PricingRepository;
  private readonly permissionEngine: PermissionEngine;
  private readonly permissionService: PermissionService;
  private readonly userService: UserService;
  private readonly organizationService: OrganizationService;

  constructor() {
    this.pricingCollectionRepository = container.resolve('pricingCollectionRepository');
    this.pricingRepository = container.resolve('pricingRepository');
    this.permissionEngine = new PermissionEngine();
    this.permissionService = container.resolve('permissionService');
    this.userService = container.resolve('userService');
    this.organizationService = container.resolve('organizationService');
  }

  async index(queryParams: CollectionIndexQueryParams, reqUser?: LeanUser) {
    const isAdmin = reqUser && reqUser.role === 'ADMIN';

    const pricings = await this.pricingCollectionRepository.findAll(queryParams, {
      orgRole: null,
      pricings: [],
      collections: [],
      isGlobalAdmin: isAdmin ?? false,
      adminOrgIds: [],
    }, true);
    return pricings;
  }

  async indexByOrganizationId(
    organizationId: string,
    reqUser?: LeanUser,
    queryParams?: CollectionIndexQueryParams
  ) {
    await assertOrganizationReadable(organizationId, reqUser);
    // An API key acts within its scopes, as on GET /collections/{organizationId}/{slug}.
    const access = await this.permissionService.callerAccess(reqUser, organizationId);
    const orgRole: OrgRole | null = access.role;

    if (!reqUser || !access.reachable || (!access.isGlobalAdmin && !orgRole)) {
      const collections = await this.pricingCollectionRepository.findByOrganizationId(
        organizationId,
        undefined,
        queryParams ?? { limit: 10, offset: 0 }
      );
      return collections;
    }

    const permissions = await this.permissionService.buildOrgUserPermissionsContext(
      access.isGlobalAdmin ? reqUser : { ...reqUser, role: 'USER' },
      orgRole,
      organizationId
    );

    const collections = await this.pricingCollectionRepository.findByOrganizationId(
      organizationId,
      {
        ...permissions,
      },
      queryParams ?? { limit: 10, offset: 0 }
    );

    return collections;
  }

  /** The organization's collections as any plain member lists them: no private one. */
  async indexByOrganizationIdAsPlainMember(organizationId: string, queryParams?: CollectionIndexQueryParams) {
    return this.pricingCollectionRepository.findByOrganizationId(
      organizationId,
      this.permissionService.plainMemberContext(),
      queryParams ?? { limit: 10, offset: 0 }
    );
  }

  async indexByUser(username: string, reqUser: LeanUser, queryParams?: CollectionIndexQueryParams) {
    if (username !== reqUser.username && (reqUser.role !== 'ADMIN' || (reqUser as any).apiKey)) {
      throw new Error(
        'PERMISSION ERROR: You can only query your own pricings. You can either provide your username or use "me" as username to query your pricings.'
      );
    }

    const user = await this.userService.show(username);

    if (!user) {
      throw new Error('NOT FOUND: User not found');
    }

    const userOrganizations = await this.organizationService.indexByUser(user.id, {
      treeFormat: false,
      pagination: { limit: Number.MAX_SAFE_INTEGER, offset: 0 },
    });
    const userOrganizationsIds = await scopeOrganizationIds(reqUser, userOrganizations.items.map((org: Organization) => org.id));
    const permissions = await this.permissionService.scopeToApiKey(
      reqUser,
      await this.permissionService.buildUserPermissionsContext(user)
    );

    if (queryParams?.writableOnly) {
      permissions.writableOnly = true;
    }

    const enhancedQueryParams = {
      ...queryParams,
      limit: queryParams?.limit ?? 10,
      offset: queryParams?.offset ?? 0,
      ...(permissions.isGlobalAdmin
        ? queryParams?.organizationIds
          ? { organizationIds: queryParams.organizationIds }
          : {}
        : {
            organizationIds: queryParams?.organizationIds
              ? queryParams.organizationIds.filter((id: string) => userOrganizationsIds.includes(id))
              : userOrganizationsIds,
          }),
    };
    const collections = await this.pricingCollectionRepository.findAll(
      enhancedQueryParams,
      permissions
    );
    return collections;
  }

  async show(organizationId: string, collectionSlug: string, reqUser?: LeanUser) {
    await assertOrganizationReadable(organizationId, reqUser);
    const collection = await this.pricingCollectionRepository.findByOrganizationAndSlug(
      organizationId,
      collectionSlug
    );
    if (!collection) {
      throw new Error('NOT FOUND: Pricing collection not found');
    }

    // A private collection the caller may not see answers exactly like a
    // missing one, so its existence is not revealed either.
    if (!(await this.permissionService.canViewCollection(reqUser, { organizationId, slug: collection.slug, private: collection.private }))) {
      throw new Error('NOT FOUND: Pricing collection not found');
    }

    collection.analytics = this._normalizeCollectionAnalytics(collection.analytics);

    return collection;
  }

  /**
   * The collection whose upload folder this is (`_getExtractPath`: the folder
   * is named after the collection's name when uploaded, and after its slug once
   * renamed), or null when none matches.
   */
  async findRefByFolder(organizationId: string, folder: string) {
    return this.pricingCollectionRepository.findRefByFolder(organizationId, folder);
  }

  /** Organization, slug and visibility of a collection, for visibility checks; null when it does not exist. */
  async findRef(collectionId: string) {
    return this.pricingCollectionRepository.findRefById(collectionId);
  }

  async create(newCollection: any, organizationId: string, reqUser: LeanUser) {
    const orgRole = await this.permissionService.resolveOrgRole(reqUser.id, organizationId);
    const batchCtx = await this.permissionService.buildBatchContext(
      reqUser.id,
      organizationId,
      orgRole,
      reqUser.role === 'ADMIN'
    );
    const createResult = this.permissionEngine.evaluate({
      userId: reqUser.id,
      organizationId,
      entityType: 'collection',
      action: 'CREATE',
      userOrgRole: orgRole,
      isGlobalAdmin: reqUser.role === 'ADMIN',
      orgPermissions: batchCtx.orgPermissions.get('collection'),
    });
    if (!createResult.allowed) {
      throw new Error(`PERMISSION ERROR: ${createResult.reason}`);
    }

    const members = await prepareMembers(newCollection.consumptionTermIds, reqUser, organizationId);
    const pricingIds = await this._checkPricingsCanJoin(newCollection.pricings, organizationId, reqUser);
    // Pricings are moved into the new collection: none may come out of a
    // private collection the caller may not see.
    for (const pricingSlug of Array.isArray(newCollection.pricings) ? newCollection.pricings : []) {
      const pricing = await this.pricingRepository.findOne(String(pricingSlug), organizationId, { includePrivate: true });
      const current = pricing?.collection?.id ? await this.findRef(pricing.collection.id) : null;
      if (current && !(await this.permissionService.canViewCollection(reqUser, current))) {
        throw new Error('PERMISSION ERROR: This pricing cannot be added to the collection');
      }
    }

    let collection: any;
    try {
      newCollection._organizationId = organizationId;
      if (!newCollection.slug && newCollection.name) {
        newCollection.slug = generateSlug(newCollection.name);
      }
      newCollection.analytics = {
        evolutionOfPlans: {
          dates: [],
          values: [],
        },
        evolutionOfAddOns: {
          dates: [],
          values: [],
        },
        evolutionOfFeatures: {
          dates: [],
          values: [],
        },
        evolutionOfConfigurationSpaceSize: {
          dates: [],
          values: [],
        },
      };

      collection = await this.pricingCollectionRepository.create(newCollection);

      if (orgRole === 'MEMBER') {
        try {
          await this.permissionService.grantEntityPermission(
            reqUser.id,
            organizationId,
            'collection',
            newCollection.slug,
            { GET: true, PUT: true, DELETE: true, CREATE: true }
          );
        } catch {
          // Permission grant failure should not block collection creation
        }
      }

      if (newCollection.pricings && newCollection.pricings.length > 0) {
        await this.pricingRepository.addPricingsToCollection(
          collection.id,
          organizationId,
          newCollection.pricings,
          pricingIds
        );

        await this.updateCollectionAnalytics(collection.id);
      }

      collection = await this.pricingCollectionRepository.findByOrganizationAndSlug(
        organizationId,
        newCollection.slug
      );

      await attachMembers(members, collection.id);
      return collection;
    } catch (err) {
      await this._handleCollectionCreationError(
        err as Error,
        collection,
        newCollection,
        organizationId
      );
    }
  }

  /**
   * The pricings a new collection is created with: each must exist, and one
   * with private versions only joins by the hand of someone who may already
   * read them, since readers of the collection inherit GET on its pricings.
   * One whose versions the caller cannot see at all answers as missing.
   */
  private async _checkPricingsCanJoin(pricingSlugs: unknown, organizationId: string, reqUser: LeanUser) {
    if (!Array.isArray(pricingSlugs) || pricingSlugs.length === 0) return [];
    const pricingIds: string[] = [];
    const reader = await this.permissionService.privateReader(reqUser, organizationId);
    for (const raw of pricingSlugs) {
      const slug = String(raw);
      const pricing: any = await this.pricingRepository.findOne(slug, organizationId, { includePrivate: true });
      const versions: Array<{ private?: boolean }> = pricing?.versions ?? [];
      if (!versions.length) throw new Error(`NOT FOUND: Pricing ${slug} not found`);
      if (versions.some(version => version.private === true) && !reader('pricing', slug, pricing.collection?.slug)) {
        if (versions.every(version => version.private === true)) throw new Error(`NOT FOUND: Pricing ${slug} not found`);
        throw new Error('PERMISSION ERROR: You cannot add this pricing to a collection');
      }
      await this.permissionService.assertPricingMove(reqUser, organizationId, slug, undefined, pricing);
      pricingIds.push(String(pricing.pricingId));
    }
    return pricingIds;
  }

  async bulkCreate(file: any, newCollectionData: any, organizationId: string, reqUser: LeanUser) {
    const orgRole = await this.permissionService.resolveOrgRole(reqUser.id, organizationId);
    const batchCtx = await this.permissionService.buildBatchContext(
      reqUser.id,
      organizationId,
      orgRole,
      reqUser.role === 'ADMIN'
    );
    const createResult = this.permissionEngine.evaluate({
      userId: reqUser.id,
      organizationId,
      entityType: 'collection',
      action: 'CREATE',
      userOrgRole: orgRole,
      isGlobalAdmin: reqUser.role === 'ADMIN',
      orgPermissions: batchCtx.orgPermissions.get('collection'),
    });
    if (!createResult.allowed) {
      throw new Error(`PERMISSION ERROR: ${createResult.reason}`);
    }

    let collection: RetrievedCollection | undefined;
    let importPath: string | undefined;
    try {
      newCollectionData._organizationId = organizationId;
      newCollectionData.slug = generateSlug(newCollectionData.name);
      const conflict = 'CONFLICT: A collection with this name already exists. Please choose another name.';
      if (await this.pricingCollectionRepository.findRefByFolder(organizationId, newCollectionData.slug)) {
        throw new Error(conflict);
      }

      // A failed or concurrent upload must never write to a previous import's files.
      const collectionPath = this._getExtractPath(organizationId, newCollectionData.slug);
      await fs.promises.mkdir(collectionPath, { recursive: true });
      importPath = await fs.promises.mkdtemp(path.join(collectionPath, 'import-'));
      const documents = new Map<string, string>();
      const extractedFiles = await decompressZip(
        file.path,
        importPath,
        hasBetaFeatures(reqUser) ? documents : undefined
      );
      try {
        collection = await this.pricingCollectionRepository.create(newCollectionData);
      } catch (error) {
        if ((error as { code?: number }).code === 11000) throw new Error(conflict);
        throw error;
      }

      const pricingDatas = [];
      const pricingsWithErrors = [];
      for (const pricing of extractedFiles) {
        try {
          const { pricing: uploadedPricing, issues } = readPricingForPublish(pricing);
          if (issues.length > 0) throw new PricingDataError(issues);
          const pricingAnalytics = new PricingAnalytics(uploadedPricing);

          const normalizedPath = pricing.replace(/\\/g, '/');
          const staticIndex = normalizedPath.indexOf('static/');

          if (staticIndex === -1) {
            throw new Error('INVALID DATA: Invalid pricing path - it must contain "static/".');
          }

          const yamlPath = normalizedPath.slice(staticIndex);

          const pricingData = {
            name:
              uploadedPricing.saasName.split(' ')[0].charAt(0).toUpperCase() +
              uploadedPricing.saasName.split(' ')[0].slice(1).toLowerCase(),
            version: uploadedPricing.version,
            // The stored collection comes without `_id` (toObject transform).
            _collectionId: collection.id,
            _organizationId: organizationId,
            currency: uploadedPricing.currency,
            createdAt: new Date(uploadedPricing.createdAt),
            url: '',
            yaml: yamlPath,
            analytics: await pricingAnalytics.getAnalytics(),
          };
          pricingDatas.push(pricingData);
        } catch (err) {
          pricingsWithErrors.push({
            // `<folder>/<file>` inside the ZIP, also where paths use backslashes (Windows).
            name: pricing.split(/[\\/]/).slice(-2).join('/'),
            // The message, as documented: an Error object would reach the client as `{}`.
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      if(pricingDatas.length) await this.pricingRepository.create(pricingDatas);

      // Each file is final once parsed: stored compressed from here on.
      for (const pricingData of pricingDatas) {
        await finalizePricingFile(pricingData.yaml);
      }

      await this.updateCollectionAnalytics(collection.id);

      if (orgRole === 'MEMBER') {
        try {
          await this.permissionService.grantEntityPermission(
            reqUser.id,
            organizationId,
            'collection',
            newCollectionData.slug,
            { GET: true, PUT: true, DELETE: true, CREATE: true }
          );
        } catch {
          // Permission grant failure should not block collection creation
        }
      }

      await importTerms(documents, organizationId, collection.id, reqUser, pricingsWithErrors);
      return [collection, pricingsWithErrors];
    } catch (err) {
      try {
        if (collection) await this.pricingCollectionRepository.destroyWithPricings(collection.id);
        if (importPath) await fs.promises.rm(importPath, { recursive: true, force: true });
      } catch (cleanupError) {
        console.error('Error cleaning up a failed collection import:', cleanupError);
      }
      if (err instanceof Error && err.message.startsWith('CONFLICT:')) throw err;
      throw await this._handleCollectionCreationError(err as Error, undefined, newCollectionData, organizationId);
    } finally {
      await fs.promises.rm(file.path, { force: true }).catch(error => {
        console.error('Error removing an uploaded collection ZIP:', error);
      });
    }
  }

  async generateCollectionAnalytics(collectionName: string, organizationId: string) {
    try {
      const collectionPricings =
        await this.pricingCollectionRepository.findCollectionPricingsByOrganization(
          collectionName,
          organizationId
        );
      if (!collectionPricings) {
        throw new Error('NOT FOUND: Collection not found');
      }

      const analytics = calculateAnalyticsForPricings(collectionPricings.pricings);

      await this.pricingCollectionRepository.setCollectionAnalytics(
        collectionPricings._id,
        analytics
      );
      return true;
    } catch (err) {
      throw new Error((err as Error).message);
    }
  }

  async update(organizationId: string, collectionSlug: string, data: any, reqUser: LeanUser) {
    const collection = await this.pricingCollectionRepository.findByOrganizationAndSlug(
      organizationId,
      collectionSlug
    );
    if (!collection) {
      throw new Error(
        'NOT FOUND: Either the collection does not exist or you are not a member of its organization'
      );
    }

    const orgRole = await this.permissionService.resolveOrgRole(reqUser.id, organizationId);
    const batchCtx = await this.permissionService.buildBatchContext(
      reqUser.id,
      organizationId,
      orgRole,
      reqUser.role === 'ADMIN'
    );

    const entityPerms = batchCtx.entityPermissions.get(`collection:${collection.slug}`);

    const updateResult = this.permissionEngine.evaluate({
      userId: reqUser.id,
      organizationId,
      entityType: 'collection',
      entitySlug: collection.slug,
      action: 'PUT',
      isPrivate: collection.private,
      userOrgRole: orgRole,
      isGlobalAdmin: reqUser.role === 'ADMIN',
      entityPermissions: entityPerms,
    });
    if (!updateResult.allowed) {
      throw new Error(`PERMISSION ERROR: ${updateResult.reason}`);
    }

    await this.pricingCollectionRepository.update(collection.id, data);

    const updatedCollection = await this.pricingCollectionRepository.findById(collection.id);

    if (!updatedCollection) {
      throw new Error('NOT FOUND: Collection not found after update');
    }

    if (updatedCollection.slug !== collection.slug) {
      try {
        const sourcePath = this._getExtractPath(organizationId, collection.slug);

        if (fs.existsSync(sourcePath)) {
          const destPath = this._getExtractPath(organizationId, updatedCollection.slug);

          fs.mkdirSync(destPath, { recursive: true });
          fs.renameSync(sourcePath, destPath);
        }
      } catch (err) {
        // Attempt to rollback collection slug change if folder rename fails
        await this.pricingCollectionRepository.update(collection.id, { slug: collection.slug });
        throw new Error(
          'Error renaming collection folder. Collection slug change has been rolled back. Please try again.'
        );
      }
    }

    return updatedCollection;
  }

  async updateCollectionAnalytics(collectionId: string) {
    const collection = await this.pricingCollectionRepository.findById(collectionId);

    if (!collection) {
      throw new Error('NOT FOUND: Pricing collection not found');
    }

    // findById doesn't $lookup pricings, so we need to fetch them separately
    const collectionWithPricings =
      await this.pricingCollectionRepository.findCollectionPricingsByOrganization(
        collection.slug,
        collection.organization.id
      );

    const analyticsData = collectionWithPricings ?? collection;
    const newAnalyticsEntry = this._computeCollectionAnalytics(analyticsData);

    await this.pricingCollectionRepository.updateAnalytics(collection.id, newAnalyticsEntry);
  }

  async destroy(
    organizationId: string,
    collectionSlug: string,
    deleteCascade: boolean,
    ignoreResult: boolean = false,
    reqUser?: LeanUser,
    includeTerms = false
  ) {
    if (!reqUser && !ignoreResult) {
      throw new Error(
        'INTERNAL ERROR: You have not provided "reqUser". Either set "ignoreResult" to true or provide the user performing the action as "reqUser".'
      );
    }

    const collection = await this.pricingCollectionRepository.findByOrganizationAndSlug(
      organizationId,
      collectionSlug
    );
    if (!collection) {
      throw new Error(
        'NOT FOUND: Either the collection does not exist or you are not a member of its organization'
      );
    }

    if (reqUser && !ignoreResult) {
      const orgRole = await this.permissionService.resolveOrgRole(reqUser.id, organizationId);
      const batchCtx = await this.permissionService.buildBatchContext(
        reqUser.id,
        organizationId,
        orgRole,
        reqUser.role === 'ADMIN'
      );

      const entityPerms = batchCtx.entityPermissions.get(`collection:${collection.slug}`);

      const deleteResult = this.permissionEngine.evaluate({
        userId: reqUser.id,
        organizationId,
        entityType: 'collection',
        entitySlug: collection.slug,
        action: 'DELETE',
        isPrivate: collection.private,
        userOrgRole: orgRole,
        isGlobalAdmin: reqUser.role === 'ADMIN',
        entityPermissions: entityPerms,
      });
      if (!deleteResult.allowed) {
        throw new Error(`PERMISSION ERROR: ${deleteResult.reason}`);
      }
    }

    let result;

    const membership = { collectionId: String(collection.id), organizationId };
    const deletedIds: string[] = [];
    if (deleteCascade && includeTerms) {
      if (!reqUser || !hasBetaFeatures(reqUser))
        throw new Error('PERMISSION ERROR: Enable beta features first');
      for await (const term of artifacts().find(membership)) {
        deletedIds.push(term._id);
        if (!(await authorize(term, reqUser))?.remove)
          throw new Error('PERMISSION ERROR: Cannot delete every artifact in this collection');
      }
    }
    if (deleteCascade) {
      result = await this.pricingCollectionRepository.destroyWithPricings(collection.id);

      const collectionPath = this._getExtractPath(organizationId, collection.slug);
      if (fs.existsSync(collectionPath)) {
        fs.rmSync(collectionPath, { recursive: true });
      }
    } else {
      await this.pricingRepository.removePricingsFromCollection(collection.id);
      result = await this.pricingCollectionRepository.destroy(collection.id);
    }

    if (result) {
      if (deletedIds.length) {
        await artifacts().deleteMany({ ...membership, _id: { $in: deletedIds } });
        await detachTerms(organizationId, deletedIds);
      }
      await artifacts().updateMany(membership, { $set: { collectionId: null }, $inc: { revision: 1 } });
    }
    if (!result && !ignoreResult) {
      throw new Error('NOT FOUND: Collection not found');
    }

    return true;
  }

  async removePricingFromCollection(
    pricingSlug: string,
    organizationId: string,
    collectionSlug: string,
    reqUser?: LeanUser
  ) {
    try {
      const collection = await this.show(organizationId, collectionSlug, reqUser);

      const pricing = await this.pricingRepository.findOne(pricingSlug, organizationId, {
        collection: collectionSlug,
        includePrivate: true,
      });

      if (!pricing) {
        throw new Error(
          'NOT FOUND: Either the pricing does not exist or you are not a member of its organization'
        );
      }

      if (String(pricing.versions[0]._collectionId) !== String(collection.id)) throw new Error('NOT FOUND: Pricing is not in this collection');
      if (reqUser) await this.permissionService.assertPricingMove(reqUser, organizationId, pricingSlug, undefined, pricing);

      await this.pricingRepository.removePricingFromCollection(pricingSlug, organizationId, pricing.versions[0]._collectionId, pricing.pricingId);
      if (pricing.versions[0]._collectionId) {
        await this.updateCollectionAnalytics(pricing.versions[0]._collectionId);
      } else {
        throw new Error('NOT FOUND: Pricing is not in a collection');
      }

      return true;
    } catch (err) {
      throw new Error((err as Error).message);
    }
  }

  _computeCollectionAnalytics(collection: RetrievedCollection) {
    const collectionPricings = withAnalytics(collection.pricings ?? []);
    const numberOfPricings = collectionPricings.length;
    if (collectionPricings.length === 0) {
      return {
        evolutionOfPlans: { date: new Date().toISOString(), value: 0 },
        evolutionOfAddOns: { date: new Date().toISOString(), value: 0 },
        evolutionOfConfigurationSpaceSize: { date: new Date().toISOString(), value: 0 },
        evolutionOfFeatures: { date: new Date().toISOString(), value: 0 },
      };
    }

    // Compute the new average analytics
    const aggregated = collectionPricings.reduce(
      (acc: any, pricing: any) => {
        acc.numberOfPlans += analyticsMetric(pricing, 'numberOfPlans') / numberOfPricings;
        acc.numberOfAddOns += analyticsMetric(pricing, 'numberOfAddOns') / numberOfPricings;
        acc.configurationSpaceSize += analyticsMetric(pricing, 'configurationSpaceSize') / numberOfPricings;
        acc.numberOfFeatures += analyticsMetric(pricing, 'numberOfFeatures') / numberOfPricings;
        return acc;
      },
      {
        numberOfPlans: 0,
        numberOfAddOns: 0,
        configurationSpaceSize: 0,
        numberOfFeatures: 0,
      }
    );

    const currentDate = new Date().toISOString(); // Sets the current date to dates

    const evolution: any = {
      evolutionOfPlans: { date: currentDate, value: aggregated.numberOfPlans },
      evolutionOfAddOns: { date: currentDate, value: aggregated.numberOfAddOns },
      evolutionOfConfigurationSpaceSize: {
        date: currentDate,
        value: aggregated.configurationSpaceSize,
      },
      evolutionOfFeatures: { date: currentDate, value: aggregated.numberOfFeatures },
    };

    return evolution;
  }

  _getExtractPath(organizationId: string, collectionSlug: string) {
    return path.join(
      process.env.SERVER_STATICS_FOLDER || 'public/',
      process.env.COLLECTIONS_FOLDER || 'static/collections',
      organizationId,
      collectionSlug
    );
  }

  async _handleCollectionCreationError(
    err: Error,
    collection: any,
    newCollectionData: any,
    organizationId: string
  ): Promise<Error> {
    // If a collection was created before the error, remove it (cleanup of partial state)
    try {
      if (collection?._id) {
        await this.destroy(
          organizationId,
          newCollectionData.slug || generateSlug(newCollectionData.name),
          true,
          true
        );
      }
    } catch (cleanupErr) {
      // If cleanup fails, log it but continue to throw the original error

      console.error('Error during cleanup after bulkCreate failure:', cleanupErr);
    }

    const errMsg = (err as any)?.message || String(err);

    // Detect duplicate key / already exists errors and surface a clear message
    if (
      errMsg.includes('E11000') ||
      errMsg.toLowerCase().includes('duplicate') ||
      errMsg.toLowerCase().includes('already exists')
    ) {
      throw new Error('A collection with this name already exists. Please choose another name.');
    }

    throw new Error(errMsg);
  }

  _normalizeCollectionAnalytics(analytics: any) {
    const ensureSeries = (series: any) => ({
      dates: Array.isArray(series?.dates) ? series.dates : [],
      values: Array.isArray(series?.values) ? series.values : [],
    });

    return {
      evolutionOfPlans: ensureSeries(analytics?.evolutionOfPlans),
      evolutionOfAddOns: ensureSeries(analytics?.evolutionOfAddOns),
      evolutionOfFeatures: ensureSeries(analytics?.evolutionOfFeatures),
      evolutionOfConfigurationSpaceSize: ensureSeries(analytics?.evolutionOfConfigurationSpaceSize),
    };
  }
}

export default PricingCollectionService;
