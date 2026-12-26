import PricingIdentity from './models/PricingIdentityMongoose';
import RepositoryBase from '../RepositoryBase';
import PricingMongoose from './models/PricingMongoose';
import { PricingAnalytics } from '../../types/database/Pricing';
import { PricingIndexQueryParams } from '../../types/services/PricingService';
import mongoose, { PipelineStage } from 'mongoose';
import { LeanPricing } from '../../types/models/Pricing';
import { getPricingBySlugOrganizationAndVersionAggregator } from './aggregators/get-pricing-by-slug-organization-and-version';
import { OrgUserPermissionsContext, PrivateCollectionAccess } from '../../types/policies';
import { getPricingsAggregator } from './aggregators/pricings/get-pricings';
import { generateSlug } from '../../utils/slug-manager';
import { processFileUris } from '../../services/FileService';
import { escapeRegex } from '../../utils/regex';
import { PricingPrecondition } from '../../utils/pricing-etag';
import { ARRIVAL_ORDER, VERSION_ORDER } from '../../utils/version-order';

/**
 * Mongoose refuses NaN for a Number, which fails the whole write: a value that
 * could not be computed (e.g. a price with no numeric plans) is left out instead.
 */
export function storableAnalytics(analytics: object | null | undefined) {
  return Object.fromEntries(
    Object.entries(analytics ?? {}).filter(([, value]) => typeof value !== 'number' || Number.isFinite(value))
  );
}

/** A pricing's identity as the pull requests need it. */
export interface PricingIdentityRef {
  pricingId: string;
  name: string;
  slug: string;
  organizationId: string;
  collectionId: string | null;
}

/** A version as the pull requests need it: its id, label, visibility and stored file. */
export interface StoredVersion {
  id: string;
  version: string;
  private: boolean;
  yaml: string;
}

const toStoredVersion = (version: { _id: unknown; version?: unknown; private?: unknown; yaml?: unknown }): StoredVersion => ({
  id: String(version._id),
  version: String(version.version),
  private: version.private === true,
  yaml: String(version.yaml),
});

class PricingRepository extends RepositoryBase {
  async findAll(
    queryParams: PricingIndexQueryParams,
    permissions: OrgUserPermissionsContext,
    collectionVisibility: PrivateCollectionAccess = [],
    publicOrganizationsOnly = false
  ) {
    const { filteringPipeline, sortPipeline } = this._processPricingQueryParams(queryParams);

    try {
      // Build base pipeline and optionally add pagination stages that operate inside aggregation
      const basePipeline: PipelineStage[] = getPricingsAggregator(
        undefined,
        permissions,
        filteringPipeline,
        sortPipeline,
        collectionVisibility,
        publicOrganizationsOnly
      );

      const paginationPipeline = this._processPricingPagination(queryParams);

      const pricings: any = await PricingMongoose.aggregate([
        ...basePipeline,
        ...paginationPipeline,
      ]);
      const result = pricings[0] || {
        pricings: [],
        minPrice: [],
        maxPrice: [],
        configurationSpaceSize: [],
        total: 0,
      };
      result.pricings?.forEach((p: any) => {
        if (p.organization) processFileUris(p.organization, ['avatar']);
      });
      return result;
    } catch (err) {
      return { pricings: [] };
    }
  }

  async findByOrganizationId(
    organizationId: string,
    permissions: OrgUserPermissionsContext,
    queryParams: PricingIndexQueryParams,
    collectionVisibility: PrivateCollectionAccess = []
  ) {
    const { filteringPipeline, sortPipeline } = this._processPricingQueryParams(queryParams);

    const aggregator = getPricingsAggregator(
      organizationId,
      permissions,
      filteringPipeline,
      sortPipeline,
      collectionVisibility
    );

    const paginationPipeline = this._processPricingPagination(queryParams);

    const pricings = await PricingMongoose.aggregate([...aggregator, ...paginationPipeline]);
    const result = pricings[0] || {
      pricings: [],
      minPrice: [],
      maxPrice: [],
      configurationSpaceSize: [],
      total: 0,
    };
    result.pricings?.forEach((p: any) => {
      if (p.organization) processFileUris(p.organization, ['avatar']);
    });
    return result;
  }

