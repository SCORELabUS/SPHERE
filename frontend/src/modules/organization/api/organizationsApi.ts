import { useCallback } from 'react';
import { useAuth } from '../../auth/hooks/useAuth';
import {
  BulkSetPermissionsPayload,
  BulkSetPermissionsResult,
  EntityPermission,
  EntityType,
  SetPermissionPayload,
} from '../types/permissions';

export const ORGS_BASE_PATH = import.meta.env.VITE_API_URL + '/orgs';

export type PublicOrganizationsResponse = {
  items: Organization[];
  total: number;
};

export type OrgRole = 'OWNER' | 'ADMIN' | 'MEMBER';

export interface Organization {
  id: string;
  name: string;
  displayName: string;
  description: string | null;
  avatar: string | null;
  avatarBgColor?: string;
  avatarFgColor?: string;
  isPersonal: boolean;
  servicesPublic?: boolean;
  visibility?: 'public' | 'unlisted' | 'private';
  _parentId: string | null;
  ancestors: string[];
  role?: OrgRole;
  subOrganizations?: Organization[];
  createdAt?: string;
}

/** One organization of a branch, as returned flat by the hierarchy endpoint. */
export interface OrgHierarchyNode {
  id: string;
  name: string;
  displayName: string;
  avatar: string | null;
  isPersonal: boolean;
  _parentId: string | null;
  /** Whether the viewer may open this organization. */
  hasAccess: boolean;
}

export interface OrgMemberWithUser {
  id: string;
  role: OrgRole;
  joinedAt: string;
  user: {
    id: string;
    username: string;
    email: string;
    avatar: string | null;
    avatarBgColor?: string;
    avatarFgColor?: string;
  };
}

/** The roles an invitation can give: never OWNER, whose seat only changes hands through a transfer. */
export type InvitationRole = 'MEMBER' | 'ADMIN';

export interface OrganizationInvitation {
  id: string;
  code: string;
  createdBy: string;
  /** Missing in answers from servers before invitations carried a role: MEMBER. */
  role?: InvitationRole;
  /** Its creator no longer manages the organization, so nobody can join with it (listings only). */
  suspended?: boolean;
  expiresAt: string | null;
  maxUses: number | null;
  useCount: number;
}

export interface OrgPricing {
  canMove?: boolean;
  id: string;
  /** The pricing's identity, shared by all its versions. */
  pricingId?: string;
  name: string;
  slug: string;
  version: string;
  createdAt: string;
  currency: string;
  private: boolean;
  organization: { id: string; name: string; displayName: string; avatar: string };
  collection: { id: string; name: string; slug: string } | null;
  analytics: {
    configurationSpaceSize: number;
    minSubscriptionPrice: number;
    maxSubscriptionPrice: number;
    numberOfPlans?: number;
    numberOfAddOns?: number;
  };
}

export interface OrgCollection {
  id: string;
  name: string;
  slug: string;
  numberOfPricings: number;
  organization: { id: string; name: string; displayName: string; avatar: string };
}

export async function getPublicOrganizations(
  params: { q?: string; limit?: number; offset?: number } = {},
  signal?: AbortSignal
): Promise<PublicOrganizationsResponse> {
  const query = new URLSearchParams();
  if (params.q) query.set('q', params.q);
  if (params.limit !== undefined) query.set('limit', String(params.limit));
  if (params.offset !== undefined) query.set('offset', String(params.offset));

  // `no-cache` makes the browser revalidate, so a changed avatar shows up
  // without a hard reload.
  const response = await fetch(`${ORGS_BASE_PATH}/public?${query.toString()}`, {
    signal,
    cache: 'no-cache',
  });
  if (!response.ok) throw new Error('Failed to fetch public organizations');
  return response.json();
}

function extractErrorMessage(response: Response, body: any, fallback: string): string {
  if (typeof body?.error === 'string' && body.error) return body.error;
  if (response.status >= 400 && response.status < 500 && Array.isArray(body?.errors) && body.errors.length > 0) {
    return body.errors.map((e: any) => e.msg).filter(Boolean).join(' ');
  }
  return fallback;
}

