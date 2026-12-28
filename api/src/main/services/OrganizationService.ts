import { catalogs } from './artifacts/badges';
import { artifacts } from './artifacts/model';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import container from '../config/container';
import OrganizationRepository from '../repositories/mongoose/OrganizationRepository';
import OrganizationMembershipRepository from '../repositories/mongoose/OrganizationMembershipRepository';
import OrganizationInvitationRepository from '../repositories/mongoose/OrganizationInvitationRepository';
import PricingRepository from '../repositories/mongoose/PricingRepository';
import PricingCollectionRepository from '../repositories/mongoose/PricingCollectionRepository';
import EntityPermissionRepository from '../repositories/mongoose/EntityPermissionRepository';
import UserRepository from '../repositories/mongoose/UserRepository';
import NotificationService from './NotificationService';
import {
  AddOrganizationMemberInput,
  BulkAddOrganizationMembersResult,
  BulkCreateChildOrganizationsResult,
  CreateChildOrganizationInput,
  LeanOrganization,
  OrgRole,
} from '../types/models/Organization';
import { LeanUser } from '../types/models/User';
import { processFileUris } from './FileService';
import { isSelectableAvatarPath } from '../config/defaultAvatars';
import { generateSlug } from '../utils/slug-manager';
import { canGrantInvitationRole, invitationRoleOf, parseInvitationRole } from '../utils/invitation-role';
import type { InvitationRole } from '../types/database/OrganizationInvitation';
import { OrganizationIndexByUserOptions } from '../types/services/Organization';
import ServiceTreeRepository from '../repositories/mongoose/ServiceTreeRepository';
import { assertOrganizationReadable } from '../policies/organizationVisibility';

/** Default colours for an organization that has never picked any. */
const DEFAULT_AVATAR_BG_COLOR = '#023e8a';
const DEFAULT_AVATAR_FG_COLOR = '#ffffff';

/** Where uploaded organization images are written, relative to the process cwd. */
const orgAvatarFolder = () =>
  (process.env.SERVER_STATICS_FOLDER || 'public/') +
  (process.env.ORG_AVATARS_FOLDER || 'static/avatars/orgs');

/**
 * Deletes an image this application uploaded for one organization.
 *
 * Uploads are named `<organizationId>-<timestamp>.<ext>`, and only a file
 * matching that shape for this organization is removed. That is what keeps a
 * predefined avatar — one file shared by every organization that picked it —
 * from being deleted the moment any one of them changes its mind, and the same
 * for a seeded default. Failure is ignored: the database has already stopped
 * pointing at the file, which is what mattered.
 */
function deleteOwnedAvatarFile(storedPath: unknown, organizationId: string) {
  if (typeof storedPath !== 'string' || !storedPath) return;

  const filename = path.basename(storedPath);
  if (!filename.startsWith(`${organizationId}-`)) return;

  try {
    fs.unlinkSync(path.join(orgAvatarFolder(), filename));
  } catch {
    // Already gone, or never written where we expect.
  }
}

class OrganizationService {
  private organizationRepository: OrganizationRepository;
  private organizationMembershipRepository: OrganizationMembershipRepository;
  private organizationInvitationRepository: OrganizationInvitationRepository;
  private serviceTreeRepository: ServiceTreeRepository;
  private pricingRepository: PricingRepository;
  private pricingCollectionRepository: PricingCollectionRepository;
  private entityPermissionRepository: EntityPermissionRepository;
  private notificationService: NotificationService;
  private userRepository: UserRepository;

  constructor() {
    this.organizationRepository = container.resolve('organizationRepository');
    this.organizationMembershipRepository = container.resolve('organizationMembershipRepository');
    this.organizationInvitationRepository = container.resolve('organizationInvitationRepository');
    this.serviceTreeRepository = container.resolve('serviceTreeRepository');
    this.pricingRepository = container.resolve('pricingRepository');
    this.pricingCollectionRepository = container.resolve('pricingCollectionRepository');
    this.entityPermissionRepository = container.resolve('entityPermissionRepository');
    this.notificationService = container.resolve('notificationService');
    this.userRepository = container.resolve('userRepository');
  }

  async index() {
    const organizations = await this.organizationRepository.findAll({});
    organizations.forEach((org: any) => processFileUris(org, ['avatar']));
    return organizations;
  }

  async indexPublicRoots(options: { q?: string; limit: number; offset: number }) {
    const result = await this.organizationRepository.findPublicRoots(options);
    result.items.forEach((org: any) => processFileUris(org, ['avatar']));
    return result;
  }

  async indexByUser(userId: string, options: OrganizationIndexByUserOptions) {
    const result = await this.organizationMembershipRepository.findOrganizationsByUserId(userId, options);

    const organizations = result.items;

    const processOrgs = (orgs: any[]) => {
      for (const org of orgs) {
        processFileUris(org, ['avatar']);
        if (org.subOrganizations?.length) {
          processOrgs(org.subOrganizations);
        }
      }
    };
    processOrgs(organizations);

    if (options.pagination && (typeof options.pagination.limit !== 'undefined' || typeof options.pagination.offset !== 'undefined')) {
      return {
        items: organizations,
        total: result.total,
      };
    }

    return organizations;
  }
  
  async getUserOrgRole(userId: string, organizationId: string): Promise<OrgRole | null> {
    const role = await this.organizationMembershipRepository.findUserRoleInOrganization(userId, organizationId);
    return role;
  }