  async findOne(
    slug: string,
    organizationId: string,
    queryParams: {
      collectionId?: string;
      unassignedPricingId?: string;
      collection?: string;
      version?: string;
      includePrivate?: boolean;
      organizationId?: string;
    } = { includePrivate: false }
  ) {
    // Filtro de visibilidad
    const visibilityMatch = queryParams.includePrivate
      ? {} // include all (public + private)
      : { private: false }; // only include public

    try {
      const organizationMatch = { _organizationId: new mongoose.Types.ObjectId(organizationId) };

      const pipeline = [
        {
          $match: {
            ...visibilityMatch,
            ...organizationMatch,
            ...(queryParams?.unassignedPricingId && {
              pricingId: new mongoose.Types.ObjectId(queryParams.unassignedPricingId),
            }),
            ...(queryParams?.collectionId && {
              _collectionId: queryParams.collectionId,
            }),
          },
        },
        ...getPricingBySlugOrganizationAndVersionAggregator(
          slug,

          organizationId,

          queryParams.version
        ),
        ...(queryParams?.collection
          ? [
              {
                $match: {
                  'collection.slug': queryParams.collection,
                },
              },
            ]
          : []),
      ];

      const pricing = await PricingMongoose.aggregate(pipeline);

      if (!pricing || pricing.length === 0) {
        return null;
      }

      const result = pricing[0];
      if (result.versions) {
        result.versions.forEach((v: any) => {
          if (v.organization) processFileUris(v.organization, ['avatar']);
        });
      }
      return result;
    } catch (err) {
      return null;
    }
  }

  async findByCollection(collectionId: string) {
    try {
      const pricings = await PricingMongoose.find({ _collectionId: collectionId });

      return pricings;
    } catch (err) {
      return [];
    }
  }

  async findById(id: string): Promise<LeanPricing | null> {
    const pricing = await PricingMongoose.findOne({ _id: new mongoose.Types.ObjectId(id) });
    if (!pricing) {
      return null;
    }

    return pricing.toObject<LeanPricing>();
  }

  /** Where a pricing lives now (its slug and organization follow renames and moves), unless it was deleted. */
  async findLocation(pricingId: string): Promise<{ slug: string; organizationId: string } | null> {
    if (!mongoose.isValidObjectId(pricingId)) return null;
    const identity = await PricingIdentity.findOne({ _id: pricingId, deleted: { $ne: true } }).lean();
    return identity ? { slug: identity.slug, organizationId: String(identity._organizationId) } : null;
  }

  /** A live pricing by its identity: where it is now, its name and its collection. */
  async findIdentity(pricingId: string): Promise<PricingIdentityRef | null> {
    if (!mongoose.isValidObjectId(pricingId)) return null;
    const identity = await PricingIdentity.findOne({ _id: pricingId, deleted: { $ne: true } }).lean();
    if (!identity) return null;
    return {
      pricingId: String(identity._id),
      name: identity.name,
      slug: identity.slug,
      organizationId: String(identity._organizationId),
      collectionId: identity._collectionId ? String(identity._collectionId) : null,
    };
  }

  /** The newest version of a pricing (`VERSION_ORDER`), or its newest public one. */
  async findLatestVersion(pricingId: string, options: { publicOnly?: boolean } = {}): Promise<StoredVersion | null> {
    if (!mongoose.isValidObjectId(pricingId)) return null;
    const version = await PricingMongoose.findOne({
      pricingId: new mongoose.Types.ObjectId(pricingId),
      // As hasPublicVersion: a version without the flag is public.
      ...(options.publicOnly ? { private: { $ne: true } } : {}),
    })
      .sort(VERSION_ORDER)
      .select('version private yaml')
      .lean();
    return version ? toStoredVersion(version) : null;
  }

