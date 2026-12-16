import mongoose from 'mongoose';
import RepositoryBase from '../RepositoryBase';
import PricingFavoriteMongoose from './models/PricingFavoriteMongoose';
import PricingMongoose from './models/PricingMongoose';
import { VERSION_ORDER } from '../../utils/version-order';
import { processFileUris } from '../../services/FileService';

const objectId = (id: string) => new mongoose.Types.ObjectId(id);

/** What a favorite needs to know about its pricing to decide who sees it and to draw its card. */
export interface FavoritePricing {
  pricingId: string;
  /** The newest version, and the newest public one (the newest private one when there is none). */
  latest: FavoriteVersion;
  latestPublic: FavoriteVersion;
  organization: { id: string; name: string; displayName?: string; avatar?: string | null } | null;
  /** Null when the pricing is in no collection; `missing` when its collection is gone. */
  collection: { id: string; name: string; slug: string; private: boolean; organizationId: string } | 'missing' | null;
}

export interface FavoriteVersion {
  name: string;
  slug: string;
  version: string;
  createdAt: Date | string;
  currency?: string;
  private?: boolean;
  unlisted?: boolean;
  analytics?: Record<string, unknown>;
}

export type AddFavoriteResult = 'added' | 'kept' | 'full';

class PricingFavoriteRepository extends RepositoryBase {
  /**
   * Keeps the pricing among the user's favorites. A favorite already there is kept as it
   * is (with its date); a new one is refused once the user has `max`.
   */
  async add(userId: string, pricingId: string, max: number): Promise<AddFavoriteResult> {
    const key = { _userId: objectId(userId), pricingId: objectId(pricingId) };
    if (await PricingFavoriteMongoose.exists(key)) return 'kept';
    if ((await PricingFavoriteMongoose.countDocuments({ _userId: key._userId })) >= max) return 'full';
    await PricingFavoriteMongoose.updateOne(key, { $setOnInsert: key }, { upsert: true });
    return 'added';
  }

  async remove(userId: string, pricingId: string): Promise<void> {
    await PricingFavoriteMongoose.deleteOne({ _userId: objectId(userId), pricingId: objectId(pricingId) });
  }

  /** The user's favorites, the newest first. */
  async findByUser(userId: string): Promise<Array<{ pricingId: string; createdAt: Date }>> {
    const favorites = await PricingFavoriteMongoose.find({ _userId: objectId(userId) })
      .sort({ createdAt: -1, _id: -1 })
      .select('pricingId createdAt')
      .lean();
    return favorites.map(favorite => ({ pricingId: String(favorite.pricingId), createdAt: favorite.createdAt as Date }));
  }

  async destroyByUserId(userId: string): Promise<void> {
    await PricingFavoriteMongoose.deleteMany({ _userId: objectId(userId) });
  }

  /** The pricings with these ids that still have versions, with their organization and collection. */
  async findPricings(pricingIds: string[]): Promise<FavoritePricing[]> {
    const ids = pricingIds.filter(id => mongoose.isValidObjectId(id)).map(objectId);
    if (!ids.length) return [];
    const rows: any[] = await PricingMongoose.aggregate([
      { $match: { pricingId: { $in: ids } } },
      {
        $project: {
          pricingId: 1, name: 1, slug: 1, version: 1, createdAt: 1, addedAt: 1, currency: 1,
          private: 1, unlisted: 1, _organizationId: 1, _collectionId: 1,
          'analytics.configurationSpaceSize': 1, 'analytics.minSubscriptionPrice': 1,
          'analytics.maxSubscriptionPrice': 1, 'analytics.numberOfFeatures': 1,
          'analytics.numberOfPlans': 1, 'analytics.numberOfAddOns': 1,
        },
      },
      { $sort: VERSION_ORDER },
      {
        $group: {
          _id: '$pricingId',
          latest: { $first: '$$ROOT' },
          latestPublic: { $top: { sortBy: { private: 1, ...VERSION_ORDER }, output: '$$ROOT' } },
        },
      },
      {
        $lookup: {
          from: 'organizations',
          localField: 'latest._organizationId',
          foreignField: '_id',
          as: 'organization',
          pipeline: [{ $project: { name: 1, displayName: 1, avatar: 1 } }],
        },
      },
      {
        $lookup: {
          from: 'pricingCollections',
          let: { collectionId: { $convert: { input: '$latest._collectionId', to: 'objectId', onError: null, onNull: null } } },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$collectionId'] } } },
            { $project: { name: 1, slug: 1, private: 1, _organizationId: 1 } },
          ],
          as: 'collection',
        },
      },
    ]);

    return rows.map(row => {
      const organization = row.organization[0];
      if (organization) processFileUris(organization, ['avatar']);
      const collection = row.collection[0];
      return {
        pricingId: String(row._id),
        latest: row.latest,
        latestPublic: row.latestPublic,
        organization: organization
          ? { id: String(organization._id), name: organization.name, displayName: organization.displayName, avatar: organization.avatar ?? null }
          : null,
        collection: !row.latest._collectionId
          ? null
          : collection
            ? {
                id: String(collection._id),
                name: collection.name,
                slug: collection.slug,
                private: collection.private === true,
                organizationId: String(collection._organizationId),
              }
            : 'missing',
      };
    });
  }
}

export default PricingFavoriteRepository;
