import mongoose, { PipelineStage } from 'mongoose';
import {
  PricingCollectionAnalyticsToAdd,
  RetrievedCollection,
} from '../../types/database/PricingCollection';
import RepositoryBase from '../RepositoryBase';
import PricingCollectionMongoose from './models/PricingCollectionMongoose';
import PricingMongoose from './models/PricingMongoose';
import { processFileUris } from '../../services/FileService';
import { getAllPricingsFromCollection } from './aggregators/get-pricings-from-collection';
import { addOrganizationToCollectionAggregator } from './aggregators/pricingCollections/add-organization-to-collection';
import { addLastPricingUpdateAggregator } from './aggregators/pricingCollections/add-last-pricing-update';
import { CollectionIndexQueryParams } from '../../types/services/PricingCollection';
import { OrgUserPermissionsContext } from '../../types/policies';
import { getCollectionsAggregator } from './aggregators/pricingCollections/get-collections';
import { collectionImportingOutput } from './aggregators/pricingCollections/refactor-output';
import { escapeRegex } from '../../utils/regex';

class PricingCollectionRepository extends RepositoryBase {
  async findAll(
    queryParams: CollectionIndexQueryParams,
    permissions: OrgUserPermissionsContext,
    publicOrganizationsOnly = false
  ): Promise<{ collections: RetrievedCollection[]; total: number }> {
    const { filteringPipeline, sortPipeline } = this._processCollectionQueryParams(queryParams);
    const paginationPipeline = this._processCollectionPagination(queryParams);

    try {
      const pipeline: PipelineStage[] = getCollectionsAggregator(undefined, permissions, filteringPipeline, sortPipeline, publicOrganizationsOnly);
      pipeline.push(...paginationPipeline);

      const aggResult = await PricingCollectionMongoose.aggregate(pipeline);
      const first = aggResult[0] || { collections: [], total: [] };
      const collections = first.collections || [];
      const total = (first.total && first.total[0] && first.total[0].count) || 0;

      collections.forEach((c: any) => processFileUris(c.organization, ['avatar']));
      return { collections, total };
    } catch (err) {
      return { collections: [], total: 0 };
    }
  }

  async findById(id: string): Promise<RetrievedCollection | null> {
    try {
      const collection = await PricingCollectionMongoose.findById(id)
        .populate('organization', {
          name: 1,
          displayName: 1,
          avatar: 1,
          id: 1,
        })
        .exec();

      if (!collection) {
        return null;
      }
      const collectionObj = collection.toObject<RetrievedCollection>();
      return collectionObj;
    } catch (err) {
      return null;
    }
  }

  /** The slug of the collection with this id, for permission checks; undefined when there is none. */
  async findSlugById(id: unknown): Promise<string | undefined> {
    if (!id || !mongoose.isValidObjectId(String(id))) return undefined;
    const row: any = await PricingCollectionMongoose.findById(String(id)).select('slug').lean();
    return row?.slug ?? undefined;
  }

  async findByOrganizationId(
    organizationId: string,
    permissions?: OrgUserPermissionsContext,
    queryParams: CollectionIndexQueryParams = { limit: 10, offset: 0 }
  ) {

    const { filteringPipeline, sortPipeline } = this._processCollectionQueryParams(queryParams);
    const paginationPipeline = this._processCollectionPagination(queryParams);

    try {
      const pipeline: PipelineStage[] = getCollectionsAggregator(organizationId, permissions, filteringPipeline, sortPipeline);
      pipeline.push(...paginationPipeline);

      const aggResult = await PricingCollectionMongoose.aggregate(pipeline);

      const first = aggResult[0] || { collections: [], total: [] };
      const collections = first.collections || [];
      const total = (first.total && first.total[0] && first.total[0].count) || 0;

      collections.forEach((c: any) => processFileUris(c.organization, ['avatar']));
      return { collections, total };
    } catch (err) {
      return { collections: [], total: 0 };
    }
  }