  /** A version by id, only if it belongs to that pricing. */
  async findVersionOf(pricingId: string, versionId: string): Promise<StoredVersion | null> {
    if (!mongoose.isValidObjectId(pricingId) || !mongoose.isValidObjectId(versionId)) return null;
    const version = await PricingMongoose.findOne({
      _id: new mongoose.Types.ObjectId(versionId),
      pricingId: new mongoose.Types.ObjectId(pricingId),
    })
      .select('version private yaml')
      .lean();
    return version ? toStoredVersion(version) : null;
  }

  /**
   * Every version of a pricing, newest received first (`ARRIVAL_ORDER`, not the
   * release dates of `VERSION_ORDER`), with the pricing each one was forked from,
   * if any, and when SPHERE received it. Proposals from a fork are computed on
   * them: what the fork added after its copy, or after the version its parent
   * last took in, is what came after it, whatever release date it names.
   */
  async findForkVersions(
    pricingId: string
  ): Promise<Array<StoredVersion & { forkedFromPricingId: string | null; addedAt: string | null }>> {
    if (!mongoose.isValidObjectId(pricingId)) return [];
    const versions = await PricingMongoose.find({ pricingId: new mongoose.Types.ObjectId(pricingId) })
      .sort(ARRIVAL_ORDER)
      .select('version private yaml forkedFrom.pricingId addedAt')
      .lean();
    return versions.map(version => ({
      ...toStoredVersion(version),
      forkedFromPricingId: version.forkedFrom?.pricingId ? String(version.forkedFrom.pricingId) : null,
      addedAt: version.addedAt ? new Date(version.addedAt).toISOString() : null,
    }));
  }

  /** Whether a pricing already has a version with this label, private or not. */
  async hasVersionLabel(pricingId: string, label: string): Promise<boolean> {
    if (!mongoose.isValidObjectId(pricingId)) return false;
    return Boolean(await PricingMongoose.exists({ pricingId: new mongoose.Types.ObjectId(pricingId), version: label }));
  }

  /** The version of a pricing that the merge of a pull request published, if any. */
  async findMergedVersion(pricingId: string, pullRequestId: string): Promise<StoredVersion | null> {
    if (!mongoose.isValidObjectId(pricingId) || !mongoose.isValidObjectId(pullRequestId)) return null;
    const version = await PricingMongoose.findOne({
      pricingId: new mongoose.Types.ObjectId(pricingId),
      'mergedFrom.prId': new mongoose.Types.ObjectId(pullRequestId),
    })
      .select('version private yaml')
      .lean();
    return version ? toStoredVersion(version) : null;
  }

  async privatePricingIds(ids: string[]) {
    if (!ids.length) return new Set<string>();
    const matches = await PricingMongoose.distinct('pricingId', {
      pricingId: { $in: ids.map(key => new mongoose.Types.ObjectId(key)) },
      private: true,
    });
    return new Set(matches.map(String));
  }

  /** Whether a pricing has at least one private version. */
  async hasPrivateVersion(pricingId: string): Promise<boolean> {
    if (!mongoose.isValidObjectId(pricingId)) return false;
    return Boolean(await PricingMongoose.exists({ pricingId: new mongoose.Types.ObjectId(pricingId), private: true }));
  }

  async findExistingSlug(slug: string, organizationId: string): Promise<boolean> {
    const existing = await PricingMongoose.findOne({
      slug,
      _organizationId: new mongoose.Types.ObjectId(organizationId),
    }).lean();
    return existing !== null;
  }

  async findBySlugAndOrganization(
    slug: string,
    organizationId: string
  ): Promise<LeanPricing | null> {
    const pricing = await PricingMongoose.findOne({
      slug,
      _organizationId: new mongoose.Types.ObjectId(organizationId),
    });
    if (!pricing) {
      return null;
    }
    return pricing.toObject<LeanPricing>();
  }

  /** Whether a pricing of an organization has at least one public version. */
  async hasPublicVersion(slug: string, organizationId: string): Promise<boolean> {
    if (!mongoose.isValidObjectId(organizationId)) return false;
    return Boolean(await PricingMongoose.exists({
      slug,
      _organizationId: new mongoose.Types.ObjectId(organizationId),
      private: { $ne: true },
    }));
  }

