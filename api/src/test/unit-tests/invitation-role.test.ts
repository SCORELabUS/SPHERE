import { describe, expect, it } from 'vitest';
import { canGrantInvitationRole, invitationRoleOf, parseInvitationRole } from '../../main/utils/invitation-role';

describe('invitation roles', () => {
  it('asks for MEMBER when the request names no role', () => {
    expect(parseInvitationRole(undefined)).toBe('MEMBER');
    expect(parseInvitationRole(null)).toBe('MEMBER');
    expect(parseInvitationRole('MEMBER')).toBe('MEMBER');
    expect(parseInvitationRole('ADMIN')).toBe('ADMIN');
  });

  it('refuses OWNER and anything that is not a role as invalid data', () => {
    expect(() => parseInvitationRole('OWNER')).toThrow(/^INVALID DATA: .*owner/);
    for (const value of ['admin', 'SUPERADMIN', '', 3, ['ADMIN'], { role: 'ADMIN' }]) {
      expect(() => parseInvitationRole(value)).toThrow(/^INVALID DATA: role must be one of MEMBER, ADMIN/);
    }
  });

  it('reads invitations stored without a role as MEMBER', () => {
    expect(invitationRoleOf({})).toBe('MEMBER');
    expect(invitationRoleOf(null)).toBe('MEMBER');
    expect(invitationRoleOf({ role: 'ADMIN' })).toBe('ADMIN');
    expect(invitationRoleOf({ role: 'OWNER' })).toBe('MEMBER');
  });

  it('lets only owners and admins invite, never above their own role', () => {
    expect(canGrantInvitationRole('OWNER', 'MEMBER')).toBe(true);
    expect(canGrantInvitationRole('OWNER', 'ADMIN')).toBe(true);
    expect(canGrantInvitationRole('ADMIN', 'MEMBER')).toBe(true);
    expect(canGrantInvitationRole('ADMIN', 'ADMIN')).toBe(true);
    expect(canGrantInvitationRole('MEMBER', 'MEMBER')).toBe(false);
    expect(canGrantInvitationRole('MEMBER', 'ADMIN')).toBe(false);
    expect(canGrantInvitationRole(null, 'MEMBER')).toBe(false);
    expect(canGrantInvitationRole(undefined, 'ADMIN')).toBe(false);
  });
});
