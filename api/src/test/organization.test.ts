import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import os from 'os';
import request from 'supertest';
import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { shutdownApp, TestApp } from './utils/testApp';
import { BASE_PATH } from './utils/config/variables';
import testContainer from './utils/config/testContainer';
import { createAndLoginUser, createTestUser, deleteTestUser } from './utils/users/userTestUtils';
import { createTestOrganization, createMembership, createTestInvitation, cleanupOrganization } from './utils/organizations/organizationTestUtils';
import { randomSuffix } from './utils/helpers';
import { LeanUser } from '../main/types/models/User';
import OrganizationMembershipMongoose from '../main/repositories/mongoose/models/OrganizationMembershipMongoose';
import OrganizationInvitationMongoose from '../main/repositories/mongoose/models/OrganizationInvitationMongoose';
import OrganizationMongoose from '../main/repositories/mongoose/models/OrganizationMongoose';
import PricingMongoose from '../main/repositories/mongoose/models/PricingMongoose';
import PricingCollectionMongoose from '../main/repositories/mongoose/models/PricingCollectionMongoose';
import EntityPermissionMongoose from '../main/repositories/mongoose/models/EntityPermissionMongoose';
import NotificationMongoose from '../main/repositories/mongoose/models/NotificationMongoose';
import UserMongoose from '../main/repositories/mongoose/models/UserMongoose';
import { up as migrateInvitationRoles } from '../main/migrations/mongo/20261218120000-invitation-roles';
import { MAX_CHILDREN_PER_BULK } from '../main/controllers/validation/OrganizationValidation';

dotenv.config();