  async show(id: string, user?: LeanUser) {
    await assertOrganizationReadable(id, user);
    const organization: any = await this.organizationRepository.findById(id);
    if (!organization) {
      throw new Error('NOT FOUND: Organization not found');
    }
    if (organization.subOrganizations?.length) {
      const permissionService = container.resolve<any>('permissionService');
      const visible = await Promise.all(organization.subOrganizations.map(async (child: any) => {
        if (!child.visibility || child.visibility === 'public') return child;
        const access = await permissionService.actingAccess(user, String(child.id ?? child._id));
        return access.reachable && (access.role || access.isGlobalAdmin) ? child : null;
      }));
      organization.subOrganizations = visible.filter(Boolean);
    }
    processFileUris(organization, ['avatar']);
    return organization;
  }

  /**
   * The whole branch an organization sits in — its ancestors, its siblings and
   * everything below it — flat, with each node marked according to whether the
   * caller may open it.
   *
   * The hierarchy view needs all of this at once. Walking it from the client
   * costs a request per node, several times over, so it is answered here in two
   * queries: one for the branch, one for the caller's memberships.
   */
  async getHierarchy(organizationId: string, user?: { id: string; role?: string; apiKey?: unknown }) {
    // A platform administrator answers for every organization, so there is no
    // point asking which ones they belong to. A visitor belongs to none.
    return this.hierarchyFor(organizationId, () =>
      !user
        ? Promise.resolve(new Map<string, OrgRole>())
        : user.role === 'ADMIN' && !user.apiKey
          ? Promise.resolve(null)
          : this.organizationMembershipRepository.findRolesByUserId(user.id),
      user
    );
  }

  /** The branch marked as it is for any plain member of the organization: a member of it, and of nothing else. */
  async getHierarchyAsPlainMember(organizationId: string) {
    return this.hierarchyFor(organizationId, () =>
      Promise.resolve(new Map<string, OrgRole>([[organizationId, 'MEMBER']]))
    );
  }

  /** The branch of the organization, each node marked open when `roles` (null: all of them) reach it. */
  private async hierarchyFor(organizationId: string, rolesOf: () => Promise<Map<string, OrgRole> | null>, user?: { id: string; role?: string; apiKey?: unknown }) {
    const organization: any = await this.organizationRepository.findById(organizationId);
    if (!organization) {
      throw new Error('NOT FOUND: Organization not found');
    }

    const ancestors = (organization.ancestors ?? []).map((id: any) => id.toString());
    const rootId = ancestors[0] ?? organizationId;

    const [branch, roles] = await Promise.all([this.organizationRepository.findBranch(rootId), rolesOf()]);

    // Management cascades down the tree, so a node is open to the caller when
    // they hold it directly or manage anything above it.
    const canOpen = (node: any) => {
      if (roles === null) {
        return true;
      }
      if (roles.has(node.id)) {
        return true;
      }
      return node.ancestors.some((ancestorId: string) => {
        const role = roles.get(ancestorId);
        return role === 'OWNER' || role === 'ADMIN';
      });
    };

    const keyAccess = user?.apiKey
      ? new Map(await Promise.all(branch.map(async (node: any) => {
          const access = await container.resolve<any>('permissionService').actingAccess(user, node.id);
          return [node.id, access.reachable && Boolean(access.role || access.isGlobalAdmin)] as const;
        })))
      : null;
    const mayOpen = (node: any) => keyAccess ? keyAccess.get(node.id) === true : canOpen(node);
    return branch.filter((node: any) => node.id === organizationId || node.visibility === 'public' || mayOpen(node)).map((node: any) => {
      processFileUris(node, ['avatar']);
      const { ancestors: _ancestors, ...rest } = node;
      return { ...rest, hasAccess: mayOpen(node) };
    });
  }

  async createWithOwner(data: any, userId: string) {
    let inheritedManagers: any[] = [];

    if (data._parentId) {
      const parent: any = await this.organizationRepository.findById(data._parentId);
      if (!parent) {
        throw new Error('NOT FOUND: Parent organization not found');
      }
      data.ancestors = [...(parent.ancestors ?? []), parent.id ?? parent._id?.toString()];
      inheritedManagers = await this.findInheritableMemberships(data._parentId);
    }

    if (data.name && !data.isPersonal) {
      data.name = await this.deduplicateSlug(data.name);
    }

    const organization: any = await this.organizationRepository.create(data);
    const orgId = organization.id ?? organization._id?.toString();

    // An organization has exactly one owner, and ownership runs down the tree:
    // below the root the seat belongs to whoever owns the parent, so an admin
    // creating a sub-organization on their behalf comes in as an admin of it.
    const inheritedOwnerId = inheritedManagers
      .find((membership: any) => membership.role === 'OWNER')?._userId?.toString() ?? null;
    const creatorRole: OrgRole =
      inheritedOwnerId && inheritedOwnerId !== userId ? 'ADMIN' : 'OWNER';

    await this.organizationMembershipRepository.create({
      _userId: userId,
      _organizationId: orgId,
      role: creatorRole,
      joinedAt: new Date(),
    });

    if (inheritedManagers.length > 0) {
      await this.copyMembershipsToChild(inheritedManagers, orgId, inheritedOwnerId, userId);
    }

    return organization;
  }