  async create(data: any[]) {
    // The instant the versions enter SPHERE, never taken from the caller. Versions
    // added together share it and keep their insertion order through `_id`.
    const addedAt = new Date();
    data.forEach(item => {
      item.addedAt = addedAt;

      if (item._collectionId) {
        item._collectionId = String(item._collectionId);
      }

      if (item._organizationId) {
        item._organizationId = new mongoose.Types.ObjectId(item._organizationId);
      }

      if (!item.slug && item.name) {
        item.slug = generateSlug(item.name);
      }

      if (item.analytics) {
        item.analytics = storableAnalytics(item.analytics);
      }
    });

    for (const item of data) {
      if (!item.pricingId) {
        const locator = { slug: item.slug, _organizationId: item._organizationId, _collectionId: item._collectionId ?? null, deleted: false };
        const identity = await PricingIdentity.findOneAndUpdate(locator,
          { $setOnInsert: { ...locator, name: item.name } }, { upsert: true, new: true });
        item.pricingId = identity!._id;
      }
      // Whether a pricing is listed is the pricing's: a version added to an
      // existing pricing takes its value, whatever the caller sent (an upload,
      // the editor, a ZIP, a fork or ORBIT), so no older client lists an
      // unlisted pricing again by publishing to it.
      const sibling = await PricingMongoose.findOne({ pricingId: item.pricingId }).select('unlisted').lean();
      item.unlisted = sibling ? sibling.unlisted === true : item.unlisted === true;
    }

    const created = (await PricingMongoose.insertMany(data)).map(pricing => pricing.toObject());
    // insertMany runs no document middleware, so the revision is moved on here.
    await this.bumpRevisions(data.map(item => item.pricingId));
    return created;
  }

  /**
   * Lists or unlists a pricing: every version takes the value, so the listings
   * (which read the version they show) agree. The `updateMany` hook moves the
   * pricing's revision on, so its ETag changes.
   */
  async setUnlisted(pricingId: unknown, unlisted: boolean) {
    if (!mongoose.isValidObjectId(pricingId)) throw new Error('CONFLICT: This pricing cannot be listed or unlisted');
    await PricingMongoose.updateMany({ pricingId }, { $set: { unlisted } });
  }

  /** Moves on the revision of these pricings (their PricingIdentity ids), so their ETags change. */
  async bumpRevisions(pricingIds: unknown[]) {
    const ids = [...new Set(pricingIds.filter(Boolean).map(String))];
    if (ids.length === 0) return;
    await PricingIdentity.updateMany({ _id: { $in: ids } }, { $inc: { revision: 1 } });
  }

  /** The revision of a pricing, or null when it does not exist (any more). */
  async findRevision(pricingId: string): Promise<number | null> {
    if (!mongoose.isValidObjectId(pricingId)) return null;
    const identity = await PricingIdentity.findOne({ _id: pricingId, deleted: false })
      .select('revision')
      .lean();
    return identity ? (identity.revision ?? 0) : null;
  }

  /** The revisions of the pricings of an organization that have this slug, by pricing id. */
  async findRevisionsBySlug(slug: string, organizationId: string): Promise<Map<string, number>> {
    if (!mongoose.isValidObjectId(organizationId)) return new Map();
    const identities = await PricingIdentity.find({ slug, _organizationId: organizationId, deleted: false })
      .select('revision')
      .lean();
    return new Map(identities.map(identity => [String(identity._id), identity.revision ?? 0]));
  }