describe('Organizations API integration', () => {
  let app: TestApp;
  const adminUser: LeanUser = testContainer.resolve('adminUser');
  const testUser: LeanUser = testContainer.resolve('testUser');
  const usersToDelete: Set<string> = testContainer.resolve('usersToDelete');
  const orgsToDelete: Set<string> = testContainer.resolve('orgsToDelete');
  const membershipsToDelete: Set<string> = testContainer.resolve('membershipsToDelete');
  const invitationsToDelete: Set<string> = testContainer.resolve('invitationsToDelete');

  beforeAll(async () => {
    app = testContainer.resolve('app');
  });

  afterEach(async () => {
    for (const username of usersToDelete) {
      await deleteTestUser(username);
    }
    usersToDelete.clear();

    for (const orgId of orgsToDelete) {
      await cleanupOrganization(orgId);
    }
    orgsToDelete.clear();
    membershipsToDelete.clear();
    invitationsToDelete.clear();
  });

  afterAll(async () => {
    await shutdownApp();
  });

  /** The role a user holds in one organization, read straight from the database. */
  const roleOfMember = async (userId: string, organizationId: string) => {
    const membership = await OrganizationMembershipMongoose.findOne({
      _userId: userId,
      _organizationId: organizationId,
    }).lean();
    return membership?.role ?? null;
  };

  const countOwnersOf = (organizationId: string) =>
    OrganizationMembershipMongoose.countDocuments({
      _organizationId: organizationId,
      role: 'OWNER',
    });

  // =========================================================================
  // GET /orgs
  // =========================================================================
  describe('GET /orgs', () => {
    it('returns 200 and array of organizations with ADMIN role', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
      const ids = response.body.map((o: any) => o.id);
      expect(ids).toContain(organizationId);
    });

    it('returns organizations sorted by creation date (newest first)', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const org1 = await createTestOrganization(owner.token, { name: `org_a_${randomSuffix()}`, displayName: 'Org A' });
      const org2 = await createTestOrganization(owner.token, { name: `org_b_${randomSuffix()}`, displayName: 'Org B' });

      const response = await request(app)
        .get(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      const ids = response.body.map((o: any) => o.id);
      const idx1 = ids.indexOf(org1.id);
      const idx2 = ids.indexOf(org2.id);
      expect(idx2).toBeLessThan(idx1);
    });

    it('returns each organization with expected fields', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token, {
        displayName: 'Field Check Org',
        description: 'A test org for field validation',
      });

      const response = await request(app)
        .get(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      const found = response.body.find((o: any) => o.id === org.id);
      expect(found).toBeDefined();
      expect(found.name).toBeDefined();
      expect(found.displayName).toBe('Field Check Org');
      expect(found.description).toBe('A test org for field validation');
      expect(found.isPersonal).toBe(false);
      expect(found.createdAt).toBeDefined();
      expect(found.updatedAt).toBeDefined();
    });

    it('returns 403 when USER role tries to list all organizations', async () => {
      const response = await request(app)
        .get(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${testUser.token}`);

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('returns 401 without Authorization header', async () => {
      const response = await request(app)
        .get(`${BASE_PATH}/orgs`);

      expect(response.status).toBe(401);
      expect(response.body.error).toBeDefined();
    });
  });

  // =========================================================================
  // GET /orgs/public
  // =========================================================================
  describe('GET /orgs/public', () => {
    it('returns only non-personal root organizations without embedded children', async () => {
      const suffix = randomSuffix();
      const root = await OrganizationMongoose.create({
        name: `public_root_${suffix}`,
        displayName: 'Public Root Organization',
        description: 'Visible in Explore',
        isPersonal: false,
      });
      const child = await OrganizationMongoose.create({
        name: `public_child_${suffix}`,
        displayName: 'Child Organization',
        isPersonal: false,
        _parentId: root.id,
        ancestors: [root.id],
      });
      const personal = await OrganizationMongoose.create({
        name: `personal_root_${suffix}`,
        displayName: 'Personal Root',
        isPersonal: true,
      });
      [root.id, child.id, personal.id].forEach(id => orgsToDelete.add(id));

      const response = await request(app).get(`${BASE_PATH}/orgs/public`);

      expect(response.status).toBe(200);
      expect(response.body.total).toBe(1);
      expect(response.body.items).toHaveLength(1);
      expect(response.body.items[0]).toMatchObject({
        id: root.id,
        name: root.name,
        isPersonal: false,
        _parentId: null,
      });
      expect(response.body.items[0].subOrganizations).toBeUndefined();
    });

    it('supports search and pagination without authentication', async () => {
      const suffix = randomSuffix();
      const alpha = await OrganizationMongoose.create({
        name: `alpha_${suffix}`,
        displayName: 'Alpha Research Group',
        isPersonal: false,
      });
      const beta = await OrganizationMongoose.create({
        name: `beta_${suffix}`,
        displayName: 'Beta Laboratory',
        isPersonal: false,
      });
      [alpha.id, beta.id].forEach(id => orgsToDelete.add(id));

      const searchResponse = await request(app)
        .get(`${BASE_PATH}/orgs/public`)
        .query({ q: 'Alpha Research' });
      const pageResponse = await request(app)
        .get(`${BASE_PATH}/orgs/public`)
        .query({ limit: 1, offset: 1 });

      expect(searchResponse.status).toBe(200);
      expect(searchResponse.body.total).toBe(1);
      expect(searchResponse.body.items[0].id).toBe(alpha.id);
      expect(pageResponse.status).toBe(200);
      expect(pageResponse.body.total).toBe(2);
      expect(pageResponse.body.items).toHaveLength(1);
    });
  });

  // =========================================================================
  // POST /orgs
  // =========================================================================
  describe('POST /orgs', () => {
    it('returns 201 and creates organization with valid data', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const name = `testorg_${randomSuffix()}`;

      const response = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name,
          displayName: 'Test Organization',
          description: 'A test organization',
        });

      expect(response.status).toBe(201);
      expect(response.body.name).toBe(name);
      expect(response.body.displayName).toBe('Test Organization');
      expect(response.body.description).toBe('A test organization');
      expect(response.body.isPersonal).toBe(false);
      expect(response.body.id).toBeDefined();
      expect(response.body.createdAt).toBeDefined();

      orgsToDelete.add(response.body.id);
    });

    it('returns 201 and creator is automatically set as OWNER', async () => {
      const { user: owner } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `ownercheck_${randomSuffix()}`,
          displayName: 'Owner Check Org',
        });

      expect(response.status).toBe(201);
      orgsToDelete.add(response.body.id);

      const membershipResponse = await request(app)
        .get(`${BASE_PATH}/orgs/${response.body.id}/members`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(membershipResponse.status).toBe(200);
      const ownerMembership = membershipResponse.body.find((m: any) => m.user?.id === owner.id);
      expect(ownerMembership).toBeDefined();
      expect(ownerMembership.role).toBe('OWNER');
    });

    it('returns 201 when creating personal organization with name auto-set to username', async () => {
      const { user } = await createTestUser('USER');

      const listRes = await request(app)
        .get(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(listRes.status).toBe(200);
      const personalOrg = listRes.body.find((o: any) => o.name === user.username.toLowerCase() && o.isPersonal === true);
      expect(personalOrg).toBeDefined();
      expect(personalOrg.displayName).toContain('Personal');
    });

    it('returns 201 when ADMIN creates organization for themselves', async () => {
      const name = `adminorg_${randomSuffix()}`;

      const response = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({
          name,
          displayName: 'Admin Created Org',
        });

      expect(response.status).toBe(201);
      expect(response.body.name).toBe(name);

      orgsToDelete.add(response.body.id);
    });

    it('returns 201 with optional avatarUrl', async () => {
      const { user: owner } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `avatarorg_${randomSuffix()}`,
          displayName: 'Avatar Org',
          avatarUrl: 'https://example.com/avatar.png',
        });

      expect(response.status).toBe(201);
      expect(response.body.avatar).toBeDefined();

      orgsToDelete.add(response.body.id);
    });

    it('returns 422 when name is missing for non-personal organization', async () => {
      const { user: owner } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          displayName: 'No Name Org',
        });

      expect(response.status).toBe(422);
    });

    it('returns 422 when displayName is missing', async () => {
      const { user: owner } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `nodisplay_${randomSuffix()}`,
        });

      expect(response.status).toBe(422);
    });

    it('returns 422 when name contains uppercase characters', async () => {
      const { user: owner } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: 'InvalidUpperCase',
          displayName: 'Invalid Name Org',
        });

      expect(response.status).toBe(422);
    });

    it('returns 422 when name contains spaces', async () => {
      const { user: owner } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: 'invalid name with spaces',
          displayName: 'Spaces In Name',
        });

      expect(response.status).toBe(422);
    });

    it('returns 422 when name is too short (less than 3 characters)', async () => {
      const { user: owner } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: 'ab',
          displayName: 'Short Name Org',
        });

      expect(response.status).toBe(422);
    });

    it('returns 422 when name is too long (more than 50 characters)', async () => {
      const { user: owner } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: 'a'.repeat(51),
          displayName: 'Long Name Org',
        });

      expect(response.status).toBe(422);
    });

    it('returns 401 without Authorization header', async () => {
      const response = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .send({
          name: `noauth_${randomSuffix()}`,
          displayName: 'No Auth Org',
        });

      expect(response.status).toBe(401);
      expect(response.body.error).toBeDefined();
    });

    it('returns 201 when creating two orgs with same displayName but different parentId', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parentA = await createTestOrganization(owner.token, { displayName: 'Parent A' });
      const parentB = await createTestOrganization(owner.token, { displayName: 'Parent B' });

      const slugA = `same_display_${randomSuffix()}`;
      const slugB = `same_display_${randomSuffix()}`;

      const responseA = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: slugA,
          displayName: 'Same Display Name',
          _parentId: parentA.id,
        });

      const responseB = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: slugB,
          displayName: 'Same Display Name',
          _parentId: parentB.id,
        });

      expect(responseA.status).toBe(201);
      expect(responseB.status).toBe(201);
      expect(responseA.body.displayName).toBe('Same Display Name');
      expect(responseB.body.displayName).toBe('Same Display Name');
      expect(responseA.body.name).not.toBe(responseB.body.name);
    });

    it('returns 201 and deduplicates slug when same name is used under same parent', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parent = await createTestOrganization(owner.token, { displayName: 'Shared Parent' });
      const baseSlug = `dedup_slug_${randomSuffix()}`;

      const responseA = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: baseSlug,
          displayName: 'Org One',
          _parentId: parent.id,
        });

      const responseB = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: baseSlug,
          displayName: 'Org Two',
          _parentId: parent.id,
        });

      expect(responseA.status).toBe(201);
      expect(responseB.status).toBe(201);
      expect(responseA.body.name).toBe(baseSlug);
      expect(responseB.body.name).toMatch(new RegExp(`^${baseSlug}-\\d{1,10}$`));
      expect(responseA.body.displayName).toBe('Org One');
      expect(responseB.body.displayName).toBe('Org Two');
    });

    it('returns 201 and deduplicates slug when same name is used at root level', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const baseSlug = `root_dup_${randomSuffix()}`;

      const responseA = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: baseSlug,
          displayName: 'Root Org One',
        });

      const responseB = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: baseSlug,
          displayName: 'Root Org Two',
        });

      expect(responseA.status).toBe(201);
      expect(responseB.status).toBe(201);
      expect(responseA.body.name).toBe(baseSlug);
      expect(responseB.body.name).toMatch(new RegExp(`^${baseSlug}-\\d{1,10}$`));
    });

    it('returns 201 and deduplicates slug when same name is used under different parents', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parentA = await createTestOrganization(owner.token, { displayName: 'Parent A' });
      const parentB = await createTestOrganization(owner.token, { displayName: 'Parent B' });
      const sharedSlug = `shared_slug_${randomSuffix()}`;

      const responseA = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: sharedSlug,
          displayName: 'Org Under A',
          _parentId: parentA.id,
        });

      const responseB = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: sharedSlug,
          displayName: 'Org Under B',
          _parentId: parentB.id,
        });

      expect(responseA.status).toBe(201);
      expect(responseB.status).toBe(201);
      expect(responseA.body.name).toBe(sharedSlug);
      expect(responseB.body.name).toMatch(new RegExp(`^${sharedSlug}-\\d{1,10}$`));
    });
  });

  // =========================================================================
  // GET /orgs/:organizationId
  // =========================================================================
  describe('GET /orgs/:organizationId', () => {
    it('returns 200 and organization details when OWNER requests', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(organizationId);
      expect(response.body.name).toBe(owner.username);
      expect(response.body.isPersonal).toBe(true);
    });

    it('returns 200 when ADMIN (org role) requests', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { user: admin } = await createAndLoginUser('USER');
      await createMembership(admin.id, organizationId, 'ADMIN');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${admin.token}`);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(organizationId);
    });

    it('returns 200 when MEMBER (org role) requests', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(organizationId);
    });

    it('returns 200 when global ADMIN requests any organization', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(organizationId);
    });

    it('returns organization with expected fields', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token, {
        displayName: 'Detail Org',
        description: 'An org for detail testing',
      });

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${org.id}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(org.id);
      expect(response.body.name).toBe(org.name);
      expect(response.body.displayName).toBe('Detail Org');
      expect(response.body.description).toBe('An org for detail testing');
      expect(response.body.isPersonal).toBe(false);
      expect(response.body.createdAt).toBeDefined();
      expect(response.body.updatedAt).toBeDefined();
    });

    it('returns 200 when non-member USER requests (public endpoint)', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: outsider } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${outsider.token}`);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(organizationId);
    });

    it('returns 404 when organization does not exist', async () => {
      const fakeId = '68050bd09890322c57842f6f';

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${fakeId}`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 200 without Authorization header (public endpoint)', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}`);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(organizationId);
    });
  });

  // =========================================================================
  // POST /orgs/:organizationId/children
  // =========================================================================
  describe('POST /orgs/:organizationId/children', () => {
    it('allows an OWNER to create multiple child organizations', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: parentAdmin } = await createAndLoginUser('USER');
      const parent = await createTestOrganization(owner.token);
      await createMembership(parentAdmin.id, parent.id, 'ADMIN');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${parent.id}/children`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          organizations: [
            {
              name: `bulk_child_a_${randomSuffix()}`,
              displayName: 'Bulk Child A',
              description: 'First child',
            },
            {
              name: `bulk_child_b_${randomSuffix()}`,
              displayName: 'Bulk Child B',
            },
          ],
        });

      expect(response.status).toBe(201);
      expect(response.body.created).toBe(2);
      expect(response.body.organizations).toHaveLength(2);

      for (const organization of response.body.organizations) {
        orgsToDelete.add(organization.id);
        expect(organization._parentId).toBe(parent.id);
        expect(organization.ancestors).toContain(parent.id);
        expect(organization.isPersonal).toBe(false);

        const inheritedMembership = await OrganizationMembershipMongoose.findOne({
          _userId: parentAdmin.id,
          _organizationId: organization.id,
        }).lean();
        expect(inheritedMembership?.role).toBe('ADMIN');
      }
    });

    it('allows an ADMIN of the parent to create child organizations', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: parentAdmin } = await createAndLoginUser('USER');
      const parent = await createTestOrganization(owner.token);
      await createMembership(parentAdmin.id, parent.id, 'ADMIN');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${parent.id}/children`)
        .set('Authorization', `Bearer ${parentAdmin.token}`)
        .send({
          organizations: [
            { name: `admin_child_${randomSuffix()}`, displayName: 'Admin Child' },
          ],
        });

      expect(response.status).toBe(201);
      expect(response.body.created).toBe(1);
      orgsToDelete.add(response.body.organizations[0].id);
    });

    it('rejects the complete request when any child is invalid', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parent = await createTestOrganization(owner.token);

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${parent.id}/children`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          organizations: [
            { name: `valid_child_${randomSuffix()}`, displayName: 'Valid Child' },
            { name: 'INVALID NAME', displayName: 'Invalid Child' },
          ],
        });

      expect(response.status).toBe(422);
      expect(await OrganizationMongoose.countDocuments({ _parentId: parent.id })).toBe(0);
    });

    it(`accepts up to ${MAX_CHILDREN_PER_BULK} child organizations per request and rejects more`, async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parent = await createTestOrganization(owner.token);
      const children = (count: number) => Array.from({ length: count }, (_, index) => ({
        name: `limit_child_${index}_${randomSuffix()}`,
        displayName: `Limit Child ${index}`,
      }));

      const tooMany = await request(app)
        .post(`${BASE_PATH}/orgs/${parent.id}/children`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ organizations: children(MAX_CHILDREN_PER_BULK + 1) });

      expect(tooMany.status).toBe(422);
      expect(JSON.stringify(tooMany.body)).toContain(`between 1 and ${MAX_CHILDREN_PER_BULK} organizations`);
      expect(await OrganizationMongoose.countDocuments({ _parentId: parent.id })).toBe(0);

      const atLimit = await request(app)
        .post(`${BASE_PATH}/orgs/${parent.id}/children`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ organizations: children(MAX_CHILDREN_PER_BULK) });

      expect(atLimit.status).toBe(201);
      expect(atLimit.body.created).toBe(MAX_CHILDREN_PER_BULK);
      atLimit.body.organizations.forEach((organization: { id: string }) => orgsToDelete.add(organization.id));
    });

    it('does not allow a MEMBER to create child organizations', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      const parent = await createTestOrganization(owner.token);
      await createMembership(member.id, parent.id, 'MEMBER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${parent.id}/children`)
        .set('Authorization', `Bearer ${member.token}`)
        .send({
          organizations: [
            { name: `forbidden_child_${randomSuffix()}`, displayName: 'Forbidden Child' },
          ],
        });

      expect(response.status).toBe(403);
      expect(await OrganizationMongoose.countDocuments({ _parentId: parent.id })).toBe(0);
    });
  });

  // =========================================================================
  // PUT /orgs/:organizationId/parent
  // =========================================================================
  // ─────────────────────────────────────────────────────────────
  // PUT /orgs/:organizationId/owner
  // ─────────────────────────────────────────────────────────────
  describe('PUT /orgs/:organizationId/owner', () => {
    const transfer = (orgId: string, token: string | undefined, userId: string) =>
      request(app)
        .put(BASE_PATH + '/orgs/' + orgId + '/owner')
        .set('Authorization', 'Bearer ' + token)
        .send({ userId });

    const roleOf = async (userId: string, organizationId: string) => {
      const membership = await OrganizationMembershipMongoose.findOne({
        _userId: userId,
        _organizationId: organizationId,
      }).lean();
      return membership?.role ?? null;
    };

    it('promotes the recipient and steps the caller down to ADMIN', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: successor } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);
      await createMembership(successor.id, org.id, 'MEMBER');

      const response = await transfer(org.id, owner.token, successor.id);

      expect(response.status).toBe(200);
      expect(await roleOf(successor.id, org.id)).toBe('OWNER');
      expect(await roleOf(owner.id, org.id)).toBe('ADMIN');
    });

    it('carries both role changes down to the child organizations', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: successor } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);
      const child = await createTestOrganization(owner.token, { _parentId: org.id });
      await createMembership(successor.id, org.id, 'MEMBER');

      const response = await transfer(org.id, owner.token, successor.id);

      expect(response.status).toBe(200);
      expect(await roleOf(successor.id, child.id)).toBe('OWNER');
      expect(await roleOf(owner.id, child.id)).toBe('ADMIN');
    });

    it('leaves the organization with exactly one owner', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: successor } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);
      await createMembership(successor.id, org.id, 'MEMBER');

      const response = await transfer(org.id, owner.token, successor.id);

      expect(response.status).toBe(200);
      expect(await countOwnersOf(org.id)).toBe(1);
    });

    // Organizations created before an organization had a single owner can be
    // carrying two, and no role change can separate them any more: owners cannot
    // be demoted or removed. Handing the organization over is the way out, so it
    // has to empty both seats rather than pick one.
    // A parent written before the rule can be carrying two owners. Creating a
    // sub-organization under it must not hand both seats down, or the bad state
    // spreads through the tree every time somebody adds a child.
    it('does not pass a second owner down to a new sub-organization', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: legacyCoOwner } = await createAndLoginUser('USER');
      const parent = await createTestOrganization(owner.token);
      await createMembership(legacyCoOwner.id, parent.id, 'OWNER');

      const child = await createTestOrganization(owner.token, { _parentId: parent.id });

      expect(await countOwnersOf(child.id)).toBe(1);
      expect(await roleOfMember(legacyCoOwner.id, child.id)).toBe('ADMIN');
      expect(await countOwnersOf(parent.id)).toBe(2);
    });

    it('settles an organization that arrived carrying two owners', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: legacyCoOwner } = await createAndLoginUser('USER');
      const { user: successor } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);
      await createMembership(legacyCoOwner.id, org.id, 'OWNER');
      await createMembership(successor.id, org.id, 'MEMBER');

      const response = await transfer(org.id, owner.token, successor.id);

      expect(response.status).toBe(200);
      expect(await countOwnersOf(org.id)).toBe(1);
      expect(await roleOf(successor.id, org.id)).toBe('OWNER');
      expect(await roleOf(owner.id, org.id)).toBe('ADMIN');
      expect(await roleOf(legacyCoOwner.id, org.id)).toBe('ADMIN');
    });

    it('lets one of two legacy owners hand the organization to the other', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: legacyCoOwner } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);
      await createMembership(legacyCoOwner.id, org.id, 'OWNER');

      const response = await transfer(org.id, owner.token, legacyCoOwner.id);

      expect(response.status).toBe(200);
      expect(await countOwnersOf(org.id)).toBe(1);
      expect(await roleOf(legacyCoOwner.id, org.id)).toBe('OWNER');
      expect(await roleOf(owner.id, org.id)).toBe('ADMIN');
    });

    it('reaches the whole branch, not just the direct children', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: successor } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);
      const child = await createTestOrganization(owner.token, { _parentId: org.id });
      const grandchild = await createTestOrganization(owner.token, { _parentId: child.id });
      await createMembership(successor.id, org.id, 'MEMBER');

      const response = await transfer(org.id, owner.token, successor.id);

      expect(response.status).toBe(200);
      expect(await roleOf(successor.id, grandchild.id)).toBe('OWNER');
      expect(await roleOf(owner.id, grandchild.id)).toBe('ADMIN');
      expect(await countOwnersOf(grandchild.id)).toBe(1);
    });

    it('steps the owner of a sub-organization down in favour of the new one', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: childOwner } = await createAndLoginUser('USER');
      const { user: successor } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);
      const child = await createTestOrganization(owner.token, { _parentId: org.id });
      await createMembership(successor.id, org.id, 'MEMBER');
      // Put somebody else in the child's seat, the way the data could look
      // before ownership started running down the tree.
      await OrganizationMembershipMongoose.updateOne(
        { _userId: owner.id, _organizationId: child.id },
        { $set: { role: 'ADMIN', _roleWeight: 2 } }
      );
      await createMembership(childOwner.id, child.id, 'OWNER');

      const response = await transfer(org.id, owner.token, successor.id);

      expect(response.status).toBe(200);
      expect(await roleOf(successor.id, child.id)).toBe('OWNER');
      expect(await roleOf(childOwner.id, child.id)).toBe('ADMIN');
      expect(await countOwnersOf(child.id)).toBe(1);
    });

    it('returns 403 when the caller is only an ADMIN of the organization', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: orgAdmin } = await createAndLoginUser('USER');
      const { user: successor } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);
      await createMembership(orgAdmin.id, org.id, 'ADMIN');
      await createMembership(successor.id, org.id, 'MEMBER');

      const response = await transfer(org.id, orgAdmin.token, successor.id);

      expect(response.status).toBe(403);
      expect(await roleOf(successor.id, org.id)).toBe('MEMBER');
      expect(await roleOf(owner.id, org.id)).toBe('OWNER');
    });

    it('returns 403 for a platform administrator with no ownership of their own to give', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: successor } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);
      await createMembership(successor.id, org.id, 'MEMBER');

      const response = await transfer(org.id, adminUser.token, successor.id);

      expect(response.status).toBe(403);
      expect(await roleOf(owner.id, org.id)).toBe('OWNER');
      expect(await roleOf(successor.id, org.id)).toBe('MEMBER');
    });

    it('returns 404 when the recipient is not a member of the organization', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: stranger } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);

      const response = await transfer(org.id, owner.token, stranger.id);

      expect(response.status).toBe(404);
      expect(await roleOf(owner.id, org.id)).toBe('OWNER');
    });

    it('refuses to hand over a personal organization', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: successor } = await createAndLoginUser('USER');
      await createMembership(successor.id, organizationId, 'MEMBER');

      const response = await transfer(organizationId, owner.token, successor.id);

      expect(response.status).toBe(422);
      expect(await roleOf(owner.id, organizationId)).toBe('OWNER');
    });

    it('refuses to hand the organization to yourself', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);

      const response = await transfer(org.id, owner.token, owner.id);

      expect(response.status).toBe(422);
      expect(await roleOf(owner.id, org.id)).toBe('OWNER');
    });

    it('returns 422 when the userId is missing or malformed', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);

      const missing = await request(app)
        .put(BASE_PATH + '/orgs/' + org.id + '/owner')
        .set('Authorization', 'Bearer ' + owner.token)
        .send({});
      const malformed = await transfer(org.id, owner.token, 'not-an-object-id');

      expect(missing.status).toBe(422);
      expect(malformed.status).toBe(422);
    });
  });

  describe('GET /orgs/:organizationId/hierarchy', () => {
    it('returns the entire branch, including siblings and descendants', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const root = await createTestOrganization(owner.token);
      const child = await createTestOrganization(owner.token, { _parentId: root.id });
      const sibling = await createTestOrganization(owner.token, { _parentId: root.id });
      const grandchild = await createTestOrganization(owner.token, { _parentId: child.id });

      const response = await request(app)
        .get(BASE_PATH + '/orgs/' + child.id + '/hierarchy')
        .set('Authorization', 'Bearer ' + owner.token);

      expect(response.status).toBe(200);
      expect(response.body.map((node: any) => node.id).sort()).toEqual(
        [root.id, child.id, sibling.id, grandchild.id].sort()
      );
      expect(response.body.every((node: any) => node.hasAccess)).toBe(true);
    });

    it('shows inaccessible sibling branches without granting access', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: outsider } = await createAndLoginUser('USER');
      const root = await createTestOrganization(owner.token);
      const mine = await createTestOrganization(owner.token, { _parentId: root.id });
      const theirs = await createTestOrganization(owner.token, { _parentId: root.id });
      await createMembership(outsider.id, mine.id, 'MEMBER');

      const response = await request(app)
        .get(BASE_PATH + '/orgs/' + mine.id + '/hierarchy')
        .set('Authorization', 'Bearer ' + outsider.token);

      expect(response.status).toBe(200);
      const nodes = Object.fromEntries(response.body.map((node: any) => [node.id, node]));
      expect(nodes[mine.id].hasAccess).toBe(true);
      expect(nodes[theirs.id].hasAccess).toBe(false);
    });

    it('lets visitors browse the branch without opening any node', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const root = await createTestOrganization(owner.token);
      const child = await createTestOrganization(owner.token, { _parentId: root.id });
      const grandchild = await createTestOrganization(owner.token, { _parentId: child.id });

      const response = await request(app).get(BASE_PATH + '/orgs/' + child.id + '/hierarchy');

      expect(response.status).toBe(200);
      expect(response.body.map((node: any) => node.id).sort()).toEqual(
        [root.id, child.id, grandchild.id].sort()
      );
      expect(response.body.some((node: any) => node.hasAccess)).toBe(false);
    });

    it('lets users browse the branch of an organization they do not belong to', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: outsider } = await createAndLoginUser('USER');
      const root = await createTestOrganization(owner.token);
      const child = await createTestOrganization(owner.token, { _parentId: root.id });

      const response = await request(app)
        .get(BASE_PATH + '/orgs/' + child.id + '/hierarchy')
        .set('Authorization', 'Bearer ' + outsider.token);

      expect(response.status).toBe(200);
      expect(response.body.map((node: any) => node.id).sort()).toEqual([root.id, child.id].sort());
      expect(response.body.some((node: any) => node.hasAccess)).toBe(false);
    });

    it('returns 404 for an organization that does not exist', async () => {
      const response = await request(app).get(BASE_PATH + '/orgs/aaaaaaaaaaaaaaaaaaaaaaaa/hierarchy');

      expect(response.status).toBe(404);
    });
  });

  describe('PUT /orgs/:organizationId/parent', () => {
    it('moves an organization under another one the caller owns', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const destination = await createTestOrganization(owner.token);
      const moved = await createTestOrganization(owner.token);

      const response = await request(app)
        .put(BASE_PATH + '/orgs/' + moved.id + '/parent')
        .set('Authorization', 'Bearer ' + owner.token)
        .send({ parentId: destination.id });

      expect(response.status).toBe(200);
      expect(response.body._parentId).toBe(destination.id);
      expect(response.body.ancestors).toEqual([destination.id]);

      const stored = await OrganizationMongoose.findById(moved.id).lean();
      expect(stored?._parentId?.toString()).toBe(destination.id);
      expect(stored?.ancestors?.map((id: any) => id.toString())).toEqual([destination.id]);
    });

    it('rewrites the ancestors of every organization below the moved one', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const destination = await createTestOrganization(owner.token);
      const moved = await createTestOrganization(owner.token);
      const child = await createTestOrganization(owner.token, { _parentId: moved.id });
      const grandchild = await createTestOrganization(owner.token, { _parentId: child.id });

      const response = await request(app)
        .put(BASE_PATH + '/orgs/' + moved.id + '/parent')
        .set('Authorization', 'Bearer ' + owner.token)
        .send({ parentId: destination.id });

      expect(response.status).toBe(200);

      const storedChild = await OrganizationMongoose.findById(child.id).lean();
      expect(storedChild?.ancestors?.map((id: any) => id.toString())).toEqual([
        destination.id,
        moved.id,
      ]);

      const storedGrandchild = await OrganizationMongoose.findById(grandchild.id).lean();
      expect(storedGrandchild?.ancestors?.map((id: any) => id.toString())).toEqual([
        destination.id,
        moved.id,
        child.id,
      ]);
    });

    it('moves an organization out to the root when parentId is null', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parent = await createTestOrganization(owner.token);
      const moved = await createTestOrganization(owner.token, { _parentId: parent.id });
      const child = await createTestOrganization(owner.token, { _parentId: moved.id });

      const response = await request(app)
        .put(BASE_PATH + '/orgs/' + moved.id + '/parent')
        .set('Authorization', 'Bearer ' + owner.token)
        .send({ parentId: null });

      expect(response.status).toBe(200);
      expect(response.body._parentId ?? null).toBeNull();
      expect(response.body.ancestors).toEqual([]);

      const storedChild = await OrganizationMongoose.findById(child.id).lean();
      expect(storedChild?.ancestors?.map((id: any) => id.toString())).toEqual([moved.id]);
    });

    it('leaves memberships untouched, so a move grants nobody new access', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: destinationAdmin } = await createAndLoginUser('USER');
      const destination = await createTestOrganization(owner.token);
      const moved = await createTestOrganization(owner.token);
      await createMembership(destinationAdmin.id, destination.id, 'ADMIN');

      const response = await request(app)
        .put(BASE_PATH + '/orgs/' + moved.id + '/parent')
        .set('Authorization', 'Bearer ' + owner.token)
        .send({ parentId: destination.id });

      expect(response.status).toBe(200);

      const membership = await OrganizationMembershipMongoose.findOne({
        _userId: destinationAdmin.id,
        _organizationId: moved.id,
      }).lean();
      expect(membership).toBeNull();
    });

    it('returns 403 when the caller does not own the destination', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: stranger } = await createAndLoginUser('USER');
      const destination = await createTestOrganization(stranger.token);
      const moved = await createTestOrganization(owner.token);

      const response = await request(app)
        .put(BASE_PATH + '/orgs/' + moved.id + '/parent')
        .set('Authorization', 'Bearer ' + owner.token)
        .send({ parentId: destination.id });

      expect(response.status).toBe(403);

      const stored = await OrganizationMongoose.findById(moved.id).lean();
      expect(stored?._parentId ?? null).toBeNull();
    });

    it('returns 403 when the caller is only an ADMIN of the organization being moved', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: admin } = await createAndLoginUser('USER');
      const destination = await createTestOrganization(admin.token);
      const moved = await createTestOrganization(owner.token);
      await createMembership(admin.id, moved.id, 'ADMIN');

      const response = await request(app)
        .put(BASE_PATH + '/orgs/' + moved.id + '/parent')
        .set('Authorization', 'Bearer ' + admin.token)
        .send({ parentId: destination.id });

      expect(response.status).toBe(403);
    });

    it('refuses to move an organization under one of its own descendants', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parent = await createTestOrganization(owner.token);
      const child = await createTestOrganization(owner.token, { _parentId: parent.id });

      const response = await request(app)
        .put(BASE_PATH + '/orgs/' + parent.id + '/parent')
        .set('Authorization', 'Bearer ' + owner.token)
        .send({ parentId: child.id });

      expect(response.status).toBe(422);

      const stored = await OrganizationMongoose.findById(parent.id).lean();
      expect(stored?._parentId ?? null).toBeNull();
    });

    it('refuses to make an organization its own parent', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const organization = await createTestOrganization(owner.token);

      const response = await request(app)
        .put(BASE_PATH + '/orgs/' + organization.id + '/parent')
        .set('Authorization', 'Bearer ' + owner.token)
        .send({ parentId: organization.id });

      expect(response.status).toBe(422);
    });

    it('refuses to move a personal organization', async () => {
      const { user: owner, organizationId: personalOrgId } = await createAndLoginUser('USER');
      const destination = await createTestOrganization(owner.token);

      const response = await request(app)
        .put(BASE_PATH + '/orgs/' + personalOrgId + '/parent')
        .set('Authorization', 'Bearer ' + owner.token)
        .send({ parentId: destination.id });

      expect(response.status).toBe(422);
    });

    it('returns 404 when the destination does not exist', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const moved = await createTestOrganization(owner.token);

      const response = await request(app)
        .put(BASE_PATH + '/orgs/' + moved.id + '/parent')
        .set('Authorization', 'Bearer ' + owner.token)
        .send({ parentId: '507f1f77bcf86cd799439011' });

      expect(response.status).toBe(404);
    });

    it('returns 422 when parentId is missing or malformed', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const moved = await createTestOrganization(owner.token);

      const missing = await request(app)
        .put(BASE_PATH + '/orgs/' + moved.id + '/parent')
        .set('Authorization', 'Bearer ' + owner.token)
        .send({});
      expect(missing.status).toBe(422);

      const malformed = await request(app)
        .put(BASE_PATH + '/orgs/' + moved.id + '/parent')
        .set('Authorization', 'Bearer ' + owner.token)
        .send({ parentId: 'not-an-object-id' });
      expect(malformed.status).toBe(422);
    });
  });

  // =========================================================================
  // PUT /orgs/:organizationId
  // =========================================================================
  describe('PUT /orgs/:organizationId', () => {
    it('returns 200 when OWNER updates displayName', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ displayName: 'Updated Display Name' });

      expect(response.status).toBe(200);
      expect(response.body.displayName).toBe('Updated Display Name');
      expect(response.body.id).toBe(organizationId);
      expect(response.body._id).toBeUndefined();
    });

    it('returns 200 when OWNER updates description', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ description: 'New description' });

      expect(response.status).toBe(200);
      expect(response.body.description).toBe('New description');
    });

    it('returns 200 when OWNER updates avatarUrl', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ avatarUrl: 'https://example.com/new-avatar.png' });

      expect(response.status).toBe(200);
    });

    it('returns 200 when OWNER uploads avatar PNG file and URL is properly formatted', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const sourcePng = path.resolve('public', 'static', 'avatars', 'users', 'default-avatar.png');
      const tmpPng = path.join(os.tmpdir(), `test-avatar-${Date.now()}.png`);
      fs.copyFileSync(sourcePng, tmpPng);

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .attach('avatar', tmpPng);

      expect(response.status).toBe(200);
      expect(response.body.avatar).toBeDefined();
      expect(response.body.avatar).toContain('/avatars/orgs/');
      expect(response.body.avatar).toMatch(/\.(png|jpeg|jpg)$/);
      expect(response.body.avatar).toMatch(/^https?:\/\/.+\/avatars\/orgs\//);

      const avatarRelativePath = response.body.avatar.replace(/^https?:\/\/[^/]+/, '');
      const avatarDiskPath = path.join('public', avatarRelativePath);
      expect(fs.existsSync(avatarDiskPath)).toBe(true);

      const getResponse = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(getResponse.status).toBe(200);
      expect(getResponse.body.avatar).toBeDefined();
      expect(getResponse.body.avatar).toContain('/avatars/orgs/');
      expect(getResponse.body.avatar).toMatch(/^https?:\/\/.+\/avatars\/orgs\//);

      fs.unlinkSync(avatarDiskPath);
      fs.unlinkSync(tmpPng);
    });

    it('returns 200 when ADMIN (org role) updates', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: orgAdmin } = await createAndLoginUser('USER');
      await createMembership(orgAdmin.id, organizationId, 'ADMIN');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${orgAdmin.token}`)
        .send({ displayName: 'Admin Updated' });

      expect(response.status).toBe(200);
      expect(response.body.displayName).toBe('Admin Updated');
    });

    it('returns 200 when global ADMIN updates any organization', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ displayName: 'Global Admin Updated' });

      expect(response.status).toBe(200);
      expect(response.body.displayName).toBe('Global Admin Updated');
    });

    it('returns 200 and allows updating multiple fields at once', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          displayName: 'Multi Update',
          description: 'Updated description',
          avatarUrl: 'https://example.com/new-avatar.png',
        });

      expect(response.status).toBe(200);
      expect(response.body.displayName).toBe('Multi Update');
      expect(response.body.description).toBe('Updated description');
    });

    it('regenerates the slug when displayName changes on a non-personal organization', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token, { displayName: 'Original Name' });

      const newDisplayName = `Renamed Org ${randomSuffix()}`;
      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${org.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ displayName: newDisplayName });

      expect(response.status).toBe(200);
      expect(response.body.displayName).toBe(newDisplayName);
      expect(response.body.name).toBe(newDisplayName.toLowerCase().replace(/\s+/g, '-'));
    });

    it('deduplicates the slug when the new name collides with an existing organization', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const takenDisplayName = `Taken Name ${randomSuffix()}`;
      const takenSlug = takenDisplayName.toLowerCase().replace(/\s+/g, '-');
      await createTestOrganization(owner.token, { name: takenSlug, displayName: takenDisplayName });
      const org = await createTestOrganization(owner.token, { displayName: 'Other Org' });

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${org.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ displayName: takenDisplayName });

      expect(response.status).toBe(200);
      expect(response.body.name).not.toBe(takenSlug);
      expect(response.body.name).toMatch(new RegExp(`^${takenSlug}-\\d{1,10}$`));
    });

    it('keeps the slug when displayName does not change', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token, { displayName: 'Stable Org' });

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${org.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ displayName: 'Stable Org', description: 'Only description changes' });

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(org.name);
      expect(response.body.description).toBe('Only description changes');
    });

    it('does not change the slug of a personal organization when displayName changes', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const showResponse = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`);
      const originalName = showResponse.body.name;

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ displayName: 'My Renamed Personal Org' });

      expect(response.status).toBe(200);
      expect(response.body.displayName).toBe('My Renamed Personal Org');
      expect(response.body.name).toBe(originalName);
    });

    it('returns 403 when MEMBER (org role) tries to update', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${member.token}`)
        .send({ displayName: 'Member Update' });

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('returns 403 when non-member USER tries to update', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: outsider } = await createAndLoginUser('USER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${outsider.token}`)
        .send({ displayName: 'Outsider Update' });

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('returns 404 when organization does not exist', async () => {
      const fakeId = '68050bd09890322c57842f6f';

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${fakeId}`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ displayName: 'No Org' });

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 401 without Authorization header', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}`)
        .send({ displayName: 'No Auth' });

      expect(response.status).toBe(401);
      expect(response.body.error).toBeDefined();
    });
  });

  // =========================================================================
  // DELETE /orgs/:organizationId
  // =========================================================================
  describe('DELETE /orgs/:organizationId', () => {
    it('returns 200 when OWNER deletes own organization', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${org.id}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Successfully deleted.');
      orgsToDelete.delete(org.id);
    });

    it('lets a sole owner delete the whole branch and its resources while preserving unrelated organizations', async () => {
      const { user: owner, organizationId: personalId } = await createAndLoginUser('USER');
      const root = await createTestOrganization(owner.token);
      const child = await createTestOrganization(owner.token, { _parentId: root.id });
      const grandchild = await createTestOrganization(owner.token, { _parentId: child.id });
      const unrelated = await createTestOrganization(owner.token);
      const branchIds = [root.id, child.id, grandchild.id];

      for (const id of [...branchIds, unrelated.id]) {
        const collection = await PricingCollectionMongoose.create({
          name: 'Collection', slug: 'collection', _organizationId: id,
        });
        for (const version of ['1.0.0', '2.0.0']) {
          await PricingMongoose.create({
            name: 'Pricing', slug: 'pricing', version, _organizationId: id,
            _collectionId: collection.id, createdAt: new Date(), currency: 'EUR', yaml: 'name: Pricing',
          });
        }
        await EntityPermissionMongoose.create({
          _userId: owner.id, _organizationId: id, entityType: 'pricing',
          entitySlug: 'pricing', permissions: { GET: true },
        });
        await createTestInvitation(id, owner.id);
      }
      expect(await OrganizationMembershipMongoose.countDocuments({ _organizationId: root.id })).toBe(1);

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${root.id}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(response.status).toBe(200);
      expect(await OrganizationMongoose.countDocuments({ _id: { $in: branchIds } })).toBe(0);
      for (const model of [PricingMongoose, PricingCollectionMongoose, EntityPermissionMongoose,
        OrganizationMembershipMongoose, OrganizationInvitationMongoose]) {
        const resources = model as any;
        expect(await resources.countDocuments({ _organizationId: { $in: branchIds } })).toBe(0);
        expect(await resources.countDocuments({ _organizationId: unrelated.id })).toBeGreaterThan(0);
      }
      expect(await OrganizationMongoose.findById(unrelated.id)).not.toBeNull();
      expect(await OrganizationMongoose.findById(personalId)).not.toBeNull();
      branchIds.forEach(id => orgsToDelete.delete(id));
      // These fixtures were inserted directly rather than through the pricing test helpers.
      await PricingMongoose.deleteMany({ _organizationId: unrelated.id });
      await PricingCollectionMongoose.deleteMany({ _organizationId: unrelated.id });
    });

    it('returns 200 when global ADMIN deletes any organization', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${org.id}`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Successfully deleted.');
      orgsToDelete.delete(org.id);
    });

    it('returns 200 when org ADMIN (not global) deletes organization', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: orgAdmin } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);
      await createMembership(orgAdmin.id, org.id, 'ADMIN');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${org.id}`)
        .set('Authorization', `Bearer ${orgAdmin.token}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Successfully deleted.');
      orgsToDelete.delete(org.id);
    });

    it('returns 200 and cascades deletion of memberships', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);
      await createMembership(member.id, org.id, 'MEMBER');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${org.id}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);

      const membership = await OrganizationMembershipMongoose.findOne({
        _userId: member.id,
        _organizationId: org.id,
      });
      expect(membership).toBeNull();
      orgsToDelete.delete(org.id);
    });

    it('returns 200 and cascades deletion of invitations', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);

      const invitation = await createTestInvitation(org.id, owner.id);

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${org.id}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);

      const deletedInvitation = await OrganizationInvitationMongoose.findById(invitation.id);
      expect(deletedInvitation).toBeNull();
      orgsToDelete.delete(org.id);
    });

    it('returns 403 when trying to delete a personal organization', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(403);
      expect(response.body.error).toContain('Personal');
    });

    it('returns 403 when MEMBER (org role) tries to delete', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);
      await createMembership(member.id, org.id, 'MEMBER');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${org.id}`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('returns 403 when non-member USER tries to delete', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: outsider } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${org.id}`)
        .set('Authorization', `Bearer ${outsider.token}`);

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('returns 404 when organization does not exist', async () => {
      const fakeId = '68050bd09890322c57842f6f';

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${fakeId}`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 401 without Authorization header', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${org.id}`);

      expect(response.status).toBe(401);
      expect(response.body.error).toBeDefined();
    });
  });

  // =========================================================================
  // GET /orgs/:organizationId/members
  // =========================================================================
  describe('GET /orgs/:organizationId/members', () => {
    it('returns 200 and list of members when OWNER requests', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
      expect(response.body.length).toBe(1);
      expect(response.body[0].role).toBe('OWNER');
      expect(response.body[0].user).toBeDefined();
      expect(response.body[0].user.id).toBe(owner.id);
    });

    it('returns 200 and includes all members with their roles', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: orgAdmin } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(orgAdmin.id, organizationId, 'ADMIN');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(3);
      const roles = response.body.map((m: any) => m.role);
      expect(roles).toContain('OWNER');
      expect(roles).toContain('ADMIN');
      expect(roles).toContain('MEMBER');
    });

    it('returns members with nested user data (id, username, email, avatar)', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      const memberEntry = response.body.find((m: any) => m.user?.id === member.id);
      expect(memberEntry).toBeDefined();
      expect(memberEntry.user.username).toBe(member.username);
      expect(memberEntry.user.email).toBe(member.email);
      expect(memberEntry.user.avatar).toBeDefined();
      expect(typeof memberEntry.user.avatar).toBe('string');
      expect(memberEntry.user).not.toHaveProperty('settings');
    });

    it('returns member avatar colors (avatarBgColor, avatarFgColor)', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      const memberEntry = response.body.find((m: any) => m.user?.id === member.id);
      expect(memberEntry).toBeDefined();
      expect(memberEntry.user).toHaveProperty('avatarBgColor');
      expect(memberEntry.user).toHaveProperty('avatarFgColor');
    });

    it('returns 200 when MEMBER (org role) requests', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
    });

    it('returns 200 when global ADMIN requests', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
    });

    it('returns 200 when non-member USER requests (public endpoint)', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: outsider } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${outsider.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
    });

    it('returns 404 when organization does not exist', async () => {
      const fakeId = '68050bd09890322c57842f6f';

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${fakeId}/members`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 200 without Authorization header (public endpoint)', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/members`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
      expect(response.body.length).toBe(1);
    });
  });

  // =========================================================================
  // POST /orgs/:organizationId/members
  // =========================================================================
  describe('POST /orgs/:organizationId/members', () => {
    it('returns 201 when OWNER adds a MEMBER', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: newMember } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ userId: newMember.id, role: 'MEMBER' });

      expect(response.status).toBe(201);
      expect(response.body.role).toBe('MEMBER');
      expect(response.body._userId).toBe(newMember.id);
      expect(response.body._organizationId).toBe(organizationId);
    });

    it('returns 201 when OWNER adds an ADMIN', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: newAdmin } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ userId: newAdmin.id, role: 'ADMIN' });

      expect(response.status).toBe(201);
      expect(response.body.role).toBe('ADMIN');
    });

    it('returns 422 when the OWNER tries to add a second one', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: newOwner } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${org.id}/members`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ userId: newOwner.id, role: 'OWNER' });

      expect(response.status).toBe(422);
      expect(
        await OrganizationMembershipMongoose.countDocuments({
          _organizationId: org.id,
          role: 'OWNER',
        })
      ).toBe(1);
    });

    it('returns 201 when org ADMIN adds a member', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: orgAdmin } = await createAndLoginUser('USER');
      const { user: newMember } = await createAndLoginUser('USER');
      await createMembership(orgAdmin.id, organizationId, 'ADMIN');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${orgAdmin.token}`)
        .send({ userId: newMember.id, role: 'MEMBER' });

      expect(response.status).toBe(201);
      expect(response.body.role).toBe('MEMBER');
    });

    it('returns 201 when global ADMIN adds a member', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: newMember } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ userId: newMember.id, role: 'MEMBER' });

      expect(response.status).toBe(201);
      expect(response.body.role).toBe('MEMBER');
    });

    it('returns 422 when user is already a member', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ userId: member.id, role: 'MEMBER' });

      expect(response.status).toBe(422);
      expect(response.body.error).toBeDefined();
    });

    it('returns 422 when role is invalid', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: newMember } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ userId: newMember.id, role: 'INVALID_ROLE' });

      expect(response.status).toBe(422);
    });

    it('returns 422 when userId is missing', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ role: 'MEMBER' });

      expect(response.status).toBe(422);
    });

    it('returns 422 when role is missing', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: newMember } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ userId: newMember.id });

      expect(response.status).toBe(422);
    });

    it('returns 403 when org MEMBER tries to add a member', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      const { user: newGuy } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${member.token}`)
        .send({ userId: newGuy.id, role: 'MEMBER' });

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('returns 403 when non-member USER tries to add a member', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: outsider } = await createAndLoginUser('USER');
      const { user: newGuy } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${outsider.token}`)
        .send({ userId: newGuy.id, role: 'MEMBER' });

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('returns 422 when trying to add OWNER to a personal organization', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: newOwner } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ userId: newOwner.id, role: 'OWNER' });

      expect(response.status).toBe(422);
    });

    it('returns 404 when organization does not exist', async () => {
      const fakeId = '68050bd09890322c57842f6f';
      const { user: newMember } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${fakeId}/members`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ userId: newMember.id, role: 'MEMBER' });

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 401 without Authorization header', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: newMember } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/members`)
        .send({ userId: newMember.id, role: 'MEMBER' });

      expect(response.status).toBe(401);
      expect(response.body.error).toBeDefined();
    });
  });

  // =========================================================================
  // PUT /orgs/:organizationId/members
  // =========================================================================
  describe('PUT /orgs/:organizationId/members', () => {
    it('allows an OWNER to add multiple members and propagates manager roles to children', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: newAdmin } = await createAndLoginUser('USER');
      const { user: newMember } = await createAndLoginUser('USER');
      const parent = await createTestOrganization(owner.token);
      const child = await createTestOrganization(owner.token, { _parentId: parent.id });

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${parent.id}/members`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          members: [
            { userId: newAdmin.id, role: 'ADMIN' },
            { userId: newMember.id, role: 'MEMBER' },
          ],
        });

      expect(response.status).toBe(201);
      expect(response.body.created).toBe(2);
      expect(response.body.memberships).toHaveLength(2);
      expect(response.body.memberships).toEqual(expect.arrayContaining([
        expect.objectContaining({
          _userId: newAdmin.id,
          _organizationId: parent.id,
          role: 'ADMIN',
        }),
        expect.objectContaining({
          _userId: newMember.id,
          _organizationId: parent.id,
          role: 'MEMBER',
        }),
      ]));

      const inheritedAdmin = await OrganizationMembershipMongoose.findOne({
        _userId: newAdmin.id,
        _organizationId: child.id,
      }).lean();
      const inheritedMember = await OrganizationMembershipMongoose.findOne({
        _userId: newMember.id,
        _organizationId: child.id,
      }).lean();
      expect(inheritedAdmin?.role).toBe('ADMIN');
      expect(inheritedMember).toBeNull();
    });

    it('rejects duplicate users before writing memberships', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: newMember } = await createAndLoginUser('USER');
      const duplicate = { userId: newMember.id, role: 'MEMBER' };

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ members: [duplicate, duplicate] });

      expect(response.status).toBe(422);
      expect(await OrganizationMembershipMongoose.findOne({
        _userId: newMember.id,
        _organizationId: organizationId,
      })).toBeNull();
    });

    it('rejects the complete request when a user is already a member', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: existingMember } = await createAndLoginUser('USER');
      const { user: newMember } = await createAndLoginUser('USER');
      await createMembership(existingMember.id, organizationId, 'MEMBER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          members: [
            { userId: existingMember.id, role: 'MEMBER' },
            { userId: newMember.id, role: 'MEMBER' },
          ],
        });

      expect(response.status).toBe(422);
      expect(await OrganizationMembershipMongoose.findOne({
        _userId: newMember.id,
        _organizationId: organizationId,
      })).toBeNull();
    });

    it('rejects the complete request when a user does not exist', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: newMember } = await createAndLoginUser('USER');
      const missingUserId = '68050bd09890322c57842f6f';

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          members: [
            { userId: newMember.id, role: 'MEMBER' },
            { userId: missingUserId, role: 'MEMBER' },
          ],
        });

      expect(response.status).toBe(404);
      expect(await OrganizationMembershipMongoose.findOne({
        _userId: newMember.id,
        _organizationId: organizationId,
      })).toBeNull();
    });

    it('does not allow an organization MEMBER to add members in bulk', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      const { user: newMember } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${member.token}`)
        .send({ members: [{ userId: newMember.id, role: 'MEMBER' }] });

      expect(response.status).toBe(403);
      expect(await OrganizationMembershipMongoose.findOne({
        _userId: newMember.id,
        _organizationId: organizationId,
      })).toBeNull();
    });
  });

  // =========================================================================
  // PUT /orgs/:organizationId/members/:userId
  // =========================================================================
  describe('PUT /orgs/:organizationId/members/:userId', () => {
    it('returns 200 when OWNER promotes MEMBER to ADMIN', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members/${member.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ role: 'ADMIN' });

      expect(response.status).toBe(200);
      expect(response.body.role).toBe('ADMIN');
    });

    it('returns 200 when OWNER demotes ADMIN to MEMBER', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: orgAdmin } = await createAndLoginUser('USER');
      await createMembership(orgAdmin.id, organizationId, 'ADMIN');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members/${orgAdmin.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ role: 'MEMBER' });

      expect(response.status).toBe(200);
      expect(response.body.role).toBe('MEMBER');
    });

    it('returns 422 when the OWNER assigns the OWNER role to somebody else', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);
      await createMembership(member.id, org.id, 'MEMBER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${org.id}/members/${member.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ role: 'OWNER' });

      expect(response.status).toBe(422);
      expect(await roleOfMember(member.id, org.id)).toBe('MEMBER');
      expect(await roleOfMember(owner.id, org.id)).toBe('OWNER');
    });

    it('returns 200 when org ADMIN updates member role', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: orgAdmin } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(orgAdmin.id, organizationId, 'ADMIN');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members/${member.id}`)
        .set('Authorization', `Bearer ${orgAdmin.token}`)
        .send({ role: 'ADMIN' });

      expect(response.status).toBe(200);
      expect(response.body.role).toBe('ADMIN');
    });

    it('returns 200 when global ADMIN updates member role', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members/${member.id}`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ role: 'ADMIN' });

      expect(response.status).toBe(200);
      expect(response.body.role).toBe('ADMIN');
    });
    
    it('returns 422 when a global ADMIN tries to set the OWNER role', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);
      await createMembership(member.id, org.id, 'MEMBER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${org.id}/members/${member.id}`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ role: 'OWNER' });

      expect(response.status).toBe(422);
      expect(await roleOfMember(owner.id, org.id)).toBe('OWNER');
    });

    it('returns 422 when org ADMIN updates member role to OWNER', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: orgAdmin } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(orgAdmin.id, organizationId, 'ADMIN');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members/${member.id}`)
        .set('Authorization', `Bearer ${orgAdmin.token}`)
        .send({ role: 'OWNER' });

      expect(response.status).toBe(422);
      expect(await roleOfMember(member.id, organizationId)).toBe('MEMBER');
    });

    it('returns 422 when org ADMIN tries to demote the OWNER', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: orgAdmin } = await createAndLoginUser('USER');
      await createMembership(orgAdmin.id, organizationId, 'ADMIN');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members/${owner.id}`)
        .set('Authorization', `Bearer ${orgAdmin.token}`)
        .send({ role: 'ADMIN' });

      expect(response.status).toBe(422);
      expect(await roleOfMember(owner.id, organizationId)).toBe('OWNER');
    });

    it('returns 422 when a global ADMIN tries to demote the OWNER', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${org.id}/members/${owner.id}`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ role: 'ADMIN' });

      expect(response.status).toBe(422);
      expect(await roleOfMember(owner.id, org.id)).toBe('OWNER');
    });

    it('returns 422 when trying to promote a member to OWNER in a personal organization', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members/${member.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ role: 'OWNER' });

      expect(response.status).toBe(422);
      expect(await roleOfMember(member.id, organizationId)).toBe('MEMBER');
    });

    it('returns 422 when the OWNER tries to step down to ADMIN', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members/${owner.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ role: 'ADMIN' });

      expect(response.status).toBe(422);
      expect(response.body.error).toContain('cannot be demoted');
    });

    it('returns 422 when the OWNER tries to step down to MEMBER', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${org.id}/members/${owner.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ role: 'MEMBER' });

      expect(response.status).toBe(422);
      expect(response.body.error).toContain('cannot be demoted');
    });

    it('returns 403 when org MEMBER tries to update role', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member1 } = await createAndLoginUser('USER');
      const { user: member2 } = await createAndLoginUser('USER');
      await createMembership(member1.id, organizationId, 'MEMBER');
      await createMembership(member2.id, organizationId, 'MEMBER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members/${member2.id}`)
        .set('Authorization', `Bearer ${member1.token}`)
        .send({ role: 'ADMIN' });

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('returns 403 when non-member USER tries to update role', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: outsider } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members/${member.id}`)
        .set('Authorization', `Bearer ${outsider.token}`)
        .send({ role: 'ADMIN' });

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('returns 404 when membership does not exist', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: nonMember } = await createAndLoginUser('USER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members/${nonMember.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ role: 'MEMBER' });

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 404 when organization does not exist', async () => {
      const fakeId = '68050bd09890322c57842f6f';
      const { user: member } = await createAndLoginUser('USER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${fakeId}/members/${member.id}`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ role: 'MEMBER' });

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 422 when role is invalid', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members/${member.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ role: 'SUPERUSER' });

      expect(response.status).toBe(422);
    });

    it('returns 422 when role is missing', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members/${member.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({});

      expect(response.status).toBe(422);
    });

    it('returns 401 without Authorization header', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members/${member.id}`)
        .send({ role: 'ADMIN' });

      expect(response.status).toBe(401);
      expect(response.body.error).toBeDefined();
    });
  });

  // =========================================================================
  // DELETE /orgs/:organizationId/members/:userId
  // =========================================================================
  describe('DELETE /orgs/:organizationId/members/:userId', () => {
    it('returns 200 when OWNER removes a MEMBER', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/members/${member.id}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Successfully removed.');

      const membership = await OrganizationMembershipMongoose.findOne({
        _userId: member.id,
        _organizationId: organizationId,
      });
      expect(membership).toBeNull();
    });

    it('returns 200 when org ADMIN removes a member', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: orgAdmin } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(orgAdmin.id, organizationId, 'ADMIN');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/members/${member.id}`)
        .set('Authorization', `Bearer ${orgAdmin.token}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Successfully removed.');
    });

    it('returns 403 when org ADMIN tries to remove the OWNER', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: orgAdmin } = await createAndLoginUser('USER');
      await createMembership(orgAdmin.id, organizationId, 'ADMIN');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/members/${owner.id}`)
        .set('Authorization', `Bearer ${orgAdmin.token}`);

      expect(response.status).toBe(403);
      expect(response.body.error).toContain('cannot be removed');
      expect(await roleOfMember(owner.id, organizationId)).toBe('OWNER');
    });

    it('returns 403 when a global ADMIN removes the OWNER', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${org.id}/members/${owner.id}`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(403);
      expect(await roleOfMember(owner.id, org.id)).toBe('OWNER');
    });

    it('returns 200 when global ADMIN removes a member', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/members/${member.id}`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Successfully removed.');
    });

    it('returns 200 and removes the membership record from the database', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/members/${member.id}`)
        .set('Authorization', `Bearer ${owner.token}`);

      const membersResponse = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);

      const userIds = membersResponse.body.map((m: any) => m.user?.id);
      expect(userIds).not.toContain(member.id);
    });

    it('returns 403 when org MEMBER tries to remove another member', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { user: member1 } = await createAndLoginUser('USER');
      const { user: member2 } = await createAndLoginUser('USER');
      await createMembership(member1.id, organizationId, 'MEMBER');
      await createMembership(member2.id, organizationId, 'MEMBER');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/members/${member2.id}`)
        .set('Authorization', `Bearer ${member1.token}`);

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('returns 403 when non-member USER tries to remove a member', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { user: outsider } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/members/${member.id}`)
        .set('Authorization', `Bearer ${outsider.token}`);

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('returns 403 when trying to remove the OWNER', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/members/${owner.id}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(403);
      expect(response.body.error).toContain('cannot be removed');
    });

    it('lets the former owner leave once they have handed the organization over', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: successor } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token);
      await createMembership(successor.id, org.id, 'MEMBER');

      await request(app)
        .put(`${BASE_PATH}/orgs/${org.id}/owner`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ userId: successor.id });

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${org.id}/members/${owner.id}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Successfully removed.');
      expect(await roleOfMember(owner.id, org.id)).toBeNull();
      expect(await countOwnersOf(org.id)).toBe(1);
    });

    it('returns 404 when membership does not exist', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: nonMember } = await createAndLoginUser('USER');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/members/${nonMember.id}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 404 when organization does not exist', async () => {
      const fakeId = '68050bd09890322c57842f6f';
      const { user: member } = await createAndLoginUser('USER');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${fakeId}/members/${member.id}`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 401 without Authorization header', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/members/${member.id}`);

      expect(response.status).toBe(401);
      expect(response.body.error).toBeDefined();
    });

    it('returns 200 when MEMBER removes themselves (self-removal / leave)', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/members/${member.id}`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Successfully removed.');

      const membership = await OrganizationMembershipMongoose.findOne({
        _userId: member.id,
        _organizationId: organizationId,
      });
      expect(membership).toBeNull();
    });

    it('returns 200 when ADMIN removes themselves (self-removal / leave)', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: orgAdmin } = await createAndLoginUser('USER');
      await createMembership(orgAdmin.id, organizationId, 'ADMIN');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/members/${orgAdmin.id}`)
        .set('Authorization', `Bearer ${orgAdmin.token}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Successfully removed.');
    });

    it('returns 403 when the OWNER tries to leave their own organization', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/members/${owner.id}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(403);
      expect(response.body.error).toContain('cannot be removed');
      expect(await roleOfMember(owner.id, organizationId)).toBe('OWNER');
    });

    it('returns 403 when MEMBER tries to remove another member', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { user: member1 } = await createAndLoginUser('USER');
      const { user: member2 } = await createAndLoginUser('USER');
      await createMembership(member1.id, organizationId, 'MEMBER');
      await createMembership(member2.id, organizationId, 'MEMBER');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/members/${member2.id}`)
        .set('Authorization', `Bearer ${member1.token}`);

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });
  });

  // =========================================================================
  // GET /orgs/:organizationId/invitations
  // =========================================================================
  describe('GET /orgs/:organizationId/invitations', () => {
    it('returns 200 and list of invitations when OWNER requests', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const invitation = await createTestInvitation(organizationId, owner.id);

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
      expect(response.body.length).toBe(1);
      expect(response.body[0].code).toBe(invitation.code);
    });

    it('returns invitations with expected fields', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      await createTestInvitation(organizationId, owner.id, { expiresInDays: 14, maxUses: 5 });

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      const inv = response.body[0];
      expect(inv.id).toBeDefined();
      expect(inv.code).toBeDefined();
      expect(inv.expiresAt).toBeDefined();
      expect(inv.maxUses).toBe(5);
      expect(inv.useCount).toBe(0);
      expect(inv.createdAt).toBeDefined();
    });

    it('returns 200 when org ADMIN requests', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: orgAdmin } = await createAndLoginUser('USER');
      await createMembership(orgAdmin.id, organizationId, 'ADMIN');
      await createTestInvitation(organizationId, owner.id);

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .set('Authorization', `Bearer ${orgAdmin.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
      expect(response.body.length).toBe(1);
    });

    it('returns 200 when global ADMIN requests', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      await createTestInvitation(organizationId, owner.id);

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
    });

    it('returns 200 and empty array when no invitations exist', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
      expect(response.body.length).toBe(0);
    });

    it('returns 200 when org MEMBER lists invitations (general org GET rule applies)', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');
      await createTestInvitation(organizationId, owner.id);

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .set('Authorization', `Bearer ${member.token}`);

      // MEMBER can list because the general /orgs/** GET rule allows all org members
      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
    });

    it('returns 403 when non-member USER tries to list invitations', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: outsider } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .set('Authorization', `Bearer ${outsider.token}`);

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('returns 404 when organization does not exist', async () => {
      const fakeId = '68050bd09890322c57842f6f';

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${fakeId}/invitations`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 401 without Authorization header', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/invitations`);

      expect(response.status).toBe(401);
      expect(response.body.error).toBeDefined();
    });
  });

  // =========================================================================
  // POST /orgs/:organizationId/invitations
  // =========================================================================
  describe('POST /orgs/:organizationId/invitations', () => {
    it('returns 201 and creates invitation with default options', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({});

      expect(response.status).toBe(201);
      expect(response.body.code).toBeDefined();
      expect(response.body.code.length).toBe(10);
      expect(response.body.expiresAt).toBeDefined();
      expect(response.body.maxUses).toBeNull();
      expect(response.body.useCount).toBe(0);
    });

    it('returns 201 with custom expiresInDays', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ expiresInDays: 30 });

      expect(response.status).toBe(201);
      expect(response.body.expiresAt).toBeDefined();
      const expiresAt = new Date(response.body.expiresAt);
      const now = new Date();
      const diffDays = Math.round((expiresAt.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
      expect(diffDays).toBeGreaterThanOrEqual(29);
      expect(diffDays).toBeLessThanOrEqual(30);
    });

    it('returns 201 with custom maxUses', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ maxUses: 5 });

      expect(response.status).toBe(201);
      expect(response.body.maxUses).toBe(5);
    });

    it('returns 201 when org ADMIN creates invitation', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: orgAdmin } = await createAndLoginUser('USER');
      await createMembership(orgAdmin.id, organizationId, 'ADMIN');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .set('Authorization', `Bearer ${orgAdmin.token}`)
        .send({});

      expect(response.status).toBe(201);
      expect(response.body.code).toBeDefined();
    });

    it('returns 201 when global ADMIN creates invitation', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({});

      expect(response.status).toBe(201);
      expect(response.body.code).toBeDefined();
    });

    it('returns 201 and each invitation has a unique code', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const res1 = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({});
      const res2 = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({});

      expect(res1.status).toBe(201);
      expect(res2.status).toBe(201);
      expect(res1.body.code).not.toBe(res2.body.code);
    });

    it('returns 403 when org MEMBER tries to create invitation', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .set('Authorization', `Bearer ${member.token}`)
        .send({});

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('returns 403 when non-member USER tries to create invitation', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: outsider } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .set('Authorization', `Bearer ${outsider.token}`)
        .send({});

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('returns 404 when organization does not exist', async () => {
      const fakeId = '68050bd09890322c57842f6f';

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${fakeId}/invitations`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({});

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 401 without Authorization header', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .send({});

      expect(response.status).toBe(401);
      expect(response.body.error).toBeDefined();
    });
  });

  // =========================================================================
  // DELETE /orgs/:organizationId/invitations/:invitationId
  // =========================================================================
  describe('DELETE /orgs/:organizationId/invitations/:invitationId', () => {
    it('returns 200 when OWNER revokes invitation', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const invitation = await createTestInvitation(organizationId, owner.id);

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/invitations/${invitation.id}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Invitation revoked.');

      const dbInvitation = await OrganizationInvitationMongoose.findById(invitation.id);
      expect(dbInvitation).toBeNull();
    });

    it('returns 200 when org ADMIN revokes invitation', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: orgAdmin } = await createAndLoginUser('USER');
      await createMembership(orgAdmin.id, organizationId, 'ADMIN');
      const invitation = await createTestInvitation(organizationId, owner.id);

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/invitations/${invitation.id}`)
        .set('Authorization', `Bearer ${orgAdmin.token}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Invitation revoked.');
    });

    it('returns 200 when global ADMIN revokes invitation', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const invitation = await createTestInvitation(organizationId, owner.id);

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/invitations/${invitation.id}`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Invitation revoked.');
    });

    it('returns 200 and revocation does not affect users who already joined', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: joiner } = await createAndLoginUser('USER');
      const invitation = await createTestInvitation(organizationId, owner.id);

      // Join via invitation first
      const joinRes = await request(app)
        .post(`${BASE_PATH}/orgs/join/${invitation.code}`)
        .set('Authorization', `Bearer ${joiner.token}`);
      expect(joinRes.status).toBe(200);

      // Revoke the invitation
      const revokeRes = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/invitations/${invitation.id}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(revokeRes.status).toBe(200);

      // Verify the joiner is still a member
      const membersRes = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);
      const joinerMember = membersRes.body.find((m: any) => m.user?.id === joiner.id);
      expect(joinerMember).toBeDefined();
    });

    it('returns 403 when org MEMBER tries to revoke invitation', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');
      const invitation = await createTestInvitation(organizationId, owner.id);

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/invitations/${invitation.id}`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('returns 403 when non-member USER tries to revoke invitation', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: outsider } = await createAndLoginUser('USER');
      const invitation = await createTestInvitation(organizationId, owner.id);

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/invitations/${invitation.id}`)
        .set('Authorization', `Bearer ${outsider.token}`);

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('returns 404 when invitation does not exist', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const fakeInvitationId = '68050bd09890322c57842f72';

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/invitations/${fakeInvitationId}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 404 and keeps the invitation when it belongs to another organization', async () => {
      const { user: ownerA, organizationId: orgA } = await createAndLoginUser('USER');
      const { user: ownerB, organizationId: orgB } = await createAndLoginUser('USER');
      const invitationOfB = await createTestInvitation(orgB, ownerB.id);

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${orgA}/invitations/${invitationOfB.id}`)
        .set('Authorization', `Bearer ${ownerA.token}`);

      expect(response.status).toBe(404);
      expect(await OrganizationInvitationMongoose.findById(invitationOfB.id)).not.toBeNull();

      const preview = await request(app)
        .get(`${BASE_PATH}/orgs/invitations/preview/${invitationOfB.code}`)
        .set('Authorization', `Bearer ${ownerA.token}`);
      expect(preview.status).toBe(200);
    });

    it('returns 404 when a global ADMIN names another organization in the URL', async () => {
      const { organizationId: orgA } = await createAndLoginUser('USER');
      const { user: ownerB, organizationId: orgB } = await createAndLoginUser('USER');
      const invitationOfB = await createTestInvitation(orgB, ownerB.id);

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${orgA}/invitations/${invitationOfB.id}`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(404);
      expect(await OrganizationInvitationMongoose.findById(invitationOfB.id)).not.toBeNull();
    });

    it('returns 404, not 500, for a malformed invitation id', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/invitations/not-an-id`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 404 when organization does not exist', async () => {
      const fakeOrgId = '68050bd09890322c57842f6f';
      const fakeInvitationId = '68050bd09890322c57842f72';

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${fakeOrgId}/invitations/${fakeInvitationId}`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 401 without Authorization header', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const invitation = await createTestInvitation(organizationId, owner.id);

      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/invitations/${invitation.id}`);

      expect(response.status).toBe(401);
      expect(response.body.error).toBeDefined();
    });
  });

  // =========================================================================
  // GET /orgs/invitations/preview/:code
  // =========================================================================
  describe('GET /orgs/invitations/preview/:code', () => {
    it('returns 200 and invitation preview data with valid code', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const invitation = await createTestInvitation(organizationId, owner.id);

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/invitations/preview/${invitation.code}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.invitation).toBeDefined();
      expect(response.body.organization).toBeDefined();
      expect(response.body.invitation.code).toBe(invitation.code);
      expect(response.body.organization.id).toBe(organizationId);
    });

    it('returns organization info in preview (id, name, displayName, isPersonal)', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const invitation = await createTestInvitation(organizationId, owner.id);

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/invitations/preview/${invitation.code}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.organization.id).toBe(organizationId);
      expect(response.body.organization.name).toBe(owner.username);
      expect(response.body.organization.displayName).toBeDefined();
      expect(response.body.organization.isPersonal).toBeDefined();
    });

    it('returns 200 when any authenticated user previews', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: otherUser } = await createAndLoginUser('USER');
      const invitation = await createTestInvitation(organizationId, owner.id);

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/invitations/preview/${invitation.code}`)
        .set('Authorization', `Bearer ${otherUser.token}`);

      expect(response.status).toBe(200);
      expect(response.body.invitation.code).toBe(invitation.code);
    });

    it('returns 404 when invitation code does not exist', async () => {
      const { user: owner } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/invitations/preview/nonexistentcode`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 404 when invitation is expired', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      // Create an invitation that already expired
      const invitation = await createTestInvitation(organizationId, owner.id, { expiresInDays: -1 });

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/invitations/preview/${invitation.code}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 404 when invitation has reached max uses', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      // Create invitation with maxUses: 1, then use it once
      const invitation = await createTestInvitation(organizationId, owner.id, { maxUses: 1 });
      const { user: joiner } = await createAndLoginUser('USER');
      await request(app)
        .post(`${BASE_PATH}/orgs/join/${invitation.code}`)
        .set('Authorization', `Bearer ${joiner.token}`);

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/invitations/preview/${invitation.code}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 401 without Authorization header', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const invitation = await createTestInvitation(organizationId, owner.id);

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/invitations/preview/${invitation.code}`);

      expect(response.status).toBe(401);
      expect(response.body.error).toBeDefined();
    });
  });

  // =========================================================================
  // POST /orgs/join/:code
  // =========================================================================
  describe('POST /orgs/join/:code', () => {
    it('returns 200 and joins organization with valid invitation code', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: joiner } = await createAndLoginUser('USER');
      const invitation = await createTestInvitation(organizationId, owner.id);

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/join/${invitation.code}`)
        .set('Authorization', `Bearer ${joiner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(organizationId);
    });

    it('returns 200 and user is added as MEMBER role', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: joiner } = await createAndLoginUser('USER');
      const invitation = await createTestInvitation(organizationId, owner.id);

      await request(app)
        .post(`${BASE_PATH}/orgs/join/${invitation.code}`)
        .set('Authorization', `Bearer ${joiner.token}`);

      const membersRes = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);

      const joinerMember = membersRes.body.find((m: any) => m.user?.id === joiner.id);
      expect(joinerMember).toBeDefined();
      expect(joinerMember.role).toBe('MEMBER');
    });

    it('returns 200 and increments invitation useCount', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: joiner } = await createAndLoginUser('USER');
      const invitation = await createTestInvitation(organizationId, owner.id);

      await request(app)
        .post(`${BASE_PATH}/orgs/join/${invitation.code}`)
        .set('Authorization', `Bearer ${joiner.token}`);

      const previewRes = await request(app)
        .get(`${BASE_PATH}/orgs/invitations/preview/${invitation.code}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(previewRes.status).toBe(200);
      expect(previewRes.body.invitation.useCount).toBe(1);
    });

    it('returns 200 when ADMIN (global) joins via invitation', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const invitation = await createTestInvitation(organizationId, owner.id);

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/join/${invitation.code}`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(organizationId);
    });

    it('returns 422 when user is already a member', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');
      const invitation = await createTestInvitation(organizationId, owner.id);

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/join/${invitation.code}`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(422);
      expect(response.body.error).toBeDefined();
    });

    it('returns 404 when invitation code does not exist', async () => {
      const { user: joiner } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/join/nonexistentcode`)
        .set('Authorization', `Bearer ${joiner.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 404 when invitation is expired', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: joiner } = await createAndLoginUser('USER');
      const invitation = await createTestInvitation(organizationId, owner.id, { expiresInDays: -1 });

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/join/${invitation.code}`)
        .set('Authorization', `Bearer ${joiner.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('returns 404 when invitation has reached max uses', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: joiner1 } = await createAndLoginUser('USER');
      const { user: joiner2 } = await createAndLoginUser('USER');
      const invitation = await createTestInvitation(organizationId, owner.id, { maxUses: 1 });

      // First join succeeds
      const res1 = await request(app)
        .post(`${BASE_PATH}/orgs/join/${invitation.code}`)
        .set('Authorization', `Bearer ${joiner1.token}`);
      expect(res1.status).toBe(200);

      // Second join fails — max uses reached
      const res2 = await request(app)
        .post(`${BASE_PATH}/orgs/join/${invitation.code}`)
        .set('Authorization', `Bearer ${joiner2.token}`);
      expect(res2.status).toBe(404);
      expect(res2.body.error).toBeDefined();
    });

    it('returns 401 without Authorization header', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const invitation = await createTestInvitation(organizationId, owner.id);

      const response = await request(app)
        .post(`${BASE_PATH}/orgs/join/${invitation.code}`);

      expect(response.status).toBe(401);
      expect(response.body.error).toBeDefined();
    });
  });

  // =========================================================================
  // Invitation roles
  // =========================================================================
  describe('Invitation roles', () => {
    const createLink = (token: string, organizationId: string, body: Record<string, unknown>) =>
      request(app)
        .post(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .set('Authorization', `Bearer ${token}`)
        .send(body);

    const join = (token: string, code: string) =>
      request(app).post(`${BASE_PATH}/orgs/join/${code}`).set('Authorization', `Bearer ${token}`);

    const preview = (token: string, code: string) =>
      request(app).get(`${BASE_PATH}/orgs/invitations/preview/${code}`).set('Authorization', `Bearer ${token}`);

    const listLinks = async (token: string, organizationId: string) => {
      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${organizationId}/invitations`)
        .set('Authorization', `Bearer ${token}`);
      expect(response.status).toBe(200);
      return response.body as any[];
    };

    /** An organization with a sub-organization, owned by a fresh user, and one admin of both. */
    const orgWithAdmin = async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: admin } = await createAndLoginUser('USER');
      const organization = await createTestOrganization(owner.token, { displayName: `Roles ${randomSuffix()}` });
      const child = await createTestOrganization(owner.token, { displayName: `Sub ${randomSuffix()}`, _parentId: organization.id });
      await createMembership(admin.id, organization.id, 'ADMIN');
      await createMembership(admin.id, child.id, 'ADMIN');
      return { owner, admin, organization, child };
    };

    it('creates links with MEMBER by default and with each role an OWNER may give', async () => {
      const { owner, organization } = await orgWithAdmin();

      const byDefault = await createLink(owner.token, organization.id, {});
      const member = await createLink(owner.token, organization.id, { role: 'MEMBER' });
      const admin = await createLink(owner.token, organization.id, { role: 'ADMIN', maxUses: 1 });

      expect(byDefault.status).toBe(201);
      expect(byDefault.body.role).toBe('MEMBER');
      expect(member.status).toBe(201);
      expect(member.body.role).toBe('MEMBER');
      expect(admin.status).toBe(201);
      expect(admin.body).toMatchObject({ role: 'ADMIN', maxUses: 1, suspended: false });

      const stored: any = await OrganizationInvitationMongoose.findOne({ code: admin.body.code }).lean();
      expect(stored.role).toBe('ADMIN');

      const listed = await listLinks(owner.token, organization.id);
      expect(listed.find(link => link.code === admin.body.code)).toMatchObject({ role: 'ADMIN', suspended: false });
      expect(listed.find(link => link.code === member.body.code)).toMatchObject({ role: 'MEMBER', suspended: false });
    });

    it('lets an ADMIN create ADMIN links, which are not above their own role', async () => {
      const { admin, organization } = await orgWithAdmin();

      const response = await createLink(admin.token, organization.id, { role: 'ADMIN' });

      expect(response.status).toBe(201);
      expect(response.body.role).toBe('ADMIN');
    });

    it('lets a global ADMIN create ADMIN links', async () => {
      const { organization } = await orgWithAdmin();

      const response = await createLink(adminUser.token!, organization.id, { role: 'ADMIN' });

      expect(response.status).toBe(201);
      expect(response.body.role).toBe('ADMIN');
    });

    it('never creates OWNER links, not even for the owner, and refuses unknown roles', async () => {
      const { owner, organization } = await orgWithAdmin();

      const ownerLink = await createLink(owner.token, organization.id, { role: 'OWNER' });
      const unknown = await createLink(owner.token, organization.id, { role: 'SUPERADMIN' });
      const lowercase = await createLink(owner.token, organization.id, { role: 'admin' });

      expect(ownerLink.status).toBe(422);
      expect(ownerLink.body.error).toMatch(/owner/i);
      expect(unknown.status).toBe(422);
      expect(lowercase.status).toBe(422);
      expect(await OrganizationInvitationMongoose.countDocuments({ _organizationId: organization.id })).toBe(0);
    });

    it('does not let a MEMBER create links with any role', async () => {
      const { organization } = await orgWithAdmin();
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organization.id, 'MEMBER');

      for (const role of ['MEMBER', 'ADMIN']) {
        const response = await createLink(member.token, organization.id, { role });
        expect(response.status).toBe(403);
      }
      expect(await OrganizationInvitationMongoose.countDocuments({ _organizationId: organization.id })).toBe(0);
    });

    it('never lists ADMIN links to whoever may not create them, so their codes do not leak', async () => {
      const { owner, admin, organization } = await orgWithAdmin();
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organization.id, 'MEMBER');
      const adminLink = await createLink(owner.token, organization.id, { role: 'ADMIN' });
      const memberLink = await createLink(owner.token, organization.id, { role: 'MEMBER' });
      const viewKey = await request(app)
        .post(`${BASE_PATH}/users/${owner.username}/api-keys`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: 'Read only', scopes: [{ organizationId: organization.id, scope: 'VIEW' }] });
      expect(viewKey.status).toBe(201);

      const codesFor = async (token: string) => (await listLinks(token, organization.id)).map(link => link.code);
      const viaKey = await request(app)
        .get(`${BASE_PATH}/orgs/${organization.id}/invitations`)
        .set('x-api-key', viewKey.body.plainKey);

      expect(await codesFor(owner.token)).toEqual(expect.arrayContaining([adminLink.body.code, memberLink.body.code]));
      expect(await codesFor(admin.token)).toEqual(expect.arrayContaining([adminLink.body.code, memberLink.body.code]));
      expect(await codesFor(member.token)).toEqual([memberLink.body.code]);
      expect(viaKey.status).toBe(200);
      expect(viaKey.body.map((link: any) => link.code)).toEqual([memberLink.body.code]);
    });

    it('lets API keys give only what their scope leaves: MANAGEMENT may create ADMIN links, VIEW none', async () => {
      const { owner, organization } = await orgWithAdmin();
      const keyFor = async (scope: 'VIEW' | 'MANAGEMENT') => {
        const response = await request(app)
          .post(`${BASE_PATH}/users/${owner.username}/api-keys`)
          .set('Authorization', `Bearer ${owner.token}`)
          .send({ name: `Invitations ${scope}`, scopes: [{ organizationId: organization.id, scope }] });
        expect(response.status).toBe(201);
        return response.body.plainKey as string;
      };
      const withKey = (key: string, role: string) =>
        request(app).post(`${BASE_PATH}/orgs/${organization.id}/invitations`).set('x-api-key', key).send({ role });

      const viewKey = await keyFor('VIEW');
      const managementKey = await keyFor('MANAGEMENT');

      expect((await withKey(viewKey, 'MEMBER')).status).toBe(403);
      expect((await withKey(viewKey, 'ADMIN')).status).toBe(403);
      const created = await withKey(managementKey, 'ADMIN');
      expect(created.status).toBe(201);
      expect(created.body.role).toBe('ADMIN');
      expect((await withKey(managementKey, 'OWNER')).status).toBe(422);
    });

    it('joins with the role of the link: an ADMIN link makes an admin of the organization and its sub-organizations', async () => {
      const { owner, organization, child } = await orgWithAdmin();
      const { user: joiner } = await createAndLoginUser('USER');
      const link = await createLink(owner.token, organization.id, { role: 'ADMIN' });

      const previewed = await preview(joiner.token, link.body.code);
      expect(previewed.status).toBe(200);
      expect(previewed.body.invitation.role).toBe('ADMIN');

      const joined = await join(joiner.token, link.body.code);

      expect(joined.status).toBe(200);
      expect(await roleOfMember(joiner.id, organization.id)).toBe('ADMIN');
      expect(await roleOfMember(joiner.id, child.id)).toBe('ADMIN');
      const stored: any = await OrganizationInvitationMongoose.findOne({ code: link.body.code }).lean();
      expect(stored.useCount).toBe(1);
    });

    it('joins a MEMBER link as MEMBER of the organization only', async () => {
      const { admin, organization, child } = await orgWithAdmin();
      const { user: joiner } = await createAndLoginUser('USER');
      const link = await createLink(admin.token, organization.id, { role: 'MEMBER' });

      const joined = await join(joiner.token, link.body.code);

      expect(joined.status).toBe(200);
      expect(await roleOfMember(joiner.id, organization.id)).toBe('MEMBER');
      expect(await roleOfMember(joiner.id, child.id)).toBeNull();
    });

    it('keeps links stored before roles existed joining as MEMBER', async () => {
      const { owner, organization } = await orgWithAdmin();
      const { user: joiner } = await createAndLoginUser('USER');
      const legacy = await createTestInvitation(organization.id, owner.id, { legacy: true });
      const raw: any = await OrganizationInvitationMongoose.collection.findOne({ code: legacy.code });
      expect(raw.role).toBeUndefined();

      const listed = await listLinks(owner.token, organization.id);
      expect(listed.find(link => link.code === legacy.code)).toMatchObject({ role: 'MEMBER', suspended: false });
      expect((await preview(joiner.token, legacy.code)).body.invitation.role).toBe('MEMBER');

      const joined = await join(joiner.token, legacy.code);

      expect(joined.status).toBe(200);
      expect(await roleOfMember(joiner.id, organization.id)).toBe('MEMBER');
    });

    it('gives stored links without a role MEMBER with the migration, leaving chosen roles alone', async () => {
      const { owner, organization } = await orgWithAdmin();
      const legacy = await createTestInvitation(organization.id, owner.id, { legacy: true });
      const admin = await createTestInvitation(organization.id, owner.id, { role: 'ADMIN' });

      await migrateInvitationRoles(mongoose.connection);

      const stored = await OrganizationInvitationMongoose.collection
        .find({ code: { $in: [legacy.code, admin.code] } })
        .toArray();
      expect(Object.fromEntries(stored.map((link: any) => [link.code, link.role]))).toEqual({
        [legacy.code]: 'MEMBER',
        [admin.code]: 'ADMIN',
      });
    });

    const setRole = async (token: string, organizationId: string, userId: string, role: 'ADMIN' | 'MEMBER') => {
      const response = await request(app)
        .put(`${BASE_PATH}/orgs/${organizationId}/members/${userId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ role });
      expect(response.status).toBe(200);
    };

    const removeFrom = async (token: string, organizationId: string, userId: string) => {
      const response = await request(app)
        .delete(`${BASE_PATH}/orgs/${organizationId}/members/${userId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(response.status).toBe(200);
    };

    const deleteAccount = async (user: { username: string; token?: string }) => {
      const response = await request(app)
        .delete(`${BASE_PATH}/users/${user.username}`)
        .set('Authorization', `Bearer ${user.token}`);
      expect(response.status).toBeLessThan(300);
    };

    /** The link answers 404 to preview and join, joins nobody, and lists as suspended. */
    const expectSuspended = async (viewerToken: string, organizationId: string, code: string) => {
      const { user: joiner } = await createAndLoginUser('USER');
      expect((await listLinks(viewerToken, organizationId)).find(link => link.code === code)).toMatchObject({ suspended: true });
      expect((await preview(joiner.token, code)).status).toBe(404);
      const refused = await join(joiner.token, code);
      expect(refused.status).toBe(404);
      expect(refused.body.error).toMatch(/no longer valid/i);
      expect(await roleOfMember(joiner.id, organizationId)).toBeNull();
      const stored: any = await OrganizationInvitationMongoose.findOne({ code }).lean();
      expect(stored.useCount).toBe(0);
    };

    /** The link lists as working and someone new joins with it. */
    const expectWorking = async (viewerToken: string, organizationId: string, code: string, role: 'ADMIN' | 'MEMBER') => {
      const { user: joiner } = await createAndLoginUser('USER');
      expect((await listLinks(viewerToken, organizationId)).find(link => link.code === code)).toMatchObject({ role, suspended: false });
      expect((await join(joiner.token, code)).status).toBe(200);
      expect(await roleOfMember(joiner.id, organizationId)).toBe(role);
    };

    it('suspends every link of a creator demoted to MEMBER, whatever its role, and restores them with the role', async () => {
      const { owner, admin, organization } = await orgWithAdmin();
      const adminLink = await createLink(admin.token, organization.id, { role: 'ADMIN' });
      const memberLink = await createLink(admin.token, organization.id, { role: 'MEMBER' });
      const ownersLink = await createLink(owner.token, organization.id, { role: 'MEMBER' });

      await setRole(owner.token, organization.id, admin.id, 'MEMBER');

      await expectSuspended(owner.token, organization.id, adminLink.body.code);
      await expectSuspended(owner.token, organization.id, memberLink.body.code);
      await expectWorking(owner.token, organization.id, ownersLink.body.code, 'MEMBER');

      await setRole(owner.token, organization.id, admin.id, 'ADMIN');

      await expectWorking(owner.token, organization.id, adminLink.body.code, 'ADMIN');
      await expectWorking(owner.token, organization.id, memberLink.body.code, 'MEMBER');
    });

    it('suspends every link of a creator removed from the organization, also those of an inherited admin', async () => {
      const { owner, admin, organization, child } = await orgWithAdmin();
      const { user: first } = await createAndLoginUser('USER');
      // The admin of the parent manages the sub-organization through it.
      await OrganizationMembershipMongoose.deleteOne({ _userId: admin.id, _organizationId: child.id });
      const childAdminLink = await createLink(admin.token, child.id, { role: 'ADMIN' });
      expect(childAdminLink.status).toBe(201);
      const childMemberLink = await createLink(admin.token, child.id, { role: 'MEMBER', maxUses: 5 });
      const adminLink = await createLink(admin.token, organization.id, { role: 'ADMIN' });
      const memberLink = await createLink(admin.token, organization.id, { role: 'MEMBER' });
      const spare = await createLink(admin.token, child.id, { role: 'ADMIN' });
      expect((await join(first.token, spare.body.code)).status).toBe(200);
      expect(await roleOfMember(first.id, child.id)).toBe('ADMIN');

      await removeFrom(owner.token, organization.id, admin.id);

      await expectSuspended(owner.token, organization.id, adminLink.body.code);
      await expectSuspended(owner.token, organization.id, memberLink.body.code);
      await expectSuspended(owner.token, child.id, childAdminLink.body.code);
      await expectSuspended(owner.token, child.id, childMemberLink.body.code);
    });

    it('suspends every link of a creator who deletes their account, also where it left a membership behind', async () => {
      const { owner, admin, organization, child } = await orgWithAdmin();
      // An admin of the sub-organization alone: deleting an account only takes it out of root organizations.
      const { user: childAdmin } = await createAndLoginUser('USER');
      await createMembership(childAdmin.id, child.id, 'ADMIN');
      const adminLink = await createLink(admin.token, organization.id, { role: 'ADMIN' });
      const memberLink = await createLink(admin.token, organization.id, { role: 'MEMBER' });
      const childAdminLink = await createLink(childAdmin.token, child.id, { role: 'ADMIN' });
      const childMemberLink = await createLink(childAdmin.token, child.id, { role: 'MEMBER' });

      await deleteAccount(admin);
      await deleteAccount(childAdmin);

      await expectSuspended(owner.token, organization.id, adminLink.body.code);
      await expectSuspended(owner.token, organization.id, memberLink.body.code);
      await expectSuspended(owner.token, child.id, childAdminLink.body.code);
      await expectSuspended(owner.token, child.id, childMemberLink.body.code);
    });

    it('suspends the invitations sent to users with their creator, and restores them', async () => {
      const { owner, admin, organization } = await orgWithAdmin();
      const { user: invitee } = await createAndLoginUser('USER');
      const invited = await request(app)
        .post(`${BASE_PATH}/orgs/${organization.id}/invitations/invite-users`)
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ userIds: [invitee.id] });
      expect(invited.body.role).toBe('MEMBER');

      await setRole(owner.token, organization.id, admin.id, 'MEMBER');
      await expectSuspended(owner.token, organization.id, invited.body.code);
      expect((await join(invitee.token, invited.body.code)).status).toBe(404);

      await setRole(owner.token, organization.id, admin.id, 'ADMIN');
      expect((await join(invitee.token, invited.body.code)).status).toBe(200);
      expect(await roleOfMember(invitee.id, organization.id)).toBe('MEMBER');
    });

    it('keeps the links of an owner who hands the organization over, since they stay as an ADMIN', async () => {
      const { owner, admin, organization } = await orgWithAdmin();
      const adminLink = await createLink(owner.token, organization.id, { role: 'ADMIN' });
      const memberLink = await createLink(owner.token, organization.id, { role: 'MEMBER' });

      const handed = await request(app)
        .put(`${BASE_PATH}/orgs/${organization.id}/owner`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ userId: admin.id });
      expect(handed.status).toBe(200);
      expect(await roleOfMember(owner.id, organization.id)).toBe('ADMIN');

      await expectWorking(admin.token, organization.id, adminLink.body.code, 'ADMIN');
      await expectWorking(admin.token, organization.id, memberLink.body.code, 'MEMBER');
    });

    it('keeps the links of a global ADMIN, member of the organization or not, until they stop being one', async () => {
      const { owner, organization } = await orgWithAdmin();
      const { user: outsider } = await createAndLoginUser('ADMIN');
      const { user: plainMember } = await createAndLoginUser('ADMIN');
      await createMembership(plainMember.id, organization.id, 'MEMBER');
      const links = [
        await createLink(outsider.token, organization.id, { role: 'ADMIN' }),
        await createLink(outsider.token, organization.id, { role: 'MEMBER' }),
        await createLink(plainMember.token, organization.id, { role: 'ADMIN' }),
        await createLink(plainMember.token, organization.id, { role: 'MEMBER' }),
      ];

      for (const link of links) {
        expect(link.status).toBe(201);
        await expectWorking(owner.token, organization.id, link.body.code, link.body.role);
      }

      await UserMongoose.updateMany({ _id: { $in: [outsider.id, plainMember.id] } }, { $set: { role: 'USER' } });

      const listed = await listLinks(owner.token, organization.id);
      for (const link of links) {
        expect(listed.find(entry => entry.code === link.body.code)).toMatchObject({ suspended: true });
        const { user: late } = await createAndLoginUser('USER');
        expect((await join(late.token, link.body.code)).status).toBe(404);
      }
    });

    it('suspends a link that names no creator, and lets the owner revoke suspended links', async () => {
      const { owner, admin, organization } = await orgWithAdmin();
      const orphan = await createTestInvitation(organization.id, owner.id, { legacy: true });
      await OrganizationInvitationMongoose.collection.updateOne({ code: orphan.code }, { $unset: { createdBy: '' } });
      const demoted = await createLink(admin.token, organization.id, { role: 'MEMBER' });
      await setRole(owner.token, organization.id, admin.id, 'MEMBER');

      await expectSuspended(owner.token, organization.id, orphan.code);

      for (const id of [orphan.id, demoted.body.id]) {
        const revoked = await request(app)
          .delete(`${BASE_PATH}/orgs/${organization.id}/invitations/${id}`)
          .set('Authorization', `Bearer ${owner.token}`);
        expect(revoked.status).toBe(200);
      }
      expect(await listLinks(owner.token, organization.id)).toEqual([]);
    });

    describe('whoever already joined', () => {
      /** Someone joined with each kind of link of `creator`: ADMIN, MEMBER, and both in the sub-organization alone. */
      const joinedThrough = async (creatorToken: string, organizationId: string, childId: string) => {
        const enter = async (target: string, role: 'ADMIN' | 'MEMBER') => {
          const { user } = await createAndLoginUser('USER');
          const link = await createLink(creatorToken, target, { role });
          expect((await join(user.token, link.body.code)).status).toBe(200);
          return user.id;
        };
        return {
          admin: await enter(organizationId, 'ADMIN'),
          member: await enter(organizationId, 'MEMBER'),
          childAdmin: await enter(childId, 'ADMIN'),
          childMember: await enter(childId, 'MEMBER'),
        };
      };

      const rolesOf = async (
        joined: Awaited<ReturnType<typeof joinedThrough>>,
        organizationId: string,
        childId: string
      ) => ({
        admin: [await roleOfMember(joined.admin, organizationId), await roleOfMember(joined.admin, childId)],
        member: [await roleOfMember(joined.member, organizationId), await roleOfMember(joined.member, childId)],
        childAdmin: [await roleOfMember(joined.childAdmin, organizationId), await roleOfMember(joined.childAdmin, childId)],
        childMember: [await roleOfMember(joined.childMember, organizationId), await roleOfMember(joined.childMember, childId)],
      });

      const KEPT = {
        admin: ['ADMIN', 'ADMIN'],
        member: ['MEMBER', null],
        childAdmin: [null, 'ADMIN'],
        childMember: [null, 'MEMBER'],
      };

      it.each([
        ['is demoted to MEMBER', async (owner: any, admin: any, id: string) => setRole(owner.token, id, admin.id, 'MEMBER')],
        ['is removed', async (owner: any, admin: any, id: string) => removeFrom(owner.token, id, admin.id)],
        ['deletes their account', async (_owner: any, admin: any) => deleteAccount(admin)],
      ])('keeps their place and role, in the sub-organization too, when the creator %s', async (_what, act) => {
        const { owner, admin, organization, child } = await orgWithAdmin();
        const joined = await joinedThrough(admin.token, organization.id, child.id);
        expect(await rolesOf(joined, organization.id, child.id)).toEqual(KEPT);

        await act(owner, admin, organization.id);

        expect(await rolesOf(joined, organization.id, child.id)).toEqual(KEPT);
      });

      it('keeps their place when the creator is the owner and deletes their account: an admin takes the seat over', async () => {
        const { user: owner } = await createAndLoginUser('USER');
        const organization = await createTestOrganization(owner.token, { displayName: `Orphaned ${randomSuffix()}` });
        const child = await createTestOrganization(owner.token, { displayName: `Sub ${randomSuffix()}`, _parentId: organization.id });
        const joined = await joinedThrough(owner.token, organization.id, child.id);

        await deleteAccount(owner);

        expect(await rolesOf(joined, organization.id, child.id)).toEqual({ ...KEPT, admin: ['OWNER', 'OWNER'] });
      });
    });

    it('invites users with a role, and refuses OWNER', async () => {
      const { owner, organization } = await orgWithAdmin();
      const { user: invitee } = await createAndLoginUser('USER');

      const refused = await request(app)
        .post(`${BASE_PATH}/orgs/${organization.id}/invitations/invite-users`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ userIds: [invitee.id], role: 'OWNER' });
      expect(refused.status).toBe(422);

      const invited = await request(app)
        .post(`${BASE_PATH}/orgs/${organization.id}/invitations/invite-users`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ userIds: [invitee.id], role: 'ADMIN' });
      expect(invited.status).toBe(201);
      expect(invited.body).toMatchObject({ role: 'ADMIN', maxUses: 1 });

      const notification: any = await NotificationMongoose.findOne({
        _userId: invitee.id,
        kind: 'OrganizationInvitation',
        'data.invitationCode': invited.body.code,
      }).lean();
      expect(notification?.data?.role).toBe('ADMIN');
      expect(notification?.message).toMatch(/as an admin/);

      expect((await join(invitee.token, invited.body.code)).status).toBe(200);
      expect(await roleOfMember(invitee.id, organization.id)).toBe('ADMIN');
    });

    it('invites users as MEMBER when no role is given', async () => {
      const { owner, organization } = await orgWithAdmin();
      const { user: invitee } = await createAndLoginUser('USER');

      const invited = await request(app)
        .post(`${BASE_PATH}/orgs/${organization.id}/invitations/invite-users`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ userIds: [invitee.id] });

      expect(invited.status).toBe(201);
      expect(invited.body.role).toBe('MEMBER');
      expect((await join(invitee.token, invited.body.code)).status).toBe(200);
      expect(await roleOfMember(invitee.id, organization.id)).toBe('MEMBER');
    });
  });

  // =========================================================================
  // GET /users/me/orgs
  // =========================================================================
  describe('GET /users/me/orgs', () => {
    it('returns 200 and array of organizations for authenticated USER', async () => {
      const { user } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
      expect(response.body.length).toBeGreaterThanOrEqual(1);
      expect(Array.isArray(response.body)).toBe(true);
      expect(response.body.length).toBeGreaterThanOrEqual(1);
    });
    
    it('returns 200 and array of organizations for authenticated USER', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');

      await createTestOrganization(user.token, { _parentId: organizationId });
      await createTestOrganization(user.token, { _parentId: organizationId });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
      expect(response.body.length).toBe(1);
    });

    it('returns 200 for ADMIN user', async () => {
      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
    });

    it('returns the personal organization for the user', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      const ids = response.body.map((o: any) => o.id);
      expect(ids).toContain(organizationId);

      const personalOrg = response.body.find((o: any) => o.id === organizationId);
      expect(personalOrg).toBeDefined();
      expect(personalOrg.isPersonal).toBe(true);
    });

    it('returns only organizations the user belongs to', async () => {
      const { user: user1 } = await createAndLoginUser('USER');
      const { user: user2 } = await createAndLoginUser('USER');
      const org1 = await createTestOrganization(user1.token, { name: `user1org_${randomSuffix()}` });
      const org2 = await createTestOrganization(user2.token, { name: `user2org_${randomSuffix()}` });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${user1.token}`);

      expect(response.status).toBe(200);
      const ids = response.body.map((o: any) => o.id);
      expect(ids).toContain(org1.id);
      expect(ids).not.toContain(org2.id);
    });

    it('returns organizations the user joined via membership', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: joiner } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token, { name: `joinable_${randomSuffix()}` });
      await createMembership(joiner.id, org.id, 'MEMBER');

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${joiner.token}`);

      expect(response.status).toBe(200);
      const ids = response.body.map((o: any) => o.id);
      expect(ids).toContain(org.id);
    });

    it('returns organizations with expected fields', async () => {
      const { user } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(response.body.length).toBeGreaterThanOrEqual(1);

      const org = response.body[0];
      expect(org.id).toBeDefined();
      expect(org.name).toBeDefined();
      expect(org.displayName).toBeDefined();
      expect(org.isPersonal).toBeDefined();
    });

    it('returns 401 without Authorization header', async () => {
      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`);

      expect(response.status).toBe(401);
      expect(response.body.error).toBeDefined();
    });
  });

  // =========================================================================
  // Role Inheritance (Parent → Child Organizations)
  // =========================================================================
  describe('Role Inheritance for Parent → Child Organizations', () => {
    it('OWNER of parent can access child org via GET /orgs/:id', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parent_${randomSuffix()}` });

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child_${randomSuffix()}`,
          displayName: 'Child Org',
          _parentId: parentOrg.id,
        });
      expect(childResponse.status).toBe(201);
      const childId = childResponse.body.id;

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(childId);
    });

    it('OWNER of parent can list members of child org', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parent_${randomSuffix()}` });

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child_${randomSuffix()}`,
          displayName: 'Child Org',
          _parentId: parentOrg.id,
        });
      const childId = childResponse.body.id;

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
    });

    it('ADMIN of parent can access child org', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: admin } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parent_${randomSuffix()}` });
      await createMembership(admin.id, parentOrg.id, 'ADMIN');

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child_${randomSuffix()}`,
          displayName: 'Child Org',
          _parentId: parentOrg.id,
        });
      const childId = childResponse.body.id;

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}`)
        .set('Authorization', `Bearer ${admin.token}`);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(childId);
    });

    it('MEMBER of parent cannot access child org without direct membership', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parent_${randomSuffix()}` });
      await createMembership(member.id, parentOrg.id, 'MEMBER');

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child_${randomSuffix()}`,
          displayName: 'Child Org',
          _parentId: parentOrg.id,
        });
      const childId = childResponse.body.id;

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}/permissions`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(403);
    });

    it('GET /orgs/:id returns populated subOrganizations', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parent_${randomSuffix()}` });

      await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child1_${randomSuffix()}`,
          displayName: 'Child 1',
          _parentId: parentOrg.id,
        });

      await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child2_${randomSuffix()}`,
          displayName: 'Child 2',
          _parentId: parentOrg.id,
        });

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${parentOrg.id}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.subOrganizations).toBeDefined();
      expect(Array.isArray(response.body.subOrganizations)).toBe(true);
      expect(response.body.subOrganizations.length).toBe(2);

      const childNames = response.body.subOrganizations.map((c: any) => c.name);
      const childDisplayNames = response.body.subOrganizations.map((c: any) => c.displayName);
      expect(childDisplayNames).toContain('Child 1');
      expect(childDisplayNames).toContain('Child 2');
      expect(childNames.every((n: string) => n.startsWith('child'))).toBe(true);
    });

    it('child org created via API has correct ancestors', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parent_${randomSuffix()}` });

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child_${randomSuffix()}`,
          displayName: 'Child Org',
          _parentId: parentOrg.id,
        });
      expect(childResponse.status).toBe(201);
      expect(childResponse.body._parentId).toBe(parentOrg.id);
      expect(childResponse.body.ancestors).toBeDefined();
      expect(Array.isArray(childResponse.body.ancestors)).toBe(true);
      expect(childResponse.body.ancestors).toContain(parentOrg.id);
    });

    it('OWNER of parent can list members of child via inherited role', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parent_${randomSuffix()}` });

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child_${randomSuffix()}`,
          displayName: 'Child Org',
          _parentId: parentOrg.id,
        });
      const childId = childResponse.body.id;

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
    });

    it('child org ancestors are persisted in DB and role lookup resolves through hierarchy', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parent_${randomSuffix()}` });

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child_${randomSuffix()}`,
          displayName: 'Child Org',
          _parentId: parentOrg.id,
        });
      const childId = childResponse.body.id;

      // Verify ancestors are stored in the DB
      const storedChild = await OrganizationMongoose.findById(childId).lean();
      expect(storedChild).not.toBeNull();
      expect(storedChild!.ancestors).toBeDefined();
      expect(Array.isArray(storedChild!.ancestors)).toBe(true);
      expect(storedChild!.ancestors.length).toBe(1);
      expect(storedChild!.ancestors[0].toString()).toBe(parentOrg.id);

      // Verify the child response includes ancestors
      expect(childResponse.body.ancestors).toBeDefined();
      expect(childResponse.body.ancestors).toContain(parentOrg.id);

      // Verify GET /orgs/:childId works for OWNER of parent
      const detailResponse = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(detailResponse.status).toBe(200);
      expect(detailResponse.body.id).toBe(childId);
    });

    it('global ADMIN can access any child org', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parent_${randomSuffix()}` });

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child_${randomSuffix()}`,
          displayName: 'Child Org',
          _parentId: parentOrg.id,
        });
      const childId = childResponse.body.id;

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(childId);
    });

    it('unauthenticated user cannot access child org', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parent_${randomSuffix()}` });

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child_${randomSuffix()}`,
          displayName: 'Child Org',
          _parentId: parentOrg.id,
        });
      const childId = childResponse.body.id;

      const response = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}/permissions`);

      expect(response.status).toBe(401);
    });

    it('creating sub-org propagates OWNER/ADMIN memberships from parent', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: admin } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parent_${randomSuffix()}` });
      await createMembership(admin.id, parentOrg.id, 'ADMIN');
      await createMembership(member.id, parentOrg.id, 'MEMBER');

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child_${randomSuffix()}`,
          displayName: 'Child Org',
          _parentId: parentOrg.id,
        });
      expect(childResponse.status).toBe(201);
      const childId = childResponse.body.id;

      const membersResponse = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(membersResponse.status).toBe(200);
      const memberIds = membersResponse.body.map((m: any) => m.user.id);
      expect(memberIds).toContain(owner.id);
      expect(memberIds).toContain(admin.id);
      expect(memberIds).not.toContain(member.id);
    });

    it('MEMBER of parent does NOT get propagated to child', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parent_${randomSuffix()}` });
      await createMembership(member.id, parentOrg.id, 'MEMBER');

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child_${randomSuffix()}`,
          displayName: 'Child Org',
          _parentId: parentOrg.id,
        });
      const childId = childResponse.body.id;

      const membersResponse = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);
      const memberIds = membersResponse.body.map((m: any) => m.user.id);
      expect(memberIds).not.toContain(member.id);
    });

    it('demoting OWNER to MEMBER removes child memberships', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: admin } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parent_${randomSuffix()}` });
      await createMembership(admin.id, parentOrg.id, 'ADMIN');

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child_${randomSuffix()}`,
          displayName: 'Child Org',
          _parentId: parentOrg.id,
        });
      const childId = childResponse.body.id;

      let membersResponse = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(membersResponse.body.map((m: any) => m.user.id)).toContain(admin.id);

      await request(app)
        .put(`${BASE_PATH}/orgs/${parentOrg.id}/members/${admin.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ role: 'MEMBER' });

      membersResponse = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(membersResponse.body.map((m: any) => m.user.id)).not.toContain(admin.id);
    });

    it('promoting MEMBER to ADMIN creates child memberships', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parent_${randomSuffix()}` });
      await createMembership(member.id, parentOrg.id, 'MEMBER');

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child_${randomSuffix()}`,
          displayName: 'Child Org',
          _parentId: parentOrg.id,
        });
      const childId = childResponse.body.id;

      let membersResponse = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(membersResponse.body.map((m: any) => m.user.id)).not.toContain(member.id);

      await request(app)
        .put(`${BASE_PATH}/orgs/${parentOrg.id}/members/${member.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ role: 'ADMIN' });

      membersResponse = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(membersResponse.body.map((m: any) => m.user.id)).toContain(member.id);
    });

    it('removing OWNER/ADMIN from parent removes them from children', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: admin } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parent_${randomSuffix()}` });
      await createMembership(admin.id, parentOrg.id, 'ADMIN');

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child_${randomSuffix()}`,
          displayName: 'Child Org',
          _parentId: parentOrg.id,
        });
      const childId = childResponse.body.id;

      let membersResponse = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(membersResponse.body.map((m: any) => m.user.id)).toContain(admin.id);

      await request(app)
        .delete(`${BASE_PATH}/orgs/${parentOrg.id}/members/${admin.id}`)
        .set('Authorization', `Bearer ${owner.token}`);

      membersResponse = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(membersResponse.body.map((m: any) => m.user.id)).not.toContain(admin.id);
    });

    it('propagation works across multiple levels of nesting', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: admin } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `grand_${randomSuffix()}` });
      await createMembership(admin.id, parentOrg.id, 'ADMIN');

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child_${randomSuffix()}`,
          displayName: 'Child Org',
          _parentId: parentOrg.id,
        });
      const childId = childResponse.body.id;

      const grandchildResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `grandchild_${randomSuffix()}`,
          displayName: 'Grandchild Org',
          _parentId: childId,
        });
      const grandchildId = grandchildResponse.body.id;

      const membersResponse = await request(app)
        .get(`${BASE_PATH}/orgs/${grandchildId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);
      const memberIds = membersResponse.body.map((m: any) => m.user.id);
      expect(memberIds).toContain(owner.id);
      expect(memberIds).toContain(admin.id);
    });

    it('adding OWNER/ADMIN member to parent propagates to existing children', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: newAdmin } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parent_${randomSuffix()}` });

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child_${randomSuffix()}`,
          displayName: 'Child Org',
          _parentId: parentOrg.id,
        });
      const childId = childResponse.body.id;

      let membersResponse = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(membersResponse.body.map((m: any) => m.user.id)).not.toContain(newAdmin.id);

      await request(app)
        .post(`${BASE_PATH}/orgs/${parentOrg.id}/members`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ userId: newAdmin.id, role: 'ADMIN' });

      membersResponse = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(membersResponse.body.map((m: any) => m.user.id)).toContain(newAdmin.id);
    });

    it('adding MEMBER to parent does NOT propagate to children', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: newMember } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parent_${randomSuffix()}` });

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child_${randomSuffix()}`,
          displayName: 'Child Org',
          _parentId: parentOrg.id,
        });
      const childId = childResponse.body.id;

      await request(app)
        .post(`${BASE_PATH}/orgs/${parentOrg.id}/members`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ userId: newMember.id, role: 'MEMBER' });

      const membersResponse = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(membersResponse.body.map((m: any) => m.user.id)).not.toContain(newMember.id);
    });

    it('handing the organization over also seats the new owner in the children', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parent_${randomSuffix()}` });
      await createMembership(member.id, parentOrg.id, 'MEMBER');

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `child_${randomSuffix()}`,
          displayName: 'Child Org',
          _parentId: parentOrg.id,
        });
      const childId = childResponse.body.id;

      await request(app)
        .put(`${BASE_PATH}/orgs/${parentOrg.id}/owner`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ userId: member.id });

      const membersResponse = await request(app)
        .get(`${BASE_PATH}/orgs/${childId}/members`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(membersResponse.body.map((m: any) => m.user.id)).toContain(member.id);
      expect(await roleOfMember(member.id, childId)).toBe('OWNER');
      expect(await countOwnersOf(childId)).toBe(1);
    });

    it('top-level org creation does NOT attempt propagation', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const response = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `top_${randomSuffix()}`,
          displayName: 'Top Org',
        });
      expect(response.status).toBe(201);
      expect(response.body._parentId).toBeFalsy();
    });
  });

  // =========================================================================
  // GET /users/me/orgs — Role Display
  // =========================================================================
  describe('GET /users/me/orgs — Role Display', () => {
    it('returns OWNER role for personal organization', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      const personalOrg = response.body.find((o: any) => o.id === organizationId);
      expect(personalOrg).toBeDefined();
      expect(personalOrg.role).toBe('OWNER');
    });

    it('returns OWNER role for org created by user', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token, { name: `ownerorg_${randomSuffix()}` });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      const found = response.body.find((o: any) => o.id === org.id);
      expect(found).toBeDefined();
      expect(found.role).toBe('OWNER');
    });

    it('returns MEMBER role for org user joined as member', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: joiner } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token, { name: `memberorg_${randomSuffix()}` });
      await createMembership(joiner.id, org.id, 'MEMBER');

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${joiner.token}`);

      expect(response.status).toBe(200);
      const found = response.body.find((o: any) => o.id === org.id);
      expect(found).toBeDefined();
      expect(found.role).toBe('MEMBER');
    });

    it('returns ADMIN role for org user is admin of', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: admin } = await createAndLoginUser('USER');
      const org = await createTestOrganization(owner.token, { name: `adminorg_${randomSuffix()}` });
      await createMembership(admin.id, org.id, 'ADMIN');

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${admin.token}`);

      expect(response.status).toBe(200);
      const found = response.body.find((o: any) => o.id === org.id);
      expect(found).toBeDefined();
      expect(found.role).toBe('ADMIN');
    });

    it('returns inherited OWNER role for child org via parent membership', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `parentrole_${randomSuffix()}` });

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `childrole_${randomSuffix()}`,
          displayName: 'Child Role Org',
          _parentId: parentOrg.id,
        });
      expect(childResponse.status).toBe(201);
      const childId = childResponse.body.id;

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      // Child is nested under parent in tree structure
      const parent = response.body.find((o: any) => o.id === parentOrg.id);
      expect(parent).toBeDefined();
      const child = parent.subOrganizations.find((o: any) => o.id === childId);
      expect(child).toBeDefined();
      expect(child.role).toBe('OWNER');
    });
  });

  // =========================================================================
  // GET /users/me/orgs — Tree Structure
  // =========================================================================
  describe('GET /users/me/orgs — Tree Structure', () => {
    it('nests sub-organizations under their parent', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `treeparent_${randomSuffix()}` });

      const childResponse = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `treechild_${randomSuffix()}`,
          displayName: 'Tree Child Org',
          _parentId: parentOrg.id,
        });
      expect(childResponse.status).toBe(201);
      const childId = childResponse.body.id;

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      const parent = response.body.find((o: any) => o.id === parentOrg.id);
      expect(parent).toBeDefined();
      expect(Array.isArray(parent.subOrganizations)).toBe(true);
      expect(parent.subOrganizations.length).toBe(1);
      expect(parent.subOrganizations[0].id).toBe(childId);
    });

    it('does not include child orgs as top-level items', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `toplevel_${randomSuffix()}` });

      await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `childonly_${randomSuffix()}`,
          displayName: 'Child Only Org',
          _parentId: parentOrg.id,
        });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      const topLevelIds = response.body.map((o: any) => o.id);
      expect(topLevelIds).toContain(parentOrg.id);
      // Child should NOT appear at top level
      const childAtTop = response.body.find((o: any) => o._parentId === parentOrg.id);
      expect(childAtTop).toBeUndefined();
    });

    it('includes role field in nested sub-organizations', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `rolechild_${randomSuffix()}` });

      await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          name: `rolechildsub_${randomSuffix()}`,
          displayName: 'Role Child Sub',
          _parentId: parentOrg.id,
        });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      const parent = response.body.find((o: any) => o.id === parentOrg.id);
      expect(parent.subOrganizations[0].role).toBeDefined();
      expect(['OWNER', 'ADMIN', 'MEMBER']).toContain(parent.subOrganizations[0].role);
    });

    it('always returns parent org even when multiple children share the same createdAt', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `stableparent_${randomSuffix()}` });

      const child1 = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: `stablechild1_${randomSuffix()}`, displayName: 'Child 1', _parentId: parentOrg.id });
      expect(child1.status).toBe(201);

      const child2 = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: `stablechild2_${randomSuffix()}`, displayName: 'Child 2', _parentId: parentOrg.id });
      expect(child2.status).toBe(201);

      const child3 = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: `stablechild3_${randomSuffix()}`, displayName: 'Child 3', _parentId: parentOrg.id });
      expect(child3.status).toBe(201);

      // Run the query multiple times to exercise different internal orderings
      for (let i = 0; i < 5; i++) {
        const response = await request(app)
          .get(`${BASE_PATH}/users/me/orgs`)
          .set('Authorization', `Bearer ${owner.token}`);

        expect(response.status).toBe(200);
        const topLevelIds = response.body.map((o: any) => o.id);
        expect(topLevelIds).toContain(parentOrg.id);

        const parent = response.body.find((o: any) => o.id === parentOrg.id);
        expect(parent).toBeDefined();
        expect(Array.isArray(parent.subOrganizations)).toBe(true);
        expect(parent.subOrganizations.length).toBe(3);

        const childIds = parent.subOrganizations.map((c: any) => c.id);
        expect(childIds).toContain(child1.body.id);
        expect(childIds).toContain(child2.body.id);
        expect(childIds).toContain(child3.body.id);
      }
    });

    it('returns parent org with children even when user has different roles in parent vs children', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      const parentOrg = await createTestOrganization(owner.token, { name: `roleparent_${randomSuffix()}` });

      const child1Resp = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: `rolechild_a_${randomSuffix()}`, displayName: 'Child A', _parentId: parentOrg.id });
      expect(child1Resp.status).toBe(201);

      const child2Resp = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: `rolechild_b_${randomSuffix()}`, displayName: 'Child B', _parentId: parentOrg.id });
      expect(child2Resp.status).toBe(201);

      // Member has ADMIN on parent but MEMBER on one child only
      await createMembership(member.id, parentOrg.id, 'ADMIN');
      await createMembership(member.id, child1Resp.body.id, 'MEMBER');

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      const topLevelIds = response.body.map((o: any) => o.id);
      expect(topLevelIds).toContain(parentOrg.id);

      const parent = response.body.find((o: any) => o.id === parentOrg.id);
      expect(parent).toBeDefined();
      expect(parent.role).toBe('ADMIN');

      // child1 is nested (member has direct membership)
      const childIds = parent.subOrganizations.map((c: any) => c.id);
      expect(childIds).toContain(child1Resp.body.id);
      const nestedChild1 = parent.subOrganizations.find((c: any) => c.id === child1Resp.body.id);
      expect(nestedChild1.role).toBe('MEMBER');
    });

    it('nests deeply (3+ levels) sub-organizations recursively', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const grandparent = await createTestOrganization(owner.token, { name: `gp_${randomSuffix()}` });

      const parentResp = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: `pa_${randomSuffix()}`, displayName: 'Parent', _parentId: grandparent.id });
      expect(parentResp.status).toBe(201);

      const childResp = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: `ch_${randomSuffix()}`, displayName: 'Child', _parentId: parentResp.body.id });
      expect(childResp.status).toBe(201);

      const grandchildResp = await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: `gc_${randomSuffix()}`, displayName: 'Grandchild', _parentId: childResp.body.id });
      expect(grandchildResp.status).toBe(201);

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      const gp = response.body.find((o: any) => o.id === grandparent.id);
      expect(gp).toBeDefined();
      expect(gp.subOrganizations.length).toBe(1);
      expect(gp.subOrganizations[0].id).toBe(parentResp.body.id);

      const pa = gp.subOrganizations[0];
      expect(pa.subOrganizations.length).toBe(1);
      expect(pa.subOrganizations[0].id).toBe(childResp.body.id);

      const ch = pa.subOrganizations[0];
      expect(ch.subOrganizations.length).toBe(1);
      expect(ch.subOrganizations[0].id).toBe(grandchildResp.body.id);

      expect(ch.subOrganizations[0].subOrganizations).toEqual([]);
    });

    it('does not leak internal pipeline fields in response', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const parentOrg = await createTestOrganization(owner.token, { name: `cleanparent_${randomSuffix()}` });

      await request(app)
        .post(`${BASE_PATH}/orgs`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: `cleanchild_${randomSuffix()}`, displayName: 'Clean Child', _parentId: parentOrg.id });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      for (const org of response.body) {
        expect(org._isChild).toBeUndefined();
        expect(org._childDoc).toBeUndefined();
        expect(org._topLevelDoc).toBeUndefined();
        expect(org._allChildDocs).toBeUndefined();
        if (org.subOrganizations) {
          for (const child of org.subOrganizations) {
            expect(child._isChild).toBeUndefined();
            expect(child._childDoc).toBeUndefined();
            expect(child._topLevelDoc).toBeUndefined();
          }
        }
      }
    });
  });

  // =========================================================================
  // GET /users/me/orgs — Pagination
  // =========================================================================
  describe('GET /users/me/orgs — Pagination', () => {
    it('returns paginated response with items and total when limit is provided', async () => {
      const { user: owner } = await createAndLoginUser('USER');

      // Create 3 additional orgs
      await createTestOrganization(owner.token, { name: `pag1_${randomSuffix()}` });
      await createTestOrganization(owner.token, { name: `pag2_${randomSuffix()}` });
      await createTestOrganization(owner.token, { name: `pag3_${randomSuffix()}` });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs?limit=2`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body).not.toBeInstanceOf(Array);
      expect(response.body.items).toBeDefined();
      expect(response.body.total).toBeDefined();
      expect(Array.isArray(response.body.items)).toBe(true);
      expect(response.body.items.length).toBeLessThanOrEqual(2);
      expect(response.body.total).toBeGreaterThanOrEqual(4); // personal + 3 created
    });

    it('returns correct page with offset', async () => {
      const { user: owner } = await createAndLoginUser('USER');

      const org1 = await createTestOrganization(owner.token, { name: `offset1_${randomSuffix()}` });
      const org2 = await createTestOrganization(owner.token, { name: `offset2_${randomSuffix()}` });

      const page1 = await request(app)
        .get(`${BASE_PATH}/users/me/orgs?limit=1&offset=0`)
        .set('Authorization', `Bearer ${owner.token}`);

      const page2 = await request(app)
        .get(`${BASE_PATH}/users/me/orgs?limit=1&offset=1`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(page1.status).toBe(200);
      expect(page2.status).toBe(200);
      expect(page1.body.items.length).toBe(1);
      expect(page2.body.items.length).toBe(1);
      // Different items on different pages
      expect(page1.body.items[0].id).not.toBe(page2.body.items[0].id);
    });

    it('returns empty items when offset exceeds total', async () => {
      const { user: owner } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs?limit=10&offset=1000`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.items).toEqual([]);
      expect(response.body.total).toBeGreaterThanOrEqual(1);
    });

    it('returns plain array when no pagination params are provided', async () => {
      const { user } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
    });

    it('total count reflects all top-level orgs including personal', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      await createTestOrganization(owner.token, { name: `total1_${randomSuffix()}` });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs?limit=1`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.total).toBeGreaterThanOrEqual(2); // personal + at least 1 created
    });

    it('paginates top-level orgs, not memberships — sub-orgs do not reduce page count', async () => {
      const { user: owner } = await createAndLoginUser('USER');

      // Create parent with 2 children (3 memberships, but only 1 top-level)
      const parent = await createTestOrganization(owner.token, { name: `ppag_${randomSuffix()}` });
      await createTestOrganization(owner.token, { name: `ppagchild1_${randomSuffix()}`, _parentId: parent.id });
      await createTestOrganization(owner.token, { name: `ppagchild2_${randomSuffix()}`, _parentId: parent.id });

      // Create 2 more top-level orgs
      await createTestOrganization(owner.token, { name: `tpag1_${randomSuffix()}` });
      await createTestOrganization(owner.token, { name: `tpag2_${randomSuffix()}` });

      // Total top-level: 1 personal + 1 parent + 2 top-level = 4
      const response = await request(app)
        .get(`${BASE_PATH}/users/me/orgs?limit=3`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.items).toBeDefined();
      expect(response.body.items.length).toBe(3);
      expect(response.body.total).toBe(4);

      // The parent must appear with its 2 children nested
      const parentInResponse = response.body.items.find((o: any) => o.id === parent.id);
      expect(parentInResponse).toBeDefined();
      expect(parentInResponse.subOrganizations.length).toBe(2);
    });
  });
});
