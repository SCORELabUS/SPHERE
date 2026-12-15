import { publicVersion } from './artifacts/rules';
import container from '../config/container';
import PricingFollowRepository from '../repositories/mongoose/PricingFollowRepository';
import PricingRepository from '../repositories/mongoose/PricingRepository';
import UserRepository from '../repositories/mongoose/UserRepository';
import { LeanUser } from '../types/models/User';
import NotificationService from './NotificationService';
import PermissionService from './PermissionService';
import { canReadPricingParents } from '../policies/organizationVisibility';

class PricingFollowService {
  private pricingFollowRepository: PricingFollowRepository;
  private pricingRepository: PricingRepository;
  private userRepository: UserRepository;
  private permissionService: PermissionService;
  private notificationService: NotificationService;

  constructor() {
    this.pricingFollowRepository = container.resolve('pricingFollowRepository');
    this.pricingRepository = container.resolve('pricingRepository');
    this.userRepository = container.resolve('userRepository');
    this.permissionService = container.resolve('permissionService');
    this.notificationService = container.resolve('notificationService');
  }

  /**
   * The pricing a caller may follow: one with a public version, or one whose
   * private versions the caller may read (the rule of PricingService.show(),
   * see `PermissionService.canReadPrivateVersions`). Anyone else is told it
   * does not exist, so following reveals nothing about private versions.
   */
  private async findFollowable(organizationId: string, pricingSlug: string, reqUser: LeanUser) {
    const pricing: any = await this.pricingRepository.findOne(pricingSlug, organizationId, { includePrivate: true });
    if (!pricing || !pricing.versions?.length || !pricing.pricingId) return { pricing, visible: false };
    if (!await canReadPricingParents(organizationId, pricing.collection?.id, reqUser)) return { pricing, visible: false };
    const visible =
      pricing.versions.some(publicVersion) ||
      (await this.permissionService.canReadPrivateVersions(reqUser, {
        organizationId,
        slug: pricingSlug,
        collectionSlug: pricing.collection?.slug,
      }));
    return { pricing, visible };
  }

  private async resolvePricingId(organizationId: string, pricingSlug: string, reqUser: LeanUser) {
    const { pricing, visible } = await this.findFollowable(organizationId, pricingSlug, reqUser);
    if (!visible) throw new Error('NOT FOUND: Pricing not found');
    return String(pricing.pricingId);
  }

  async follow(organizationId: string, pricingSlug: string, reqUser: LeanUser) {
    const pricingId = await this.resolvePricingId(organizationId, pricingSlug, reqUser);
    await this.pricingFollowRepository.follow(reqUser.id, pricingId);
    return { following: true };
  }

  async unfollow(organizationId: string, pricingSlug: string, reqUser: LeanUser) {
    const { pricing, visible } = await this.findFollowable(organizationId, pricingSlug, reqUser);
    if (!visible) {
      // A follower who can no longer see the pricing still stops following it,
      // and is answered as if it did not exist.
      if (pricing?.pricingId) await this.pricingFollowRepository.unfollow(reqUser.id, String(pricing.pricingId));
      throw new Error('NOT FOUND: Pricing not found');
    }
    await this.pricingFollowRepository.unfollow(reqUser.id, String(pricing.pricingId));
    return { following: false };
  }

  async status(organizationId: string, pricingSlug: string, reqUser: LeanUser) {
    const pricingId = await this.resolvePricingId(organizationId, pricingSlug, reqUser);
    return { following: await this.pricingFollowRepository.isFollowing(reqUser.id, pricingId) };
  }

  /**
   * Tells every follower of a pricing that a new version was published, through the channels
   * each one enabled for "PricingUpdated". The author is skipped, and a private version only
   * reaches followers who can see it.
   */
  async notifyNewVersion(
    version: {
      pricingId?: unknown;
      name: string;
      slug: string;
      version: string;
      private?: boolean;
      _organizationId: unknown;
      _collectionId?: unknown;
    },
    author: LeanUser
  ) {
    if (!version.pricingId) return;
    const organizationId = String(version._organizationId);
    const followerIds = await this.pricingFollowRepository.findFollowerIds(String(version.pricingId));
    // A private version (its label in the title, message and email included)
    // only reaches followers who may read the private versions of the pricing.
    const collectionSlug = version.private
      ? ((await container.resolve('pricingCollectionRepository').findSlugById(version._collectionId)) ??
        ((await this.pricingRepository.findOne(version.slug, organizationId, { includePrivate: true })) as any)?.collection?.slug)
      : undefined;

    for (const followerId of followerIds) {
      if (followerId === author.id) continue;
      try {
        const follower = await this.userRepository.findById(followerId);
        if (!follower || !await canReadPricingParents(organizationId, version._collectionId, { ...(follower as any), id: followerId }, 'token')) continue;
        if (version.private) {
          if (
            !follower ||
            !(await this.permissionService.canReadPrivateVersions(
              { ...(follower as any), id: followerId },
              { organizationId, slug: version.slug, collectionSlug },
              'token'
            ))
          ) {
            continue;
          }
        }
        await this.notificationService.createNotification({
          userId: followerId,
          kind: 'PricingUpdated',
          title: `New version of ${version.name}`,
          message: `@${author.username} published version ${version.version} of "${version.name}".`,
          data: { organizationId, pricingSlug: version.slug, version: version.version },
        });
      } catch (error) {
        console.error('[Pricing follow] Could not notify follower:', error);
      }
    }
  }
}

export default PricingFollowService;
