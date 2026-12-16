import mongoose from 'mongoose';
import container from '../config/container';
import PricingFavoriteRepository, { FavoritePricing, FavoriteVersion } from '../repositories/mongoose/PricingFavoriteRepository';
import { LeanUser } from '../types/models/User';
import PermissionService from './PermissionService';
import { canReadOrganization } from '../policies/organizationVisibility';
import { PrivateReader } from '../policies/privateReadRule';

/** How many favorites a user may keep, so that reading them all stays one bounded query. */
export const MAX_FAVORITES = 500;
const DEFAULT_PAGE_SIZE = 12;
const MAX_PAGE_SIZE = 100;

/** A favorite as its card shows it: the same fields as a pricing in a listing, plus when it was marked. */
export interface FavoriteEntry {
  pricingId: string;
  name: string;
  slug: string;
  version: string;
  createdAt: Date | string;
  currency?: string;
  private: boolean;
  unlisted: boolean;
  organization: { id: string; name: string; displayName?: string; avatar?: string | null };
  collection: { id: string; name: string; slug: string } | null;
  analytics: Record<string, unknown>;
  favoritedAt: Date;
}

/**
 * A user's favorite pricings. A favorite only ever shows what its user may read now, by
 * the rule of `PricingService.show()`: its organization and collection must be readable,
 * and its private versions only reach who may read them (`policies/privateReadRule.ts`).
 * A pricing whose versions are all private, for someone else, is left out as if it did
 * not exist, and comes back if they are given access again. An unlisted pricing reads
 * like a public one by its link, so it stays among its user's own favorites: nobody else
 * sees that list. Deleted pricings take their favorites with them (PricingMongoose).
 */
class PricingFavoriteService {
  private pricingFavoriteRepository: PricingFavoriteRepository;
  private permissionService: PermissionService;

  constructor() {
    this.pricingFavoriteRepository = container.resolve('pricingFavoriteRepository');
    this.permissionService = container.resolve('permissionService');
  }

  async add(pricingId: string, reqUser: LeanUser) {
    const [pricing] = mongoose.isValidObjectId(pricingId) ? await this.pricingFavoriteRepository.findPricings([pricingId]) : [];
    if (!pricing || !(await this.readable([pricing], reqUser)).length) throw new Error('NOT FOUND: Pricing not found');
    const result = await this.pricingFavoriteRepository.add(reqUser.id, pricing.pricingId, MAX_FAVORITES);
    if (result === 'full') {
      throw new Error(`CONFLICT: You can keep up to ${MAX_FAVORITES} favorite pricings. Remove one to add another.`);
    }
    return { favorite: true };
  }

  /** Removing a favorite says nothing about the pricing: any well-formed id answers the same. */
  async remove(pricingId: string, reqUser: LeanUser) {
    if (!mongoose.isValidObjectId(pricingId)) throw new Error('NOT FOUND: Pricing not found');
    await this.pricingFavoriteRepository.remove(reqUser.id, pricingId);
    return { favorite: false };
  }

  /** The ids of the favorites the user sees, so lists can mark them. */
  async ids(reqUser: LeanUser) {
    return { pricingIds: (await this.visibleFavorites(reqUser)).map(entry => entry.pricingId) };
  }

  /** The favorites the user sees, the most recently marked first, filtered by name and paginated. */
  async index(reqUser: LeanUser, query: { limit?: unknown; offset?: unknown; name?: unknown } = {}) {
    const limit = Math.min(Math.max(toInteger(query.limit, DEFAULT_PAGE_SIZE), 1), MAX_PAGE_SIZE);
    const offset = Math.max(toInteger(query.offset, 0), 0);
    const name = typeof query.name === 'string' ? query.name.trim().toLocaleLowerCase() : '';
    const entries = (await this.visibleFavorites(reqUser)).filter(entry => !name || entry.name.toLocaleLowerCase().includes(name));
    return { pricings: entries.slice(offset, offset + limit), total: entries.length };
  }

  private async visibleFavorites(reqUser: LeanUser): Promise<FavoriteEntry[]> {
    const favorites = await this.pricingFavoriteRepository.findByUser(reqUser.id);
    if (!favorites.length) return [];
    const pricings = await this.pricingFavoriteRepository.findPricings(favorites.map(favorite => favorite.pricingId));
    const readable = new Map((await this.readable(pricings, reqUser)).map(item => [item.pricing.pricingId, item]));
    return favorites.flatMap(favorite => {
      const item = readable.get(favorite.pricingId);
      return item ? [toEntry(item.pricing, item.version, favorite.createdAt)] : [];
    });
  }

  /**
   * The pricings the user may read, each with the version a listing would show them: the
   * newest one, or the newest public one when the newest is private to them.
   */
  private async readable(pricings: FavoritePricing[], reqUser: LeanUser) {
    const organizations = new Map<string, Promise<boolean>>();
    const collections = new Map<string, Promise<boolean>>();
    const readers = new Map<string, Promise<PrivateReader>>();
    const once = <T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>) => {
      if (!cache.has(key)) cache.set(key, load());
      return cache.get(key)!;
    };

    const result: Array<{ pricing: FavoritePricing; version: FavoriteVersion }> = [];
    for (const pricing of pricings) {
      if (!pricing.organization || pricing.collection === 'missing') continue;
      const organizationId = pricing.organization.id;
      if (!(await once(organizations, organizationId, () => canReadOrganization(organizationId, reqUser)))) continue;
      const collection = pricing.collection;
      if (collection) {
        if (collection.organizationId !== organizationId) continue;
        const visible = await once(collections, collection.id, () => this.permissionService.canViewCollection(reqUser, collection));
        if (!visible) continue;
      }
      let version: FavoriteVersion | null = pricing.latest;
      if (pricing.latest.private === true) {
        const reader = await once(readers, organizationId, () => this.permissionService.privateReader(reqUser, organizationId));
        if (!reader('pricing', pricing.latest.slug, collection?.slug)) {
          version = pricing.latestPublic.private === true ? null : pricing.latestPublic;
        }
      }
      if (version) result.push({ pricing, version });
    }
    return result;
  }
}

function toInteger(value: unknown, fallback: number): number {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : typeof value === 'number' ? value : NaN;
  return Number.isInteger(number) ? number : fallback;
}

function toEntry(pricing: FavoritePricing, version: FavoriteVersion, favoritedAt: Date): FavoriteEntry {
  const collection = pricing.collection && pricing.collection !== 'missing' ? pricing.collection : null;
  return {
    pricingId: pricing.pricingId,
    name: version.name,
    slug: version.slug,
    version: version.version,
    createdAt: version.createdAt,
    currency: version.currency,
    private: version.private === true,
    unlisted: version.unlisted === true,
    organization: pricing.organization!,
    collection: collection ? { id: collection.id, name: collection.name, slug: collection.slug } : null,
    analytics: version.analytics ?? {},
    favoritedAt,
  };
}

export default PricingFavoriteService;
