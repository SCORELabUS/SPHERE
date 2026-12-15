import { canMaintain } from './rules';
import container from '../../config/container';
import { PermissionEngine } from '../../policies/PermissionEngine';
import { canReadOrganization, canReadArtifactParents } from '../../policies/organizationVisibility';
import type { LeanUser } from '../../types/models/User';
import type { PermissionType } from '../../types/models/EntityPermission';
import { Artifact, check } from './model';

export const missing = 'NOT FOUND: Artifact unavailable';
export const denied = 'PERMISSION ERROR: Action not allowed';
export const permissions = () => container.resolve('permissionService');

// A listing may contain many versions in the same organization and collection.
// Cache only inside this request, never across users or permission changes.
export function listingAccess(user?: LeanUser, plainMemberOf?: string) {
  const organizations = new Map<string, ReturnType<typeof audience>>();
  const collections = new Map<string, Promise<{ slug: string } | null>>();
  async function audience(org: string) {
    if (org !== plainMemberOf && !(await canReadOrganization(org, user))) return null;
    const service = permissions();
    const access = await service.actingAccess(user, org);
    if ((user as any)?.apiKey && (!access.reachable || !access.role)) return null;
    const batch =
      user && access.role
        ? await service.buildBatchContext(user.id, org, access.role, access.isGlobalAdmin)
        : undefined;
    return { access, batch };
  }
  async function collection(org: string, key: string) {
    const ref = await container.resolve('pricingCollectionService').findRef(key);
    if (!ref || ref.organizationId !== org || !(await permissions().canViewCollection(user, ref)))
      return null;
    return ref;
  }
  return async (a: Artifact) => {
    const org = a.organizationId;
    if (!organizations.has(org)) organizations.set(org, audience(org));
    const viewer = await organizations.get(org);
    if (!viewer) return null;
    const { access, batch } = viewer;
    let collectionSlug: string | undefined;
    if (a.collectionId) {
      const key = org + ':' + a.collectionId;
      if (!collections.has(key)) collections.set(key, collection(org, a.collectionId));
      const parent = await collections.get(key);
      if (!parent) return null;
      collectionSlug = parent.slug;
    }
    const read = new PermissionEngine().evaluate({
      userId: user?.id ?? '',
      organizationId: org,
      userOrgRole: access.role,
      isGlobalAdmin: access.isGlobalAdmin,
      entityType: a.kind,
      entitySlug: a.slug,
      action: 'GET',
      isPrivate: true,
      collectionSlug,
      entityPermissions: user && access.role ? a.grants[user.id] : undefined,
      collectionPermissions: collectionSlug
        ? batch?.entityPermissions.get('collection:' + collectionSlug)
        : undefined,
    }).allowed;
    return { read, access, batch, collectionSlug };
  };
}
type Viewer = NonNullable<Awaited<ReturnType<ReturnType<typeof listingAccess>>>>;

export function writeChecks(
  a: Artifact,
  user: LeanUser | undefined,
  viewer: Viewer,
  write: boolean
) {
  const org = a.organizationId;
  const { access, batch, collectionSlug } = viewer;
  const admin = access.isGlobalAdmin || access.role === 'OWNER' || access.role === 'ADMIN';
  const member = user && access.role ? user : undefined;

  const allowed = (action: Exclude<PermissionType, 'GET'>, direct = false) =>
    Boolean(
      write &&
      new PermissionEngine().evaluate({
        userId: user?.id ?? '',
        organizationId: org,
        userOrgRole: access.role,
        isGlobalAdmin: access.isGlobalAdmin,
        entityType: a.kind,
        entitySlug: a.slug,
        action,
        isPrivate: a.versions.some(v => v.private),
        entityPermissions: member ? a.grants[member.id] : undefined,
        collectionSlug,
        collectionPermissions: collectionSlug
          ? batch?.entityPermissions.get('collection:' + collectionSlug)
          : undefined,
        requireDirectPricingPut: direct,
      }).allowed
    );

  return { allowed, admin };
}

export async function authorize(a: Artifact, user?: LeanUser) {
  const org = a.organizationId;
  const viewer = await listingAccess(user)(a);
  if (!viewer) return null;
  const { read } = viewer;
  const write = user ? await permissions().putContext(user, org) : null;
  const { allowed, admin } = writeChecks(a, user, viewer, !!write);
  return {
    read,
    edit: allowed('PUT'),
    direct: allowed('PUT', true),
    publish: await canMaintain(
      a.versions.some(v => v.private),
      read,
      () => allowed('CREATE')
    ),
    remove: allowed('DELETE'),
    admin: admin && !!write,
  };
}
export async function canCreate(user: LeanUser, org: string, kind: Artifact['kind']) {
  const ctx = await permissions().putContext(user, org);
  check(
    ctx &&
      (await canReadArtifactParents(org, null, user)) &&
      new PermissionEngine().evaluate({
        ...ctx,
        entityType: kind,
        action: 'CREATE',
        orgPermissions: ctx.batch.orgPermissions.get('pricing'),
      }).allowed,
    denied
  );
}
export async function requireCollection(user: LeanUser, org: string, collectionId: string) {
  const ref = await container.resolve<any>('pricingCollectionService').findRef(collectionId);
  check(
    ref &&
      ref.organizationId === org &&
      (await permissions().canViewCollection(user, ref)) &&
      (await permissions().checkCollectionPut(user, org, ref.slug)).allowed,
    denied
  );
}