export function useOrganizationsApi() {
  const { fetchWithInterceptor, authUser } = useAuth();
  const token = authUser?.token;

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };

  const getMyOrganizations = useCallback(async (params?: { limit?: number; offset?: number }): Promise<Organization[] | { items: Organization[]; total: number }> => {
    const qs = new URLSearchParams();
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.offset !== undefined) qs.set('offset', String(params.offset));
    const query = qs.toString();
    const response = await fetchWithInterceptor(`${import.meta.env.VITE_API_URL}/users/me/orgs${query ? `?${query}` : ''}`, {
      method: 'GET',
      headers,
    });
    if (!response.ok) throw new Error('Failed to fetch organizations');
    return response.json();
  }, [fetchWithInterceptor, token]);

  const getOrganization = useCallback(async (orgId: string): Promise<Organization> => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}`, {
      method: 'GET',
      headers,
    });
    if (!response.ok) throw new Error('Organization not found');
    return response.json();
  }, [fetchWithInterceptor, token]);

  const createOrganization = useCallback(async (payload: {
    name: string;
    displayName: string;
    description?: string;
    isPersonal?: boolean;
    _parentId?: string;
  }) => {
    const response = await fetchWithInterceptor(ORGS_BASE_PATH, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(extractErrorMessage(response, body, 'Failed to create organization'));
    return body as Organization;
  }, [fetchWithInterceptor, token]);

  const updateOrganization = useCallback(async (orgId: string, payload: {
    displayName?: string;
    description?: string | null;
    avatar?: string | null;
    servicesPublic?: boolean;
    visibility?: 'public' | 'unlisted' | 'private';
  }) => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(payload),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(extractErrorMessage(response, body, 'Failed to update organization'));
    return body as Organization;
  }, [fetchWithInterceptor, token]);

  /**
   * Uploads a new image for the organization.
   *
   * Sent as multipart form data, so `Content-Type` is deliberately left off:
   * the browser has to set it itself to add the multipart boundary, and naming
   * it here would produce a body the server cannot parse.
   */
  const uploadOrgAvatar = useCallback(async (
    orgId: string,
    file: File,
    colors?: { avatarBgColor?: string; avatarFgColor?: string }
  ) => {
    const body = new FormData();
    body.append('avatar', file);
    if (colors?.avatarBgColor) body.append('avatarBgColor', colors.avatarBgColor);
    if (colors?.avatarFgColor) body.append('avatarFgColor', colors.avatarFgColor);

    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}/avatar`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(extractErrorMessage(response, payload, 'Failed to upload image'));
    return payload as Organization;
  }, [fetchWithInterceptor, token]);

  /**
   * Picks a predefined avatar and the colours it is drawn in. An empty
   * `avatarPath` falls back to the organization's initials.
   */
  const updateOrgAvatarColors = useCallback(async (orgId: string, payload: {
    avatarPath: string;
    avatarBgColor: string;
    avatarFgColor: string;
  }) => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}/avatar-colors`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(payload),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(extractErrorMessage(response, body, 'Failed to save the avatar'));
    return body as Organization;
  }, [fetchWithInterceptor, token]);

  /** Clears the image and its colours, leaving the initials placeholder. */
  const removeOrgAvatar = useCallback(async (orgId: string) => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}/avatar`, {
      method: 'DELETE',
      headers,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(extractErrorMessage(response, body, 'Failed to remove image'));
    return body as Organization;
  }, [fetchWithInterceptor, token]);

  /**
   * Re-parents an organization: `parentId` names its new parent, or is null to
   * move it out to the root of the tree.
   */
  const moveOrganization = useCallback(async (orgId: string, parentId: string | null) => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}/parent`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ parentId }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(extractErrorMessage(response, body, 'Failed to move organization'));
    return body as Organization;
  }, [fetchWithInterceptor, token]);

  const deleteOrganization = useCallback(async (orgId: string) => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}`, {
      method: 'DELETE',
      headers,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? 'Failed to delete organization');
    return body;
  }, [fetchWithInterceptor, token]);

  const getOrgMembers = useCallback(async (orgId: string): Promise<OrgMemberWithUser[]> => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}/members`, {
      method: 'GET',
      headers,
    });
    if (!response.ok) throw new Error('Failed to fetch members');
    return response.json();
  }, [fetchWithInterceptor, token]);

  const addMember = useCallback(async (orgId: string, userId: string, role: OrgRole) => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}/members`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ userId, role }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? 'Failed to add member');
    return body;
  }, [fetchWithInterceptor, token]);

  const updateMemberRole = useCallback(async (orgId: string, userId: string, role: OrgRole) => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}/members/${userId}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ role }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? 'Failed to update member role');
    return body;
  }, [fetchWithInterceptor, token]);

  const transferOwnership = useCallback(async (orgId: string, userId: string): Promise<OrgMemberWithUser[]> => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}/owner`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ userId }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(extractErrorMessage(response, body, 'Failed to transfer ownership'));
    return body as OrgMemberWithUser[];
  }, [fetchWithInterceptor, token]);

  const removeMember = useCallback(async (orgId: string, userId: string) => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}/members/${userId}`, {
      method: 'DELETE',
      headers,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? 'Failed to remove member');
    return body;
  }, [fetchWithInterceptor, token]);

  const listInvitations = useCallback(async (orgId: string): Promise<OrganizationInvitation[]> => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}/invitations`, {
      method: 'GET',
      headers,
    });
    if (!response.ok) throw new Error('Failed to fetch invitations');
    return response.json();
  }, [fetchWithInterceptor, token]);

  const createInvitation = useCallback(async (
    orgId: string,
    options?: { expiresInDays?: number; maxUses?: number; role?: InvitationRole }
  ) => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}/invitations`, {
      method: 'POST',
      headers,
      body: JSON.stringify(options ?? {}),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? 'Failed to create invitation');
    return body as OrganizationInvitation;
  }, [fetchWithInterceptor, token]);

  const revokeInvitation = useCallback(async (orgId: string, invitationId: string) => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}/invitations/${invitationId}`, {
      method: 'DELETE',
      headers,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? 'Failed to revoke invitation');
    return body;
  }, [fetchWithInterceptor, token]);

  const previewInvitation = useCallback(async (code: string) => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/invitations/preview/${code}`, {
      method: 'GET',
      headers,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? 'Invitation not found or expired');
    return body as { invitation: OrganizationInvitation; organization: Organization };
  }, [fetchWithInterceptor, token]);

  const joinViaInvitation = useCallback(async (code: string) => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/join/${code}`, {
      method: 'POST',
      headers,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? 'Failed to join organization');
    return body as Organization;
  }, [fetchWithInterceptor, token]);

  const lookupUserByUsername = useCallback(async (username: string) => {
    const response = await fetchWithInterceptor(`${import.meta.env.VITE_API_URL}/users/${username}`, {
      method: 'GET',
      headers,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? 'User not found');
    return body;
  }, [fetchWithInterceptor, token]);

  /**
   * The organization's whole branch, flat, in one request. Visitors may ask for
   * it too, so the token is left to the interceptor, which only sends one when
   * there is a session.
   */
  const getOrgHierarchy = useCallback(async (orgId: string): Promise<OrgHierarchyNode[]> => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}/hierarchy`, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
    });
    if (!response.ok) throw new Error('Failed to fetch organization hierarchy');
    return response.json();
  }, [fetchWithInterceptor, token]);

  const getOrgChildren = useCallback(async (orgId: string): Promise<Organization[]> => {
    const org = await getOrganization(orgId);
    const children = await Promise.all(
      (org as any).subOrganizations?.map((child: any) => getOrganization(child.id ?? child._id)) ?? []
    );
    return children;
  }, [getOrganization]);

  const getOrgPricings = useCallback(async (orgId: string, filters?: Record<string, string>, signal?: AbortSignal): Promise<{ pricings: OrgPricing[]; total: number }> => {
    const params = new URLSearchParams();
    if (filters) {
      Object.entries(filters).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') params.set(k, v);
      });
    }
    const response = await fetchWithInterceptor(`${import.meta.env.VITE_API_URL}/pricings/${orgId}?${params.toString()}`, {
      method: 'GET',
      headers,
      signal,
    });
    if (!response.ok) throw new Error('Failed to fetch organization pricings');
    const data = await response.json();
    return { pricings: data.pricings ?? [], total: data.total ?? 0 };
  }, [fetchWithInterceptor, token]);

  const getOrgCollections = useCallback(async (orgId: string, filters?: Record<string, string>): Promise<{ collections: OrgCollection[]; total: number }> => {
    const params = new URLSearchParams();
    if (filters) {
      Object.entries(filters).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') params.set(k, v);
      });
    }
    const qs = params.toString();
    const response = await fetchWithInterceptor(`${import.meta.env.VITE_API_URL}/collections/${orgId}${qs ? `?${qs}` : ''}`, {
      method: 'GET',
      headers,
    });
    if (!response.ok) throw new Error('Failed to fetch organization collections');
    const data = await response.json();
    return { collections: data.collections ?? [], total: data.total ?? 0 };
  }, [fetchWithInterceptor, token]);

  /*
   * The organization as one of its members gets it, for its owners and admins
   * (`/orgs/:orgId/member-views/:userId/...`): the same listings, answered as that member.
   */
  const memberViewUrl = (orgId: string, userId: string, part: string, filters?: Record<string, string>) => {
    const params = new URLSearchParams();
    Object.entries(filters ?? {}).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') params.set(k, v);
    });
    const qs = params.toString();
    return `${ORGS_BASE_PATH}/${orgId}/member-views/${encodeURIComponent(userId)}/${part}${qs ? `?${qs}` : ''}`;
  };

  const getMemberViewPricings = useCallback(async (orgId: string, userId: string, filters?: Record<string, string>, signal?: AbortSignal): Promise<{ pricings: OrgPricing[]; total: number }> => {
    const response = await fetchWithInterceptor(memberViewUrl(orgId, userId, 'pricings', filters), { method: 'GET', signal });
    if (!response.ok) throw new Error('Failed to fetch the pricings this member sees');
    const data = await response.json();
    return { pricings: data.pricings ?? [], total: data.total ?? 0 };
  }, [fetchWithInterceptor]);

  const getMemberViewCollections = useCallback(async (orgId: string, userId: string, filters?: Record<string, string>): Promise<{ collections: OrgCollection[]; total: number }> => {
    const response = await fetchWithInterceptor(memberViewUrl(orgId, userId, 'collections', filters), { method: 'GET' });
    if (!response.ok) throw new Error('Failed to fetch the collections this member sees');
    const data = await response.json();
    return { collections: data.collections ?? [], total: data.total ?? 0 };
  }, [fetchWithInterceptor]);

  const getMemberViewHierarchy = useCallback(async (orgId: string, userId: string): Promise<OrgHierarchyNode[]> => {
    const response = await fetchWithInterceptor(memberViewUrl(orgId, userId, 'hierarchy'), { method: 'GET' });
    if (!response.ok) throw new Error('Failed to fetch the hierarchy this member sees');
    return response.json();
  }, [fetchWithInterceptor]);

  const getOrgPermissions = useCallback(async (orgId: string, entityType?: EntityType): Promise<EntityPermission[]> => {
    const url = entityType
      ? `${ORGS_BASE_PATH}/${orgId}/permissions?entityType=${entityType}`
      : `${ORGS_BASE_PATH}/${orgId}/permissions`;
    const response = await fetchWithInterceptor(url, {
      method: 'GET',
      headers,
    });
    if (!response.ok) throw new Error('Failed to fetch permissions');
    return response.json();
  }, [fetchWithInterceptor, token]);

  const setOrgPermission = useCallback(async (orgId: string, payload: SetPermissionPayload): Promise<EntityPermission> => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}/permissions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? 'Failed to set permission');
    return body as EntityPermission;
  }, [fetchWithInterceptor, token]);

  const setOrgPermissionsBulk = useCallback(async (
    orgId: string,
    payload: BulkSetPermissionsPayload
  ): Promise<BulkSetPermissionsResult> => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}/permissions`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(payload),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? 'Failed to save permission changes');
    return body as BulkSetPermissionsResult;
  }, [fetchWithInterceptor, token]);

  const removeOrgPermission = useCallback(async (orgId: string, permissionId: string): Promise<void> => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}/permissions/${permissionId}`, {
      method: 'DELETE',
      headers,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? 'Failed to remove permission');
  }, [fetchWithInterceptor, token]);

  const USERS_BASE_PATH = import.meta.env.VITE_API_URL + '/users';

  const getUserAccessiblePricings = useCallback(async (limit = 500): Promise<{ pricings: Array<{ name: string; permissions: { GET: boolean }; organization: { id: string; role: string } }>; total: number }> => {
    const response = await fetchWithInterceptor(`${USERS_BASE_PATH}/me/pricings?limit=${limit}`, {
      method: 'GET',
      headers,
    });
    if (!response.ok) throw new Error('Failed to fetch accessible pricings');
    return response.json();
  }, [fetchWithInterceptor, token]);

  const getUserAccessibleCollections = useCallback(async (limit = 500): Promise<{ collections: Array<{ name: string; permissions: { GET: boolean }; organization: { id: string; role: string } }>; total: number }> => {
    const response = await fetchWithInterceptor(`${USERS_BASE_PATH}/me/collections?limit=${limit}`, {
      method: 'GET',
      headers,
    });
    if (!response.ok) throw new Error('Failed to fetch accessible collections');
    return response.json();
  }, [fetchWithInterceptor, token]);

  const inviteUsers = useCallback(async (
    orgId: string,
    userIds: string[],
    role: InvitationRole = 'MEMBER'
  ): Promise<OrganizationInvitation> => {
    const response = await fetchWithInterceptor(`${ORGS_BASE_PATH}/${orgId}/invitations/invite-users`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ userIds, role }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? 'Failed to invite users');
    return body as OrganizationInvitation;
  }, [fetchWithInterceptor, token]);

  return {
    getMyOrganizations,
    getOrganization,
    createOrganization,
    updateOrganization,
    uploadOrgAvatar,
    updateOrgAvatarColors,
    removeOrgAvatar,
    moveOrganization,
    deleteOrganization,
    getOrgMembers,
    addMember,
    updateMemberRole,
    transferOwnership,
    removeMember,
    listInvitations,
    createInvitation,
    revokeInvitation,
    previewInvitation,
    joinViaInvitation,
    lookupUserByUsername,
    getOrgHierarchy,
    getOrgChildren,
    getOrgPricings,
    getOrgCollections,
    getMemberViewPricings,
    getMemberViewCollections,
    getMemberViewHierarchy,
    getOrgPermissions,
    setOrgPermission,
    setOrgPermissionsBulk,
    removeOrgPermission,
    getUserAccessiblePricings,
    getUserAccessibleCollections,
    inviteUsers,
    getPublicOrganization,
    getPublicOrgMembers,
  };
}

const BASE_URL = import.meta.env.VITE_API_URL;

export async function getPublicOrganization(orgId: string): Promise<Organization> {
  const response = await fetch(`${BASE_URL}/orgs/${orgId}`);
  if (!response.ok) throw new Error('Organization not found');
  return response.json();
}

export async function getPublicOrgMembers(orgId: string): Promise<OrgMemberWithUser[]> {
  const response = await fetch(`${BASE_URL}/orgs/${orgId}/members`);
  if (!response.ok) throw new Error('Failed to fetch members');
  return response.json();
}

/** The branch as a signed-out visitor gets it: no node is open to them as a member. */
export async function getPublicOrgHierarchy(orgId: string): Promise<OrgHierarchyNode[]> {
  const response = await fetch(`${BASE_URL}/orgs/${orgId}/hierarchy`);
  if (!response.ok) throw new Error('Failed to fetch organization hierarchy');
  return response.json();
}