  /**
   * Checks an If-Match and claims the pricing for a write in one atomic update:
   * the revision moves on only if it is still one the client named, so of two
   * writers holding the same ETag exactly one gets through. Returns whether it
   * matched. The write that follows moves the revision on again when it lands
   * (refreshIdentities), so a tag read while it was in flight no longer matches.
   */
  async claimRevision(pricingId: string, precondition: PricingPrecondition): Promise<boolean> {
    if (!mongoose.isValidObjectId(pricingId)) return false;
    if (precondition.kind === 'any') {
      return (await PricingIdentity.exists({ _id: pricingId, deleted: false })) !== null;
    }
    const revisions = precondition.tags
      .filter(tag => tag.pricingId === pricingId)
      .map(tag => tag.revision);
    if (revisions.length === 0) return false;
    const result = await PricingIdentity.updateOne(
      {
        _id: pricingId,
        deleted: false,
        $or: [
          { revision: { $in: revisions } },
          // Identities created before revisions existed count as revision 0.
          ...(revisions.includes(0) ? [{ revision: { $exists: false } }] : []),
        ],
      },
      { $inc: { revision: 1 } }
    );
    return result.modifiedCount === 1;
  }

  async updateAnalytics(pricingId: string, analytics: PricingAnalytics) {
    const pricing = await PricingMongoose.findOne({ _id: pricingId });
    if (!pricing) {
      return null;
    }

    pricing.set({ analytics: storableAnalytics(analytics) });
    await pricing.save();

    return pricing.toObject();
  }

  async updatePricingsCollectionName(pricingsToUpdate: any) {
    const bulkOps = pricingsToUpdate.map((pricing: any) => ({
      updateOne: {
        filter: { _id: pricing._id },
        update: { $set: { yaml: pricing.yaml } },
      },
    }));

    const result = await PricingMongoose.bulkWrite(bulkOps);
    await this.bumpRevisions(pricingsToUpdate.map((pricing: any) => pricing.pricingId));

    return result.modifiedCount === pricingsToUpdate.length;
  }

  private async familyId(slug: string, organizationId: string, collectionId?: string | null) {
    const families = await PricingIdentity.find({ slug, _organizationId: organizationId, deleted: false,
      ...(collectionId !== undefined ? { _collectionId: collectionId } : {}) }).select('_id').lean();
    if (families.length !== 1) throw new Error(families.length ? 'CONFLICT: Ambiguous pricing family' : 'NOT FOUND: Pricing identity');
    return families[0]._id;
  }

  /** The id shared by every version of a pricing, or null when there is not exactly one such pricing. */
  async familyIdOf(slug: string, organizationId: string): Promise<string | null> {
    try {
      return String(await this.familyId(slug, organizationId));
    } catch {
      return null;
    }
  }

  private async moveFamilies(ids: mongoose.Types.ObjectId[], collectionId: string | null, requireUnassigned = false) {
    const families = await PricingIdentity.find({ _id: { $in: ids } }).lean();
    const destinations = new Set<string>();
    for (const family of families) {
      const destination = `${family._organizationId}:${family.slug}`;
      if (destinations.has(destination) || await PricingIdentity.exists({ _id: { $ne: family._id },
        _organizationId: family._organizationId, slug: family.slug, _collectionId: collectionId, deleted: false })) {
        throw new Error('CONFLICT: Moving these pricings would merge separate permanent identities');
      }
      destinations.add(destination);
    }
    const result = await PricingMongoose.updateMany(
      { pricingId: { $in: ids }, ...(requireUnassigned && { _collectionId: null }) },
      collectionId ? { $set: { _collectionId: collectionId } } : { $unset: { _collectionId: 1 } }
    );
    if (requireUnassigned && result.matchedCount === 0) {
      throw new Error('CONFLICT: This pricing is no longer available to add.');
    }
    return result;
  }

  async addPricingToCollection(pricingSlug: string, organizationId: string, collectionId: string, pricingId?: string, requireUnassigned = false) {
    const id = pricingId ? new mongoose.Types.ObjectId(pricingId) : await this.familyId(pricingSlug, organizationId);
    return this.moveFamilies([id], collectionId, requireUnassigned);
  }

  async addPricingsToCollection(collectionId: string, organizationId: string, pricings: string[], pricingIds?: string[]) {
    const ids = pricingIds ? pricingIds.map(id => new mongoose.Types.ObjectId(id)) : await Promise.all(pricings.map(slug => this.familyId(slug, organizationId)));
    await this.moveFamilies(ids, collectionId);
    return true;
  }

