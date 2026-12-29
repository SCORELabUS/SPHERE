import type { InvitationRole, OrganizationInvitation } from '../api/organizationsApi';

/**
 * The roles an invitation can give, in the order the dialog offers them. The
 * owner's seat only changes hands through a transfer, so OWNER is never one.
 */
export const INVITATION_ROLES: readonly InvitationRole[] = ['MEMBER', 'ADMIN'];

/** What each role lets whoever accepts the invitation do, for the dialog. */
export const INVITATION_ROLE_HINTS: Record<InvitationRole, string> = {
  MEMBER: 'Sees the organization and what is shared with its members.',
  ADMIN: 'Manages members, invitations, pricings and settings, also in its sub-organizations.',
};

/** The role an invitation gives; those created before roles existed give MEMBER. */
export function invitationRoleOf(invitation: Pick<OrganizationInvitation, 'role'> | null | undefined): InvitationRole {
  return invitation?.role === 'ADMIN' ? 'ADMIN' : 'MEMBER';
}

/** Who may create invitations giving `role`: the owner and the admins, never above their own role. */
export function canInviteAs(viewerRole: string | null | undefined, role: InvitationRole): boolean {
  if (viewerRole !== 'OWNER' && viewerRole !== 'ADMIN') return false;
  return role === 'MEMBER' || role === 'ADMIN';
}

export type InvitationStatus = 'active' | 'expired' | 'used-up' | 'suspended';

/**
 * Whether an invitation can still be accepted, and why not. A suspended one
 * (shown as Disabled), of either role, was created by someone who no longer
 * manages the organization.
 */
export function invitationStatus(
  invitation: Pick<OrganizationInvitation, 'expiresAt' | 'maxUses' | 'useCount' | 'suspended'>,
  now: Date = new Date()
): InvitationStatus {
  if (invitation.expiresAt && new Date(invitation.expiresAt).getTime() <= now.getTime()) return 'expired';
  if (invitation.maxUses !== null && invitation.maxUses !== undefined && invitation.useCount >= invitation.maxUses) {
    return 'used-up';
  }
  if (invitation.suspended) return 'suspended';
  return 'active';
}

export const INVITATION_STATUS_LABELS: Record<InvitationStatus, string> = {
  active: 'Active',
  expired: 'Expired',
  'used-up': 'Used up',
  suspended: 'Disabled',
};

/** Why a status other than active stops the invitation. */
export const INVITATION_STATUS_HINTS: Record<InvitationStatus, string | null> = {
  active: null,
  expired: 'This invitation has expired.',
  'used-up': 'This invitation has been used as many times as it allows.',
  suspended: 'Its creator is no longer an admin here, so nobody else can join with it. It works again if they get the role back.',
};

/** The sentence the join page tells the invitee about the role they get. */
export function joinRoleSentence(role: InvitationRole): string {
  return role === 'ADMIN'
    ? 'You will join as an admin: you will manage its members, invitations, pricings and settings, also in its sub-organizations.'
    : 'You will join as a member. Admins can change your role later.';
}