  async createChildrenBulk(
    parentId: string,
    children: CreateChildOrganizationInput[],
    userId: string
  ): Promise<BulkCreateChildOrganizationsResult> {
    const parent = await this.organizationRepository.findById(parentId);
    if (!parent) {
      throw new Error('NOT FOUND: Parent organization not found');
    }

    const createdOrganizations: LeanOrganization[] = [];

    try {
      for (const child of children) {
        const organization = await this.createWithOwner(
          {
            name: child.name,
            displayName: child.displayName,
            description: child.description,
            isPersonal: false,
            _parentId: parentId,
          },
          userId
        );
        createdOrganizations.push(organization as LeanOrganization);
      }
    } catch (error) {
      await Promise.allSettled(
        createdOrganizations.map(organization => this.destroy(organization.id!, true))
      );
      throw error;
    }

    return {
      created: createdOrganizations.length,
      organizations: createdOrganizations,
    };
  }

  private async deduplicateSlug(baseSlug: string): Promise<string> {
    let slug = baseSlug;
    while (await this.organizationRepository.findExistingSlug(slug)) {
      const suffix = crypto.randomBytes(5).readUInt32BE(0).toString().slice(0, 10);
      slug = `${baseSlug}-${suffix}`;
    }
    return slug;
  }

  /**
   * The memberships a new sub-organization inherits from its parent: the owner
   * and the admins, who manage the whole branch, but not the plain members.
   */
  private async findInheritableMemberships(parentId: string) {
    const parentMembers = await this.organizationMembershipRepository.findDirectMemberships(parentId);
    return parentMembers.filter((m: any) => m.role === 'OWNER' || m.role === 'ADMIN');
  }

  /**
   * Copies inherited memberships into a freshly created child.
   *
   * The creator's own membership is already there, so it is left out: the owner
   * of the parent creating their own sub-organization keeps the seat they were
   * just given rather than being written twice.
   *
   * Only the inherited seat comes down as an owner's. A parent carrying a second
   * owner from before the rule would otherwise hand every one of them to the
   * child, and the child would be born as malformed as its parent — the bad
   * state would spread through the tree instead of staying where it is. The
   * spare owner arrives as an admin, which is what they will become in the
   * parent too the next time it changes hands.
   */
  private async copyMembershipsToChild(
    managers: any[],
    childId: string,
    inheritedOwnerId: string | null,
    creatorId: string
  ) {
    const now = new Date();
    // The creator is skipped here instead of being left to the unique index to
    // reject: on a database where that index is not built yet, they would end up
    // with two memberships, and an owner with two seats counts as two owners.
    await this.organizationMembershipRepository.createBulk(
      managers.filter((m: any) => m._userId.toString() !== creatorId).map((m: any) => {
        const userId = m._userId.toString();
        let role = m.role as OrgRole;
        if (role === 'OWNER' && userId !== inheritedOwnerId) {
          role = 'ADMIN';
        }
        return { _userId: userId, _organizationId: childId, role, joinedAt: now };
      })
    );
  }

  /**
   * Carries a member's role change down to the sub-organizations they inherited
   * it in. Ownership never comes through here — the owner's seat is swapped by
   * transferOwnership, which walks the whole branch rather than one level of it.
   */
  private async cascadeRoleChange(userId: string, organizationId: string, newRole: OrgRole) {
    const childIds = await this.organizationRepository.findChildOrganizationIds(organizationId);
    if (childIds.length === 0) return;

    if (newRole === 'MEMBER') {
      await this.organizationMembershipRepository.destroyByUserAndOrganizationBatch(
        childIds.map(id => userId),
        undefined as any
      );
      for (const childId of childIds) {
        await this.organizationMembershipRepository.destroyByUserAndOrganization(userId, childId);
      }
    } else {
      for (const childId of childIds) {
        const existing = await this.organizationMembershipRepository.findExistingMembership(userId, childId);
        if (existing) {
          await this.organizationMembershipRepository.updateByUserAndOrganization(userId, childId, { role: newRole });
        } else {
          await this.organizationMembershipRepository.create({
            _userId: userId,
            _organizationId: childId,
            role: newRole,
            joinedAt: new Date(),
          });
        }
      }
    }
  }

  async ensurePersonalOrganizationForUser(user: { id: string; username: string }) {
    const existing = await this.organizationRepository.findOne({ name: user.username, isPersonal: true });
    if (existing) {
      throw new Error(
        'CONFLICT: Cannot create personal organization because a personal organization with this name already exists. The user creation has been rolled back, but please contact support if you see this message as this should not happen under normal circumstances.'
      );
    }

    const organization = await this.organizationRepository.create({
      name: user.username.toLowerCase(),
      displayName: `${user.username} PERSONAL`,
      description: null,
      avatar: null,
      isPersonal: true,
    });

    await this.organizationMembershipRepository.create({
      _userId: user.id,
      _organizationId: (organization as any).id,
      role: 'OWNER',
      joinedAt: new Date(),
    });

    return organization;
  }

  async update(id: string, data: any) {
    const existing: any = await this.organizationRepository.findById(id);
    if (!existing) {
      throw new Error('NOT FOUND: Organization not found');
    }

    if (data.displayName && !existing.isPersonal && data.displayName !== existing.displayName) {
      const newSlug = generateSlug(data.displayName);
      if (newSlug.length < 3) {
        throw new Error('INVALID DATA: The organization name must produce a slug of at least 3 characters');
      }
      if (newSlug !== existing.name) {
        data.name = await this.deduplicateSlug(newSlug);
      }
    }

    const organization = await this.organizationRepository.update(id, data);
    if (!organization) {
      throw new Error('NOT FOUND: Organization not found');
    }
    processFileUris(organization, ['avatar']);
    return organization;
  }