  async update(id: string, data: any) {
    const pricing = await PricingMongoose.findOne({ _id: id });
    if (!pricing) {
      return null;
    }

    pricing.set(data);
    await pricing.save();

    return pricing.toObject();
  }

  async removePricingFromCollection(pricingSlug: string, organizationId: string, collectionId?: string, pricingId?: string) {
    return this.moveFamilies([pricingId ? new mongoose.Types.ObjectId(pricingId) : await this.familyId(pricingSlug, organizationId, collectionId)], null);
  }

  async removePricingsFromCollection(collectionId: string) {
    const families = await PricingIdentity.find({ _collectionId: collectionId, deleted: false }).select('_id').lean();
    return this.moveFamilies(families.map(family => family._id), null);
  }

  async destroyBySlugOrganizationAndCollectionId(slug: string, organizationId: string, collectionId?: string) {
    const pricingId = await this.familyId(slug, organizationId, collectionId ?? null);
    const result = await PricingMongoose.deleteMany({ pricingId });
    return result.deletedCount >= 1;
  }

  async destroyVersionBySlugAndOrganization(
    slug: string,
    version: string,
    organizationId: string,
    ...args: any
  ) {
    const result = await PricingMongoose.deleteOne({
      pricingId: await this.familyId(slug, organizationId),
      version: version,
    });

    return result.deletedCount === 1;
  }

  async destroy(id: string, ...args: any) {
    const result = await PricingMongoose.deleteOne({ _id: id });
    return result?.deletedCount === 1;
  }

  async destroyByOrganizationId(organizationId: string): Promise<void> {
    await PricingMongoose.deleteMany({
      _organizationId: new mongoose.Types.ObjectId(organizationId),
    });
  }

  /**
   * One line per pricing of an organization (its versions share a slug), as of
   * its latest version: what ORBIT needs to name it and tell who may see it.
   */
  async findSummariesByOrganization(organizationId: string): Promise<
    Array<{ slug: string; name: string; private: boolean; unlisted: boolean; collectionId: string | null; versions: number; publicVersions: number }>
  > {
    const rows = await PricingMongoose.aggregate([
      { $match: { _organizationId: new mongoose.Types.ObjectId(organizationId), slug: { $type: 'string' } } },
      { $sort: VERSION_ORDER },
      {
        $group: {
          _id: '$slug',
          name: { $first: '$name' },
          private: { $first: '$private' },
          unlisted: { $max: { $eq: ['$unlisted', true] } },
          collectionId: { $first: '$_collectionId' },
          versions: { $sum: 1 },
          publicVersions: { $sum: { $cond: [{ $eq: ['$private', true] }, 0, 1] } },
        },
      },
      { $sort: { name: 1 } },
    ]);
    return rows.map((row: any) => ({
      slug: row._id,
      name: row.name,
      private: row.private === true,
      unlisted: row.unlisted === true,
      collectionId: row.collectionId ? String(row.collectionId) : null,
      versions: row.versions,
      publicVersions: row.publicVersions ?? 0,
    }));
  }

