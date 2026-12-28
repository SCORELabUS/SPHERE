import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  INVITATION_ROLES,
  INVITATION_STATUS_HINTS,
  INVITATION_STATUS_LABELS,
  canInviteAs,
  invitationRoleOf,
  invitationStatus,
  joinRoleSentence,
} from '../src/modules/organization/utils/invitation-role.ts';

const NOW = new Date('2026-12-18T12:00:00Z');
const base = { expiresAt: '2026-12-25T12:00:00Z', maxUses: null, useCount: 0 };

test('invitations offer MEMBER first and never OWNER', () => {
  assert.deepEqual(INVITATION_ROLES, ['MEMBER', 'ADMIN']);
});

test('an invitation without a role gives MEMBER', () => {
  assert.equal(invitationRoleOf({}), 'MEMBER');
  assert.equal(invitationRoleOf(null), 'MEMBER');
  assert.equal(invitationRoleOf({ role: 'ADMIN' }), 'ADMIN');
});

test('only owners and admins invite, never above their own role', () => {
  assert.equal(canInviteAs('OWNER', 'ADMIN'), true);
  assert.equal(canInviteAs('ADMIN', 'ADMIN'), true);
  assert.equal(canInviteAs('ADMIN', 'MEMBER'), true);
  assert.equal(canInviteAs('MEMBER', 'MEMBER'), false);
  assert.equal(canInviteAs('MEMBER', 'ADMIN'), false);
  assert.equal(canInviteAs(null, 'MEMBER'), false);
});

test('an invitation is expired, used up, suspended or active, in that order', () => {
  assert.equal(invitationStatus(base, NOW), 'active');
  assert.equal(invitationStatus({ ...base, expiresAt: null }, NOW), 'active');
  assert.equal(invitationStatus({ ...base, expiresAt: '2026-12-18T11:59:59Z' }, NOW), 'expired');
  assert.equal(invitationStatus({ ...base, maxUses: 3, useCount: 3 }, NOW), 'used-up');
  assert.equal(invitationStatus({ ...base, maxUses: 3, useCount: 2 }, NOW), 'active');
  assert.equal(invitationStatus({ ...base, suspended: true }, NOW), 'suspended');
  assert.equal(
    invitationStatus({ ...base, expiresAt: '2026-12-01T00:00:00Z', suspended: true }, NOW),
    'expired'
  );
});

test('a suspended invitation shows as disabled and says it is because of its creator', () => {
  assert.equal(INVITATION_STATUS_LABELS.suspended, 'Disabled');
  assert.match(INVITATION_STATUS_HINTS.suspended ?? '', /creator is no longer an admin here/);
  assert.equal(INVITATION_STATUS_HINTS.active, null);
});

test('the join page says which role the invitee gets', () => {
  assert.match(joinRoleSentence('ADMIN'), /join as an admin/);
  assert.match(joinRoleSentence('MEMBER'), /join as a member/);
});