  /**
  * Sets the organization's image and the colours it is drawn with.
   *
   * `avatarPath` is either an uploaded file, one of the predefined avatars, or
   * empty to fall back to the organization's initials. Uploads are checked by
   * the route that wrote them; anything else has to be a path from the
   * predefined list, so a caller cannot point the image at a URL of their own.
   *
   * A previously uploaded file is deleted once it is no longer referenced.
   */
  async updateAvatar(
    organizationId: string,
    data: {
      avatarPath?: string | null;
      avatarBgColor?: string | null;
      avatarFgColor?: string | null;
      isUpload?: boolean;
    }
  ) {
    const existing: any = await this.organizationRepository.findById(organizationId);
    if (!existing) {
      throw new Error('NOT FOUND: Organization not found');
    }

    const avatarPath = data.avatarPath ? data.avatarPath : null;
    if (!data.isUpload && !isSelectableAvatarPath(data.avatarPath)) {
      throw new Error('INVALID DATA: The avatar must be one of the predefined avatars');
    }

    const updated = await this.organizationRepository.update(organizationId, {
      avatar: avatarPath,
      avatarBgColor: data.avatarBgColor ?? DEFAULT_AVATAR_BG_COLOR,
      avatarFgColor: data.avatarFgColor ?? DEFAULT_AVATAR_FG_COLOR,
    });
    if (!updated) {
      throw new Error('NOT FOUND: Organization not found');
    }

    // Two uploads inside the same millisecond would produce the same name, and
    // deleting "the old one" would then delete the file just written.
    if (existing.avatar !== avatarPath) {
      deleteOwnedAvatarFile(existing.avatar, organizationId);
    }

    processFileUris(updated, ['avatar']);
    return updated;
  }

  /** Clears the image and its colours, leaving the initials placeholder. */
  async removeAvatar(organizationId: string) {
    const existing: any = await this.organizationRepository.findById(organizationId);
    if (!existing) {
      throw new Error('NOT FOUND: Organization not found');
    }

    const updated = await this.organizationRepository.update(organizationId, {
      avatar: null,
      avatarBgColor: null,
      avatarFgColor: null,
    });
    if (!updated) {
      throw new Error('NOT FOUND: Organization not found');
    }

    deleteOwnedAvatarFile(existing.avatar, organizationId);

    processFileUris(updated, ['avatar']);
    return updated;
  }

  /**
   * Moves an organization under another one, or out to the root when
   * `parentId` is null.
   *
   * Only the tree changes: memberships are left alone, so re-grouping never
   * hands anyone access they did not already have. The caller must own both
   * ends of the move — the organization and the parent it lands under —
   * because either side alone would let an owner attach their organization to
   * a stranger's tree, or adopt a stranger's organization into theirs.
   */
  async moveToParent(
    organizationId: string,
    parentId: string | null,
    user: { id: string; role?: string }
  ) {
    const organization: any = await this.organizationRepository.findById(organizationId);
    if (!organization) {
      throw new Error('NOT FOUND: Organization not found');
    }

    if (organization.isPersonal) {
      throw new Error('INVALID DATA: Personal organizations cannot be moved');
    }

    const currentParentId = organization._parentId ?? null;
    if (currentParentId === parentId) {
      processFileUris(organization, ['avatar']);
      return organization;
    }

    let parent: any = null;

    if (parentId) {
      if (parentId === organizationId) {
        throw new Error('INVALID DATA: An organization cannot be its own parent');
      }

      parent = await this.organizationRepository.findById(parentId);
      if (!parent) {
        throw new Error('NOT FOUND: Parent organization not found');
      }

      if (parent.isPersonal) {
        throw new Error('INVALID DATA: Personal organizations cannot have children');
      }

      // Moving an organization under its own descendant would detach the whole
      // branch from the tree and leave it pointing at itself.
      if ((parent.ancestors ?? []).includes(organizationId)) {
        throw new Error(
          'INVALID DATA: An organization cannot be moved under one of its own descendants'
        );
      }

      await this.assertUserOwns(user, parentId, 'the destination organization');
    }

    await this.assertUserOwns(user, organizationId, 'the organization being moved');

    const ancestors = parent ? [...(parent.ancestors ?? []), parent.id ?? parentId] : [];

    const updated = await this.organizationRepository.update(organizationId, {
      _parentId: parentId,
      ancestors,
    });
    if (!updated) {
      throw new Error('NOT FOUND: Organization not found');
    }

    await this.reindexDescendants(organizationId, ancestors);

    processFileUris(updated, ['avatar']);
    return updated;
  }

  /**
   * Rewrites the ancestor chain of everything below a moved organization.
   *
   * Each descendant keeps the part of its chain that starts at the moved
   * organization — its own position in the branch has not changed — and gets
   * the branch's new prefix in front of it.
   */
  private async reindexDescendants(organizationId: string, ancestors: string[]) {
    const descendants = await this.organizationRepository.findDescendants(organizationId);
    if (descendants.length === 0) {
      return;
    }

    const updates = descendants.map(descendant => {
      const positionInBranch = descendant.ancestors.indexOf(organizationId);
      const belowMovedOrganization =
        positionInBranch === -1 ? [] : descendant.ancestors.slice(positionInBranch + 1);

      return {
        id: descendant.id,
        ancestors: [...ancestors, organizationId, ...belowMovedOrganization],
      };
    });

    await this.organizationRepository.updateAncestorsBulk(updates);
  }

  private async assertUserOwns(
    user: { id: string; role?: string },
    organizationId: string,
    description: string
  ) {
    // A platform administrator answers for every organization, the same way the
    // route guard lets them through membership checks.
    if (user.role === 'ADMIN') {
      return;
    }

    const role = await this.getUserOrgRole(user.id, organizationId);
    if (role !== 'OWNER') {
      throw new Error(`PERMISSION ERROR: You must be an OWNER of ${description} to move it`);
    }
  }