  async findByOrganizationAndSlug(organizationId: string, slug: string) {
    try {
      const collections = await PricingCollectionMongoose.aggregate([
        {
          $match: {
            slug: {
              $eq: slug,
            },
            _organizationId: new mongoose.Types.ObjectId(organizationId),
          },
        },
        ...getAllPricingsFromCollection(),
        ...addOrganizationToCollectionAggregator(),
        ...addLastPricingUpdateAggregator(),
        {
          $addFields: {
            id: { $toString: '$_id' },
          },
        },
        {
          $project: {
            _id: 0,
            id: 1,
            organization: {
              name: 1,
              displayName: 1,
              avatar: 1,
            },
            name: 1,
            slug: 1,
            description: 1,
            private: 1,
            analytics: 1,
            data: 1,
            lastUpdate: 1,
            importing: collectionImportingOutput,
          },
        },
      ]);

      return collections[0];
    } catch (err) {
      console.log('[ERROR] An error occurred during the retrieval of the pricing collection');
      return null;
    }
  }

  async findCollectionPricingsByOrganization(slug: string, organizationId: string) {
    try {
      const collections = await PricingCollectionMongoose.aggregate([
        {
          $match: {
            slug: {
              $eq: slug,
            },
            _organizationId: new mongoose.Types.ObjectId(organizationId),
          },
        },
        {
          $lookup: {
            from: 'pricings',
            let: { localId: { $toString: '$_id' } },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ['$_collectionId', '$$localId'],
                  },
                },
              },
            ],
            as: 'pricings',
          },
        },
        {
          $project: {
            pricings: 1,
          },
        },
      ]).exec();

      return collections[0];
    } catch (err) {
      return null;
    }
  }

  async create(data: any) {
    const collection = new PricingCollectionMongoose(data);
    await collection.save();

    const populatedCollection = await collection.populate('organization', {
      name: 1,
      displayName: 1,
      avatar: 1,
      id: 1,
    });

    return populatedCollection.toObject<RetrievedCollection>();
  }

  async updateAnalytics(collectionId: string, analytics: PricingCollectionAnalyticsToAdd) {
    const updateData: any = {};
    for (const key in analytics) {
      if (analytics.hasOwnProperty(key)) {
        updateData[`analytics.${key}.dates`] = new Date(analytics[key].date);
        updateData[`analytics.${key}.values`] = analytics[key].value;
      }
    }

    return await PricingCollectionMongoose.updateOne(
      { _id: collectionId },
      {
        $push: updateData,
      }
    );
  }

  async update(collectionId: string, data: any) {
    const collection = await PricingCollectionMongoose.findById(collectionId);

    if (!collection) {
      throw new Error('Collection not found in database');
    }

    collection.set(data);
    await collection.save();

    return collection.toObject();
  }

  async setCollectionAnalytics(collectionId: string, analytics: any) {
    const collection = await PricingCollectionMongoose.findById(collectionId);

    if (!collection) {
      throw new Error('Collection not found in database');
    }

    collection.set({ analytics });
    await collection.save();

    return collection.toObject();
  }

  async destroy(id: string, ...args: any) {
    const result = await PricingCollectionMongoose.deleteOne({ _id: id });
    return result?.deletedCount === 1;
  }

  async destroyWithPricings(id: string, ...args: any) {
    const resultPricings = await PricingMongoose.deleteMany({
      _collectionId: id,
    });
    const resultCollections = await PricingCollectionMongoose.deleteOne({
      _id: new mongoose.Types.ObjectId(id),
    });
    return resultCollections?.deletedCount === 1;
  }

  async destroyByOrganizationId(organizationId: string): Promise<void> {
    await PricingCollectionMongoose.deleteMany({
      _organizationId: new mongoose.Types.ObjectId(organizationId),
    });
  }

  /** The collections of an organization, just what ORBIT needs to name them and tell who may see them. */
  async findSummariesByOrganization(organizationId: string): Promise<
    Array<{ id: string; slug: string; name: string; private: boolean }>
  > {
    const rows = await PricingCollectionMongoose.find({
      _organizationId: new mongoose.Types.ObjectId(organizationId),
    })
      .select('_id slug name private')
      .sort({ name: 1 })
      .lean();
    return rows.map((row: any) => ({
      id: row._id.toString(),
      slug: row.slug,
      name: row.name,
      private: row.private === true,
    }));
  }

  /** Organization, slug and visibility of a collection, or null when there is none with this id. */
  async findRefById(id: string): Promise<{ organizationId: string; slug: string; private: boolean } | null> {
    if (!mongoose.isValidObjectId(id)) return null;
    const row: any = await PricingCollectionMongoose.findById(id).select('_organizationId slug private').lean();
    if (!row) return null;
    return { organizationId: String(row._organizationId), slug: row.slug, private: row.private === true };
  }

  /** The collection of an organization with this name or slug, as the visibility checks need it. */
  async findRefByFolder(
    organizationId: string,
    folder: string
  ): Promise<{ organizationId: string; slug: string; private: boolean } | null> {
    if (!mongoose.isValidObjectId(organizationId)) return null;
    let name = folder;
    try {
      name = decodeURIComponent(folder);
    } catch {
      // A malformed escape is taken literally.
    }
    const row: any = await PricingCollectionMongoose.findOne({
      _organizationId: new mongoose.Types.ObjectId(organizationId),
      $or: [{ slug: name }, { name }],
    })
      .select('_organizationId slug private')
      .lean();
    if (!row) return null;
    return { organizationId: String(row._organizationId), slug: row.slug, private: row.private === true };
  }

  /** The private collections of these organizations, as the visibility checks need them. */
  async findPrivateRefsByOrganizationIds(
    organizationIds: string[]
  ): Promise<Array<{ id: string; organizationId: string; slug: string }>> {
    if (organizationIds.length === 0) return [];
    const rows = await PricingCollectionMongoose.find({
      private: true,
      _organizationId: { $in: organizationIds.map(id => new mongoose.Types.ObjectId(id)) },
    })
      .select('_id _organizationId slug')
      .lean();
    return rows.map((row: any) => ({
      id: row._id.toString(),
      organizationId: row._organizationId.toString(),
      slug: row.slug,
    }));
  }

  _processCollectionQueryParams(queryParams: CollectionIndexQueryParams): {
    filteringPipeline: PipelineStage[];
    sortPipeline: PipelineStage[];
  } {
    const filteringPipeline: PipelineStage[] = [];
    const sortPipeline: PipelineStage[] = [];

    if (Object.keys(queryParams).length > 0) {
      const { name, organizationIds, collectionIds, sortBy, sort } = queryParams;

      if (collectionIds) {
        filteringPipeline.push({
          $match: { _id: { $in: collectionIds.map(id => new mongoose.Types.ObjectId(id)) } },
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

      if (organizationIds) {
        filteringPipeline.push({
          $match: {
            "organization.id": {
              $in: organizationIds,
            },
          },
        });
      }
      if (sortBy && sort) {
        let sortParameter = '';
        const sortOrder: 1 | -1 = sort === 'asc' ? 1 : -1;

        switch (sortBy) {
          case 'name':
            sortParameter = 'name';
            break;
          case 'numberOfPricings':
            sortParameter = 'numberOfPricings';
            break;
          case 'configurationSpaceSize':
            sortParameter = 'analytics.evolutionOfConfigurationSpaceSize.values';
            break;
          case 'numberOfFeatures':
            sortParameter = 'analytics.evolutionOfFeatures.values';
            break;
          case 'numberOfPlans':
            sortParameter = 'analytics.evolutionOfPlans.values';
            break;
          case 'numberOfAddons':
            sortParameter = 'analytics.evolutionOfAddOns.values';
            break;
        }
        sortPipeline.push({
          $sort: {
            [sortParameter]: sortOrder,
          },
        });
      }
    }

    return { filteringPipeline, sortPipeline };
  }

  _processCollectionPagination(queryParams: CollectionIndexQueryParams): PipelineStage[] {
    let paginationPipeline: PipelineStage[] = [];

    const offset = queryParams.offset;
    const limit = queryParams.limit;

    // Use a $facet to get paginated result and total count in a single aggregation
    if (typeof offset !== 'undefined' || typeof limit !== 'undefined') {
      paginationPipeline = [
        {
          $facet: {
            collections: [{ $skip: offset }, { $limit: limit }],
            total: [{ $count: 'count' }],
          },
        },
      ];
    }

    return paginationPipeline;
  }
}

export default PricingCollectionRepository;