  _processPricingQueryParams(queryParams: PricingIndexQueryParams): {
    filteringPipeline: PipelineStage[];
    sortPipeline: PipelineStage[];
  } {
    const filteringPipeline: PipelineStage[] = [];
    const sortPipeline: PipelineStage[] = [];

    if (Object.keys(queryParams).length > 0) {
      const {
        name,
        subscriptions,
        minPrice,
        maxPrice,
        selectedOrganizations,
        collection,
        excludePricingsInCollection,
        pricingIds,
        sortBy,
        sort,
      } = queryParams;

      if (pricingIds) {
        filteringPipeline.push({
          $match: {
            pricingId: { $in: pricingIds.map(id => new mongoose.Types.ObjectId(id)) },
          },
        });
      }

      if (collection) {
        filteringPipeline.push({
          $match: {
            'collection.slug': collection,
          },
        });
      }

      if (excludePricingsInCollection) {
        filteringPipeline.push({
          $match: {
            _collectionId: null,
          },
        });
      }

      if (name) {
        filteringPipeline.push({
          $match: {
            name: {
              $regex: escapeRegex(name),
              $options: 'i', // case-insensitive
            },
          },
        });
      }

      if (subscriptions) {
        const subscriptionsFilter = subscriptions as { min: number; max: number };

        filteringPipeline.push({
          $match: {
            'analytics.configurationSpaceSize': {
              $gte: !Number.isNaN(subscriptionsFilter.min) ? subscriptionsFilter.min : 0,
              $lte: !Number.isNaN(subscriptionsFilter.max)
                ? subscriptionsFilter.max
                : Number.MAX_SAFE_INTEGER,
            },
          },
        });
      }

      if (minPrice) {
        const minPriceFilter = minPrice as { min: number; max: number };

        filteringPipeline.push({
          $match: {
            'analytics.minSubscriptionPrice': {
              $gte: !Number.isNaN(minPriceFilter.min) ? minPriceFilter.min : 0,
              $lte: !Number.isNaN(minPriceFilter.max)
                ? minPriceFilter.max
                : Number.MAX_SAFE_INTEGER,
            },
          },
        });
      }

      if (maxPrice) {
        const maxPriceFilter = maxPrice as { min: number; max: number };

        filteringPipeline.push({
          $match: {
            'analytics.maxSubscriptionPrice': {
              $gte: !Number.isNaN(maxPriceFilter.min) ? maxPriceFilter.min : 0,
              $lte: !Number.isNaN(maxPriceFilter.max)
                ? maxPriceFilter.max
                : Number.MAX_SAFE_INTEGER,
            },
          },
        });
      }

      if (selectedOrganizations) {
        const selectedOrganizationsFilter = selectedOrganizations as string[];

        filteringPipeline.push({
          $match: {
            _organizationId: {
              $in: selectedOrganizationsFilter.map(id => new mongoose.Types.ObjectId(id)),
            },
          },
        });
      }

      if (sortBy && sort) {
        let sortParameter = '';
        const sortOrder = sort === 'asc' ? 1 : -1;

        switch (sortBy) {
          case 'name':
            sortParameter = 'name';
            break;
          case 'configurationSpaceSize':
            sortParameter = 'analytics.configurationSpaceSize';
            break;
          case 'featuresCount':
            sortParameter = 'analytics.numberOfFeatures';
            break;
          case 'usageLimitsCount':
            sortParameter = 'analytics.numberOfUsageLimits';
            break;
          case 'plansCount':
            sortParameter = 'analytics.numberOfPlans';
            break;
          case 'addonsCount':
            sortParameter = 'analytics.numberOfAddons';
            break;
          case 'minPrice':
            sortParameter = 'analytics.minSubscriptionPrice';
            break;
          case 'maxPrice':
            sortParameter = 'analytics.maxSubscriptionPrice';
            break;
        }
        sortPipeline.push({
          $addFields: {
            pricings: {
              $sortArray: {
                input: '$pricings',
                sortBy: {
                  [sortParameter]: sortOrder,
                },
              },
            },
          },
        });
      }
    }

    return { filteringPipeline, sortPipeline };
  }

  _processPricingPagination(queryParams: PricingIndexQueryParams): PipelineStage[] {
    let paginationPipeline: PipelineStage[] = [];

    const offset = queryParams.offset;
    const limit = queryParams.limit;

    // If pagination params present, compute total and slice pricings inside the aggregation for efficiency
    if (typeof offset !== 'undefined' || typeof limit !== 'undefined') {
      paginationPipeline = [
        {
          $addFields: {
            total: { $size: '$pricings' },
          },
        },
        {
          $project: {
            pricings: {
              $slice: ['$pricings', offset, limit],
            },
            minPrice: 1,
            maxPrice: 1,
            configurationSpaceSize: 1,
            total: 1,
          },
        },
      ];
    }

    return paginationPipeline;
  }
}

export default PricingRepository;