  /** Delete a whole branch through the web API, keeping single-node deletion available
   * for account cleanup and ORBIT's explicitly confirmed, deepest-first plans. */
  async destroyTree(id: string) {
    const organization = await this.organizationRepository.findById(id);
    if (!organization) {
      throw new Error('NOT FOUND: Organization not found');
    }
    if (organization.isPersonal) {
      throw new Error('PERMISSION ERROR: Personal organizations cannot be deleted');
    }

    const descendants = await this.organizationRepository.findDescendants(id);
    const deepestFirst = [...descendants].sort((a, b) => b.ancestors.length - a.ancestors.length);
    for (const descendant of deepestFirst) {
      await this.destroy(descendant.id);
    }
    return this.destroy(id);
  }

  async destroy(id: string, skipPersonalCheck = false) {
    const organization = await this.organizationRepository.findById(id);
    if (!organization) {
      throw new Error('NOT FOUND: Organization not found');
    }

    if ((organization as any).isPersonal && !skipPersonalCheck) {
      throw new Error('PERMISSION ERROR: Personal organizations cannot be deleted');
    }

    await this.pricingRepository.destroyByOrganizationId(id);
    await this.pricingCollectionRepository.destroyByOrganizationId(id);
    await this.entityPermissionRepository.destroyByOrganizationId(id);
    await this.organizationMembershipRepository.destroyByOrganizationId(id);
    await this.organizationInvitationRepository.destroyByOrganizationId(id);
    await this.serviceTreeRepository.deleteByOrganizationId(id);
    const result = await this.organizationRepository.destroy(id);
    if (result) {
      await artifacts().deleteMany({ organizationId: String(id) });
      await catalogs().deleteOne({ _id: String(id) });
    }
    if (!result) {
      throw new Error('NOT FOUND: Organization not found');
    }
    return true;
  }

  async listMembers(organizationId: string, excludeUserId?: string) {
    const organization = await this.organizationRepository.findById(organizationId);
    if (!organization) {
      throw new Error('NOT FOUND: Organization not found');
    }

    const members = await this.organizationMembershipRepository.findByOrganizationId(organizationId);

    if (excludeUserId) {
      return members.filter((m: any) => m._userId !== excludeUserId);
    }

    members.forEach((m: any) => {
      if (m.user?.avatar) {
        processFileUris(m.user, ['avatar']);
      }
    });

    return members;
  }

  async addMember(userId: string, organizationId: string, role: OrgRole) {
    const existing = await this.organizationMembershipRepository.findUserRoleInOrganization(userId, organizationId);
    if (existing) {
      throw new Error('INVALID DATA: User is already a member of this organization');
    }

    // Ownership is never handed out by adding someone: the seat already has a
    // holder, and it changes hands through transferOwnership, which gives it
    // away rather than creating a second one.
    if (role === 'OWNER') {
      throw new Error(
        'INVALID DATA: An organization has a single owner. Hand the organization over to that member instead'
      );
    }

    const membership = await this.organizationMembershipRepository.create({
      _userId: userId,
      _organizationId: organizationId,
      role,
      joinedAt: new Date(),
    });

    // Only the owner and the admins manage the branch, and the owner never
    // arrives this way, so an admin is the only role that reaches the children.
    if (role === 'ADMIN') {
      const childIds = await this.organizationRepository.findChildOrganizationIds(organizationId);
      if (childIds.length > 0) {
        const now = new Date();
        const childMemberships = childIds.map(childId => ({
          _userId: userId,
          _organizationId: childId,
          role,
          joinedAt: now,
        }));
        await this.organizationMembershipRepository.createBulk(childMemberships);
      }
    }

    return membership;
  }

  async addMembersBulk(
    organizationId: string,
    members: AddOrganizationMemberInput[]
  ): Promise<BulkAddOrganizationMembersResult> {
    const organization: any = await this.organizationRepository.findById(organizationId);
    if (!organization) {
      throw new Error('NOT FOUND: Organization not found');
    }

    if (members.some(member => member.role === 'OWNER')) {
      throw new Error(
        'INVALID DATA: An organization has a single owner. Hand the organization over to that member instead'
      );
    }

    const userIds = members.map(member => member.userId);
    const [users, existingRoles] = await Promise.all([
      this.userRepository.findByIds(userIds),
      Promise.all(
        userIds.map(userId => this.organizationMembershipRepository.findUserRoleInOrganization(
          userId,
          organizationId
        ))
      ),
    ]);

    const existingUserIds = new Set(users.map(user => user.id));
    const missingUserIds = userIds.filter(userId => !existingUserIds.has(userId));
    if (missingUserIds.length > 0) {
      throw new Error(`NOT FOUND: Users not found: ${missingUserIds.join(', ')}`);
    }

    const alreadyMemberIds = userIds.filter((_, index) => existingRoles[index] !== null);
    if (alreadyMemberIds.length > 0) {
      throw new Error(`INVALID DATA: Users are already members of this organization: ${alreadyMemberIds.join(', ')}`);
    }

    const now = new Date();
    const memberships = await this.organizationMembershipRepository.createBulkStrict(
      members.map(member => ({
        _userId: member.userId,
        _organizationId: organizationId,
        role: member.role,
        joinedAt: now,
      }))
    );

    const inheritableMembers = members.filter(member => member.role === 'ADMIN');
    if (inheritableMembers.length > 0) {
      const childIds = await this.organizationRepository.findChildOrganizationIds(organizationId);
      if (childIds.length > 0) {
        await this.organizationMembershipRepository.createBulk(
          inheritableMembers.flatMap(member => childIds.map(childId => ({
            _userId: member.userId,
            _organizationId: childId,
            role: member.role,
            joinedAt: now,
          })))
        );
      }
    }

    return {
      created: memberships.length,
      memberships,
    };
  }

