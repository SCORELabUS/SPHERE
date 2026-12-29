import { INVITATION_ROLES, type InvitationRole } from '../types/database/OrganizationInvitation';
import type { OrgRole } from '../types/models/Organization';

const ROLE_RANK: Record<OrgRole, number> = { MEMBER: 1, ADMIN: 2, OWNER: 3 };

/**
 * The role an invitation request asks for: MEMBER when it names none. OWNER is
 * refused like any unknown value, since an organization has a single owner.
 */
export function parseInvitationRole(value: unknown): InvitationRole {
  if (value === undefined || value === null) return 'MEMBER';
  if (value === 'OWNER') {
    throw new Error(
      'INVALID DATA: An invitation cannot make anyone the owner. Hand the organization over to a member instead'
    );
  }
  if (typeof value !== 'string' || !(INVITATION_ROLES as readonly string[]).includes(value)) {
    throw new Error(`INVALID DATA: role must be one of ${INVITATION_ROLES.join(', ')}`);
  }
  return value as InvitationRole;
}

/** The role an invitation gives; those stored before roles existed give MEMBER. */
export function invitationRoleOf(invitation: { role?: unknown } | null | undefined): InvitationRole {
  return invitation?.role === 'ADMIN' ? 'ADMIN' : 'MEMBER';
}

/**
 * Whether someone with `grantor` in the organization may hand out `role` by
 * invitation: only its OWNER and ADMINs invite, and never above their own role.
 */
export function canGrantInvitationRole(grantor: OrgRole | null | undefined, role: InvitationRole): boolean {
  if (!grantor) return false;
  return ROLE_RANK[grantor] >= ROLE_RANK.ADMIN && ROLE_RANK[grantor] >= ROLE_RANK[role];
}
