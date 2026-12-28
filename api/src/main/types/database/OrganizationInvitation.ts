/** The roles an invitation can give. The owner's seat only changes hands through a transfer. */
export const INVITATION_ROLES = ['MEMBER', 'ADMIN'] as const;

export type InvitationRole = (typeof INVITATION_ROLES)[number];

export interface OrganizationInvitation {
  id: string;
  _organizationId: string;
  code: string;
  createdBy: string;
  /** Invitations stored before roles existed have none and give MEMBER. */
  role?: InvitationRole;
  expiresAt?: Date | null;
  maxUses?: number | null;
  useCount: number;
  createdAt: Date;
}