  async updateMemberRole(userId: string, organizationId: string, role: OrgRole, reqUser: LeanUser & {orgRole: OrgRole}) {

    // Not even the owner can promote a second one. Ownership moves as a swap, so
    // that the organization is never left with two people able to give it away.
    if (role === 'OWNER') {
      throw new Error(
        'INVALID DATA: An organization has a single owner. Hand the organization over to that member instead'
      );
    }

    const organization: any = await this.organizationRepository.findById(organizationId);
    if (!organization) {
      throw new Error('NOT FOUND: Organization not found');
    }

    const currentMembership: any = await this.organizationMembershipRepository.findByUserAndOrganization(userId, organizationId);
    if (!currentMembership) {
      throw new Error('NOT FOUND: Organization membership not found');
    }

    // The owner is the only one there is, so stepping down is not a role change:
    // it happens by handing the organization to somebody else, which fills the
    // seat in the same breath as it empties it.
    if (currentMembership.role === 'OWNER') {
      throw new Error(
        'INVALID DATA: The owner of an organization cannot be demoted. Hand the organization over to another member instead'
      );
    }

    const updatedMembership = await this.organizationMembershipRepository.updateByUserAndOrganization(
      userId,
      organizationId,
      { role }
    );

    await this.cascadeRoleChange(userId, organizationId, role);

    return updatedMembership;
  }

  /**
   * Hands an organization, and everything under it, to another member.
   *
   * An organization has exactly one owner, so this is a swap rather than a
   * promotion: the recipient takes the seat and the caller steps down to ADMIN,
   * keeping working access to what they used to own instead of being locked out
   * of it. Ownership runs down the tree, so taking over an organization takes
   * over its sub-organizations too, and whoever held one of those seats steps
   * down the same way.
   *
   * This is a first-person action. The caller gives away their own seat, which
   * is why it is their membership that has to be the owner's — a platform
   * administrator has nothing of their own to give here.
   *
   * Nothing in this codebase writes inside a transaction, so this does not
   * either: every membership it touches is remembered as it goes and put back if
   * a later write fails, rather than leaving a branch half handed over.
   */
  async transferOwnership(
    organizationId: string,
    newOwnerUserId: string,
    reqUser: LeanUser & { orgRole?: OrgRole }
  ) {
    const organization: any = await this.organizationRepository.findById(organizationId);
    if (!organization) {
      throw new Error('NOT FOUND: Organization not found');
    }

    if (organization.isPersonal) {
      throw new Error('INVALID DATA: Personal organizations cannot be handed to anyone else');
    }

    if (newOwnerUserId === reqUser.id) {
      throw new Error('INVALID DATA: You already own this organization');
    }

    const currentOwnership: any = await this.organizationMembershipRepository.findByUserAndOrganization(
      reqUser.id,
      organizationId
    );
    if (!currentOwnership || currentOwnership.role !== 'OWNER') {
      throw new Error('PERMISSION ERROR: Only an OWNER of the organization can hand it over');
    }

    const recipientMembership: any = await this.organizationMembershipRepository.findByUserAndOrganization(
      newOwnerUserId,
      organizationId
    );
    if (!recipientMembership) {
      throw new Error('NOT FOUND: The new owner must already be a member of the organization');
    }

    const descendants = await this.organizationRepository.findDescendants(organizationId);
    const branch = [organizationId, ...descendants.map(descendant => descendant.id)];

    // A role of null means the membership did not exist and has to go away
    // again, rather than be set back to something.
    const applied: Array<{ organizationId: string; userId: string; role: OrgRole | null }> = [];

    try {
      for (const branchOrganizationId of branch) {
        await this.stepDownCurrentOwners(branchOrganizationId, newOwnerUserId, applied);
        await this.seatNewOwner(branchOrganizationId, newOwnerUserId, applied);
      }
    } catch (err) {
      await this.undoOwnershipWrites(applied);
      throw err;
    }

    try {
      const orgName = organization.displayName || organization.name || 'an organization';
      await this.notificationService.createNotification({
        userId: newOwnerUserId,
        kind: 'System',
        title: 'You are now an owner',
        message: `@${reqUser.username} handed you ownership of "${orgName}"`,
        data: { organizationId, previousOwnerId: reqUser.id },
      });
    } catch {
      // Telling the new owner is not worth undoing the transfer over
    }

    return this.listMembers(organizationId);
  }

  /**
   * Empties the owner's seat of one organization in the branch, unless the
   * person taking it over is already sitting in it.
   *
   * Every owner it finds steps down, not just one. On data written under the
   * current rule that is a single membership, but an organization carrying two
   * from before it would otherwise keep one of them and come out of the handover
   * exactly as it went in — and neither of the two could be demoted or removed
   * afterwards, since owners no longer can be. Handing such an organization over
   * is what settles it.
   */
  private async stepDownCurrentOwners(
    organizationId: string,
    newOwnerUserId: string,
    applied: Array<{ organizationId: string; userId: string; role: OrgRole | null }>
  ) {
    const outgoing: any[] = await this.organizationMembershipRepository.findOwners(organizationId);

    for (const membership of outgoing) {
      const outgoingUserId = String(membership._userId);
      if (outgoingUserId === newOwnerUserId) continue;

      applied.push({ organizationId, userId: outgoingUserId, role: 'OWNER' });
      await this.organizationMembershipRepository.updateByUserAndOrganization(
        outgoingUserId,
        organizationId,
        { role: 'ADMIN' }
      );
    }
  }

  /**
   * Seats the new owner in one organization of the branch, joining them to it if
   * they were not a member: ownership of a parent carries membership of
   * everything below it.
   */
  private async seatNewOwner(
    organizationId: string,
    newOwnerUserId: string,
    applied: Array<{ organizationId: string; userId: string; role: OrgRole | null }>
  ) {
    const existing: any = await this.organizationMembershipRepository.findExistingMembership(
      newOwnerUserId,
      organizationId
    );
    if (existing?.role === 'OWNER') return;

    applied.push({
      organizationId,
      userId: newOwnerUserId,
      role: existing ? (existing.role as OrgRole) : null,
    });

    if (existing) {
      await this.organizationMembershipRepository.updateByUserAndOrganization(
        newOwnerUserId,
        organizationId,
        { role: 'OWNER' }
      );
    } else {
      await this.organizationMembershipRepository.create({
        _userId: newOwnerUserId,
        _organizationId: organizationId,
        role: 'OWNER',
        joinedAt: new Date(),
      });
    }
  }

  /**
   * Walks a half-finished handover back, most recent write first.
   *
   * A failure here is swallowed on purpose: the error that started the rollback
   * is the one worth reporting, and throwing a second one would only hide it.
   */
  private async undoOwnershipWrites(
    applied: Array<{ organizationId: string; userId: string; role: OrgRole | null }>
  ) {
    for (const write of [...applied].reverse()) {
      try {
        if (write.role === null) {
          await this.organizationMembershipRepository.destroyByUserAndOrganization(
            write.userId,
            write.organizationId
          );
        } else {
          await this.organizationMembershipRepository.updateByUserAndOrganization(
            write.userId,
            write.organizationId,
            { role: write.role }
          );
        }
      } catch {
        // Nothing better to do than carry on undoing the rest
      }
    }
  }

  async removeMember(userId: string, organizationId: string, reqUser?: LeanUser & {orgRole: OrgRole}) {
    const membership: any = await this.organizationMembershipRepository.findByUserAndOrganization(userId, organizationId);
    if (!membership) {
      throw new Error('NOT FOUND: Organization membership not found');
    }

    // Removing the only owner would leave an organization nobody can give away.
    if (membership.role === 'OWNER') {
      throw new Error(
        'PERMISSION ERROR: The owner cannot be removed from the organization. Hand it over to another member first'
      );
    }

    const result = await this.organizationMembershipRepository.destroyByUserAndOrganization(userId, organizationId);
    if (!result) {
      throw new Error('NOT FOUND: Organization membership not found');
    }

    const childIds = await this.organizationRepository.findChildOrganizationIds(organizationId);
    if (childIds.length > 0) {
      for (const childId of childIds) {
        await this.organizationMembershipRepository.destroyByUserAndOrganization(userId, childId);
      }
    }

    return true;
  }

  /**
   * The role `userId` acts with when handing out invitations to an organization,
   * as the route guard works it out: an owner's for a platform administrator
   * (member or not), otherwise their own, direct or inherited. A deleted account
   * has none, even where it left a membership behind in a sub-organization.
   */
  private async invitingRoleOf(userId: string, organizationId: string): Promise<OrgRole | null> {
    const user: any = await this.userRepository.findById(userId);
    if (!user) return null;
    if (user.role === 'ADMIN') return 'OWNER';
    return this.organizationMembershipRepository.findUserRoleInOrganization(userId, organizationId);
  }

  /**
   * Checks the role an invitation asks for and that its creator may give it.
   * `grantorRole` is the creator's role as the request resolved it (API key
   * scopes included); without it, it is read from their membership.
   */
  private async invitationRoleFor(
    organizationId: string,
    userId: string,
    requested: unknown,
    grantorRole?: OrgRole | null
  ): Promise<InvitationRole> {
    const role = parseInvitationRole(requested);
    const grantor = grantorRole !== undefined ? grantorRole : await this.invitingRoleOf(userId, organizationId);
    if (!canGrantInvitationRole(grantor, role)) {
      throw new Error(`PERMISSION ERROR: You cannot invite people to this organization as ${role}`);
    }
    return role;
  }

  /**
   * An invitation, whatever its role, only works while its creator could create
   * it today: demoting them to MEMBER, removing them or deleting their account
   * suspends it, and it works again if they get the role back. Whoever already
   * joined with it is not affected. One that names no creator never works.
   *
   * `creatorRoles` remembers the role of each creator, for a whole listing.
   */
  private async isInvitationSuspended(
    invitation: any,
    organizationId: string,
    creatorRoles: Map<string, Promise<OrgRole | null>> = new Map()
  ): Promise<boolean> {
    const creatorId = invitation.createdBy?.toString();
    if (!creatorId) return true;
    if (!creatorRoles.has(creatorId)) creatorRoles.set(creatorId, this.invitingRoleOf(creatorId, organizationId));
    return !canGrantInvitationRole(await creatorRoles.get(creatorId)!, invitationRoleOf(invitation));
  }

  async createInvitation(
    organizationId: string,
    userId: string,
    options?: { expiresInDays?: number; maxUses?: number; role?: unknown; grantorRole?: OrgRole | null }
  ) {
    const role = await this.invitationRoleFor(organizationId, userId, options?.role, options?.grantorRole);
    const code = crypto.randomBytes(5).toString('hex');
    const expiresInDays = options?.expiresInDays ?? 7;
    const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);

    const invitation = await this.organizationInvitationRepository.create({
      _organizationId: organizationId,
      code,
      createdBy: userId,
      role,
      expiresAt,
      maxUses: options?.maxUses ?? null,
      useCount: 0,
    });

    try {
      const org = await this.organizationRepository.findById(organizationId);
      const orgName = org?.displayName || org?.name || 'an organization';
      await this.notificationService.createNotification({
        userId,
        kind: 'System',
        title: 'Invitation link created',
        message: role === 'ADMIN'
          ? `You created an invitation link for "${orgName}" that makes whoever uses it an admin`
          : `You created an invitation link for "${orgName}"`,
        data: { organizationId, code, invitationId: String(invitation._id), role },
      });
    } catch {
      // Notification creation should not fail the invitation
    }

    return { ...invitation, role, suspended: false };
  }

  /**
   * The invitations of an organization. `viewerRole` is the caller's role as the
   * request resolved it: whoever may not create ADMIN invitations (a member, a
   * VIEW key) never gets their codes, which would make anyone holding them an
   * admin. Without it (ORBIT, which checks managers itself) every one is listed.
   */
  async listInvitations(organizationId: string, viewerRole?: OrgRole | null) {
    const stored: any[] = await this.organizationInvitationRepository.findByOrganizationId(organizationId);
    const invitations = viewerRole === undefined || canGrantInvitationRole(viewerRole, 'ADMIN')
      ? stored
      : stored.filter(invitation => invitationRoleOf(invitation) === 'MEMBER');
    const creatorRoles = new Map<string, Promise<OrgRole | null>>();
    return Promise.all(
      invitations.map(async invitation => ({
        ...invitation,
        role: invitationRoleOf(invitation),
        suspended: await this.isInvitationSuspended(invitation, organizationId, creatorRoles),
      }))
    );
  }

  /**
   * Revokes an invitation of the organization. An invitation of another organization
   * answers like a missing one: permissions are checked on the organization in the URL.
   */
  async revokeInvitation(organizationId: string, invitationId: string) {
    const result = await this.organizationInvitationRepository.destroyInOrganization(organizationId, invitationId);
    if (!result) {
      throw new Error('NOT FOUND: Invitation not found');
    }
    return true;
  }

  async previewInvitation(code: string) {
    const invitation: any = await this.organizationInvitationRepository.findByCode(code);
    if (!invitation) {
      throw new Error('NOT FOUND: Invitation not found');
    }

    if (invitation.expiresAt && new Date(invitation.expiresAt as any) < new Date()) {
      throw new Error('NOT FOUND: Invitation expired');
    }

    if (invitation.maxUses !== null && invitation.useCount >= invitation.maxUses) {
      throw new Error('NOT FOUND: Invitation has reached the maximum number of uses');
    }

    const organizationId = invitation._organizationId?.toString();
    const organization = await this.organizationRepository.findById(organizationId);
    if (!organization) {
      throw new Error('NOT FOUND: Organization not found');
    }

    if (await this.isInvitationSuspended(invitation, organizationId)) {
      throw new Error('NOT FOUND: Invitation is no longer valid');
    }

    return { invitation: { ...invitation, role: invitationRoleOf(invitation) }, organization };
  }

  async joinViaInvitation(code: string, userId: string) {
    const { invitation, organization } = await this.previewInvitation(code);

    // addMember refuses someone already in the organization and carries an
    // ADMIN down to the sub-organizations, as adding one by hand does.
    await this.addMember(userId, invitation._organizationId?.toString(), invitation.role);

    await this.organizationInvitationRepository.incrementUseCount(invitation.id ?? invitation._id?.toString());

    return organization;
  }

  async inviteUsersToOrganization(
    organizationId: string,
    invitedUserIds: string[],
    invitedBy: string,
    options?: { role?: unknown; grantorRole?: OrgRole | null }
  ) {
    const role = await this.invitationRoleFor(organizationId, invitedBy, options?.role, options?.grantorRole);
    // Create invitation with maxUses = number of invited users
    const code = crypto.randomBytes(5).toString('hex');
    const expiresInDays = 7;
    const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);

    const invitation = await this.organizationInvitationRepository.create({
      _organizationId: organizationId,
      code,
      createdBy: invitedBy,
      role,
      expiresAt,
      maxUses: invitedUserIds.length,
      useCount: 0,
    });

    // Get organization name for notifications
    const org = await this.organizationRepository.findById(organizationId);
    const orgName = org?.displayName || org?.name || 'an organization';

    // Get inviter name
    const inviter = await this.userRepository.findById(invitedBy);
    const inviterName = inviter ? `${inviter.firstName} ${inviter.lastName}` : 'Someone';

    // Create notification for each invited user
    for (const userId of invitedUserIds) {
      try {
        await this.notificationService.createNotification({
          userId,
          kind: 'OrganizationInvitation',
          title: `You've been invited to join ${orgName}`,
          message: role === 'ADMIN'
            ? `${inviterName} has invited you to join "${orgName}" as an admin. Click to accept the invitation.`
            : `${inviterName} has invited you to join "${orgName}". Click to accept the invitation.`,
          data: {
            invitationCode: code,
            role,
            organizationId,
            organizationName: orgName,
            invitedBy: inviterName,
            invitedById: invitedBy,
          },
        });
      } catch {
        // Notification creation should not fail the invitation process
      }
    }

    return { ...invitation, role, suspended: false };
  }
}

export default OrganizationService;
