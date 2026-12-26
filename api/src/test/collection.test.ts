import dotenv from 'dotenv';
import request from 'supertest';
import fs from 'fs/promises';
import unzipper from 'unzipper';
import { afterAll, beforeAll, afterEach, describe, expect, it } from 'vitest';
import { shutdownApp, TestApp } from './utils/testApp';
import { createAndLoginUser, createTestUser, deleteTestUser } from './utils/users/userTestUtils';
import { createCollectionForOrganization, createTestCollection, createTestCollectionWithPricings } from './utils/collections/collectionTestUtils';
import { createBulkZipFixture, removeTempPaths } from './utils/pricingFixtures';
import { createPricingForOrganization, forkPricingIntoOrganization } from './utils/pricings/pricingTestUtils';
import PricingCollectionMongoose from '../main/repositories/mongoose/models/PricingCollectionMongoose';
import PricingMongoose from '../main/repositories/mongoose/models/PricingMongoose';
import testContainer from './utils/config/testContainer';
import { BASE_PATH } from './utils/config/variables';
import { randomSuffix } from './utils/helpers';
import { LeanUser } from '../main/types/models/User';
import { createMembership, createOrgScopedPermission } from './utils/organizations';
import { createEntityScopedPermission } from './utils/organizations/organizationTestUtils';
import EntityPermissionMongoose from '../main/repositories/mongoose/models/EntityPermissionMongoose';
import { generateSlug } from '../main/utils/slug-manager';
import mongoose from 'mongoose';

dotenv.config();

describe('Pricing Collections API integration', () => {
  let app: TestApp;
  const adminUser: LeanUser = testContainer.resolve('adminUser');
  const testUser: LeanUser = testContainer.resolve('testUser');
  const usersToDelete: Set<string> = testContainer.resolve('usersToDelete');
  const generatedFilesToDelete: Set<string> = testContainer.resolve('generatedFilesToDelete');
  const collectionIdsToDelete: Set<string> = testContainer.resolve('collectionIdsToDelete');

  beforeAll(async () => {
    app = testContainer.resolve('app');
  });

  afterEach(async () => {
    for (const username of usersToDelete) {
      await deleteTestUser(username);
    }
    usersToDelete.clear();

    for (const filePath of generatedFilesToDelete) {
      await fs.rm(filePath, { force: true });
    }
    generatedFilesToDelete.clear();

    for (const collectionId of collectionIdsToDelete) {
      await PricingCollectionMongoose.deleteOne({ _id: collectionId });
    }
    collectionIdsToDelete.clear();
  });

  afterAll(async () => {
    await shutdownApp();
  });

  describe('GET /api/v1/collections', () => {
    it('includes legacy public collections whose private flag is missing', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const legacyId = new mongoose.Types.ObjectId();

      // Simulate documents created before `private` was added. Mongoose
      // defaults do not run for raw imports/seeders.
      await PricingCollectionMongoose.collection.insertOne({
        _id: legacyId,
        name: 'IEEE TSC 2025',
        slug: 'ieee-tsc-2025',
        _organizationId: new mongoose.Types.ObjectId(organizationId),
      });
      collectionIdsToDelete.add(legacyId.toString());

      const response = await request(app)
        .get(`${BASE_PATH}/collections?name=IEEE%20TSC%202025`);

      expect(response.status).toBe(200);
      expect(response.body.collections.map((collection: any) => collection.name)).toContain('IEEE TSC 2025');
    });

    it('returns 200 and paginated collections list with limit and offset', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      for (let i = 0; i < 5; i++) {
        await createTestCollection({ _organizationId: organizationId });
      }
      
      const response = await request(app)
        .get(`${BASE_PATH}/collections?limit=2&offset=0`);

      expect(response.status).toBe(200);
      expect(response.body).toBeDefined();
      expect(Array.isArray(response.body.collections)).toBe(true);
      expect(response.body.collections.length).toBe(2);
      expect(response.body.total).toBe(5);
    });

    it('returns empty collections when offset exceeds total', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      for (let i = 0; i < 3; i++) {
        await createTestCollection({ _organizationId: organizationId });
      }

      const response = await request(app)
        .get(`${BASE_PATH}/collections?limit=10&offset=10`);

      expect(response.status).toBe(200);
      expect(response.body.collections.length).toBe(0);
      expect(response.body.total).toBe(3);
    });

    it('returns all collections when limit exceeds total', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      for (let i = 0; i < 3; i++) {
        await createTestCollection({ _organizationId: organizationId });
      }

      const response = await request(app)
        .get(`${BASE_PATH}/collections?limit=100&offset=0`);

      expect(response.status).toBe(200);
      expect(response.body.collections.length).toBe(3);
      expect(response.body.total).toBe(3);
    });

    it('returns correct page when using offset for second page', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const names: string[] = [];
      for (let i = 0; i < 5; i++) {
        const c = await createTestCollection({ _organizationId: organizationId, name: `Collection_${i}` });
        names.push(c.name);
      }

      const page1 = await request(app)
        .get(`${BASE_PATH}/collections?limit=2&offset=0`);
      const page2 = await request(app)
        .get(`${BASE_PATH}/collections?limit=2&offset=2`);

      expect(page1.status).toBe(200);
      expect(page2.status).toBe(200);
      expect(page1.body.collections.length).toBe(2);
      expect(page2.body.collections.length).toBe(2);
      expect(page1.body.total).toBe(5);
      expect(page2.body.total).toBe(5);

      const page1Names = page1.body.collections.map((c: any) => c.name);
      const page2Names = page2.body.collections.map((c: any) => c.name);
      expect(page1Names).not.toEqual(expect.arrayContaining(page2Names));
    });

    it('returns 200 and filters collections by name', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      await createTestCollection({ _organizationId: organizationId, name: 'Alpha Collection' });
      const matchingCollection = await createTestCollection({ _organizationId: organizationId, name: 'Beta Collection' });
      await createTestCollection({ _organizationId: organizationId, name: 'Gamma Collection' });

      const response = await request(app)
        .get(`${BASE_PATH}/collections?name=beta`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.collections)).toBe(true);
      expect(response.body.total).toBe(1);
      expect(response.body.collections.length).toBe(1);
      expect(response.body.collections[0].name).toBe(matchingCollection.name);
    });

    it('returns 200 and filters collections by organizations list', async () => {
      const {organizationId: organizationIdA} = await createTestUser('USER');
      const {organizationId: organizationIdB} = await createTestUser('USER');
      const {organizationId: organizationIdC} = await createTestUser('USER');

      await createTestCollection({ _organizationId: organizationIdA, name: 'Collection A' });
      await createTestCollection({ _organizationId: organizationIdB, name: 'Collection B' });
      await createTestCollection({ _organizationId: organizationIdC, name: 'Collection C' });

      const response = await request(app)
        .get(
          `${BASE_PATH}/collections?organizationIds=${organizationIdA},${organizationIdB}`
        );

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.collections)).toBe(true);
      expect(response.body.total).toBe(2);
      const names = response.body.collections.map((collection: any) => collection.organization.id);
      expect(names).toEqual(expect.arrayContaining([organizationIdA, organizationIdB]));
      expect(names).not.toContain(organizationIdC);
    });

    it('returns 200 and sorts collections by numberOfPricings', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const requester = await createAndLoginUser('USER');

      const zeroPricingsCollection = await createTestCollection({ _organizationId: organizationId, name: 'Zero Pricings' });

      const onePricing = await createPricingForOrganization({ organizationId });
      const onePricingCollection = await createTestCollectionWithPricings(
        { _organizationId: organizationId, name: 'One Pricing' },
        [onePricing.serviceName]
      );

      const twoPricingA = await createPricingForOrganization({ organizationId });
      const twoPricingB = await createPricingForOrganization({ organizationId });
      const twoPricingsCollection = await createTestCollectionWithPricings(
        { _organizationId: organizationId, name: 'Two Pricings' },
        [twoPricingA.serviceName, twoPricingB.serviceName]
      );

      const response = await request(app)
        .get(`${BASE_PATH}/collections?sortBy=numberOfPricings&sort=desc`)
        .set('Authorization', `Bearer ${requester.user.token}`);

      expect(response.status).toBe(200);
      expect(response.body.total).toBe(3);
      expect(response.body.collections.map((collection: any) => collection.name)).toEqual([
        twoPricingsCollection.name,
        onePricingCollection.name,
        zeroPricingsCollection.name,
      ]);
    });
  });

  describe('GET /api/v1/collections/:organizationId', () => {
    it('returns 200 and user collections when owner requests own collections', async () => {
      const { user: owner, organizationId} = await createAndLoginUser('USER');

      await createTestCollection({ _organizationId: organizationId });

      const response = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.collections)).toBe(true);
    });

    it('returns 200 and public collections for other users', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      // create one public and one private collection
      const publicCollection = await createTestCollection({ _organizationId: organizationId });
      const privateCollection = await createTestCollection({ _organizationId: organizationId, private: true });

      const response = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}`)
        .set('Authorization', `Bearer ${testUser.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.collections)).toBe(true);
      // requester should only see public collections
      const names = response.body.collections.map((c: any) => c.name);
      expect(names).toContain(publicCollection.name);
      expect(names).not.toContain(privateCollection.name);
    });

    it('returns 200 and all collections when ADMIN requests another organization', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const publicCollection = await createTestCollection({ _organizationId: organizationId });
      const privateCollection = await createTestCollection({ _organizationId: organizationId, private: true });

      const response = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.collections)).toBe(true);
      const names = response.body.collections.map((c: any) => c.name);
      expect(names).toContain(publicCollection.name);
      expect(names).toContain(privateCollection.name);
    });

    it('returns 200, public collections and correct total number of pricings for other users', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const testPricing1 = await createPricingForOrganization({ organizationId });
      const testPricing2 = await createPricingForOrganization({ organizationId });

      // create one public and one private collection
      const publicCollection = await createTestCollectionWithPricings({ _organizationId: organizationId }, [testPricing1.serviceName, testPricing2.serviceName]);
      const privateCollection = await createTestCollection({ _organizationId: organizationId, private: true });

      const response = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}`)
        .set('Authorization', `Bearer ${testUser.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.collections)).toBe(true);
      // requester should only see public collections
      expect(response.body.collections.length).toBe(1);
      const names = response.body.collections.map((c: any) => c.name);
      expect(names).toContain(publicCollection.name);
      expect(names).not.toContain(privateCollection.name);
      // the public collection should have the correct number of pricings
      expect(response.body.collections[0].numberOfPricings).toBeGreaterThan(1);
    });
  });

  describe('GET /api/v1/collections/:organizationId - numberOfPricings respects permissions', () => {
    it('counts only public pricings for unauthenticated requests', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const publicPricing = await createPricingForOrganization({ organizationId, isPrivate: false });
      const privatePricing = await createPricingForOrganization({ organizationId, isPrivate: true });

      const collection = await createTestCollectionWithPricings(
        { _organizationId: organizationId, name: 'Mixed Collection' },
        [publicPricing.serviceName, privatePricing.serviceName]
      );

      const response = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}`);

      expect(response.status).toBe(200);
      expect(response.body.collections.length).toBe(1);
      expect(response.body.collections[0].numberOfPricings).toBe(1);
    });

    it('counts all pricings for OWNER of the organization', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const publicPricing = await createPricingForOrganization({ organizationId, isPrivate: false });
      const privatePricing = await createPricingForOrganization({ organizationId, isPrivate: true });

      const collection = await createTestCollectionWithPricings(
        { _organizationId: organizationId, name: 'Mixed Collection' },
        [publicPricing.serviceName, privatePricing.serviceName]
      );

      const response = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.collections.length).toBe(1);
      expect(response.body.collections[0].numberOfPricings).toBe(2);
    });

    it('counts all pricings for MEMBER with entity-scoped GET permission on the collection', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      const publicPricing = await createPricingForOrganization({ organizationId, isPrivate: false });
      const privatePricing = await createPricingForOrganization({ organizationId, isPrivate: true });

      const collection = await createTestCollectionWithPricings(
        { _organizationId: organizationId, name: 'Mixed Collection' },
        [publicPricing.serviceName, privatePricing.serviceName]
      );

      await createEntityScopedPermission(member.id, organizationId, collection.slug, 'collection', {
        GET: true,
        PUT: false,
        DELETE: false,
        CREATE: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      expect(response.body.collections.length).toBe(1);
      expect(response.body.collections[0].numberOfPricings).toBe(2);
    });

    it('counts only public pricings for non-member user', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const publicPricing = await createPricingForOrganization({ organizationId, isPrivate: false });
      const privatePricing = await createPricingForOrganization({ organizationId, isPrivate: true });

      await createTestCollectionWithPricings(
        { _organizationId: organizationId, name: 'Mixed Collection' },
        [publicPricing.serviceName, privatePricing.serviceName]
      );

      const response = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}`)
        .set('Authorization', `Bearer ${testUser.token}`);

      expect(response.status).toBe(200);
      const collection = response.body.collections.find((c: any) => c.name === 'Mixed Collection');
      expect(collection).toBeDefined();
      expect(collection.numberOfPricings).toBe(1);
    });

    it('counts all pricings for ADMIN user', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const publicPricing = await createPricingForOrganization({ organizationId, isPrivate: false });
      const privatePricing = await createPricingForOrganization({ organizationId, isPrivate: true });

      await createTestCollectionWithPricings(
        { _organizationId: organizationId, name: 'Mixed Collection' },
        [publicPricing.serviceName, privatePricing.serviceName]
      );

      const response = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      const collection = response.body.collections.find((c: any) => c.name === 'Mixed Collection');
      expect(collection).toBeDefined();
      expect(collection.numberOfPricings).toBe(2);
    });
  });

  describe('GET /api/v1/users/me/collections', () => {
    it('returns 401 with missing Authorization header', async () => {
      const response = await request(app).get(`${BASE_PATH}/users/me/collections`);

      expect(response.status).toBe(401);
      expect(response.body.error).toBeDefined();
    });

    it('returns 200 with empty list when user has no collections', async () => {
      const { user } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/collections`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.collections)).toBe(true);
      expect(response.body.collections.length).toBe(0);
      expect(response.body.total).toBe(0);
    });

    it('returns 200 and paginated collections list from user organizations', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');

      for (let i = 0; i < 5; i++) {
        await createTestCollection({ _organizationId: organizationId });
      }

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/collections?limit=3&offset=0`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.collections)).toBe(true);
      expect(typeof response.body.total).toBe('number');
      expect(response.body.collections.length).toBe(3);
    });

    it('returns 200 and collections from multiple organizations the user belongs to', async () => {
      const { user, organizationId: org1 } = await createAndLoginUser('USER');
      const { organizationId: org2 } = await createTestUser('USER');

      await createMembership(user.id, org2, 'MEMBER');

      await createTestCollection({ _organizationId: org1, name: `Org1_${randomSuffix()}` });
      await createTestCollection({ _organizationId: org2, name: `Org2_${randomSuffix()}` });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/collections`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.collections)).toBe(true);
      expect(response.body.collections.length).toBeGreaterThanOrEqual(2);
      const orgIds = response.body.collections.map((c: any) => c.organization?.id);
      expect(orgIds).toContain(org1);
      expect(orgIds).toContain(org2);
    });

    it('returns 200 and only PUBLIC collections for regular USER in another organization', async () => {
      const { organizationId: otherOrg } = await createTestUser('USER');
      const { user } = await createAndLoginUser('USER');

      await createMembership(user.id, otherOrg, 'MEMBER');

      const publicCollection = await createTestCollection({ _organizationId: otherOrg, private: false });
      await createTestCollection({ _organizationId: otherOrg, private: true });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/collections`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.collections)).toBe(true);
      expect(response.body.collections.length).toBe(1);
      expect(response.body.collections[0].name).toBe(publicCollection.name);
    });

    it('returns 200 and all collections (public + private) when user is OWNER of the organization', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');

      await createTestCollection({ _organizationId: organizationId, private: false });
      await createTestCollection({ _organizationId: organizationId, private: true });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/collections`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(response.body.collections.length).toBe(2);
    });

    it('returns 200 and all collections for ADMIN user across any organization', async () => {
      const { organizationId } = await createTestUser('USER');

      const publicCollection = await createTestCollection({ _organizationId: organizationId, private: false });
      const privateCollection = await createTestCollection({ _organizationId: organizationId, private: true });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/collections`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.collections)).toBe(true);
      expect(response.body.collections.length).toBeGreaterThanOrEqual(2);
      const names = response.body.collections.map((c: any) => c.name);
      expect(names).toContain(publicCollection.name);
      expect(names).toContain(privateCollection.name);
    });

    it('returns 200 and private collection visible via entity-scoped GET permission', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      const privateCollection = await createTestCollection({
        _organizationId: organizationId,
        private: true,
      });

      await createEntityScopedPermission(member.id, organizationId, privateCollection.slug, 'collection', {
        GET: true,
        PUT: false,
        DELETE: false,
        CREATE: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/collections`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      expect(response.body.collections.length).toBe(1);
      expect(response.body.collections[0].id).toBe(privateCollection.id);
    });

    it('returns 200 and only the collections named by collectionIds, as the listing would list them (Recent Collections)', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');
      const { organizationId: memberOrg } = await createTestUser('USER');
      const { organizationId: foreignOrg } = await createTestUser('USER');
      await createMembership(user.id, memberOrg, 'MEMBER');

      const first = await createTestCollection({ _organizationId: organizationId, name: `Recent_${randomSuffix()}` });
      await createTestCollection({ _organizationId: organizationId, private: false });
      const third = await createTestCollection({ _organizationId: organizationId, private: true });
      // Same name and slug as `first`, in another organization of the user: never mistaken for it.
      const twin = await createTestCollection({ _organizationId: memberOrg, name: first.name, private: false });
      const hiddenPrivate = await createTestCollection({ _organizationId: memberOrg, private: true });
      const foreignPublic = await createTestCollection({ _organizationId: foreignOrg, private: false });

      const list = (query: string) =>
        request(app).get(`${BASE_PATH}/users/me/collections?${query}`).set('Authorization', `Bearer ${user.token}`);

      const ids = [first.id, third.id, hiddenPrivate.id, foreignPublic.id];
      const filtered = await list(`collectionIds=${ids.join(',')}`).expect(200);
      expect(filtered.body.collections.map((c: any) => c.id).sort()).toEqual([first.id, third.id].sort());
      expect(filtered.body.total).toBe(2);

      const onlyFirst = await list(`collectionIds=${first.id.toUpperCase()},${first.id}`).expect(200);
      expect(onlyFirst.body.collections.map((c: any) => [c.id, c.organization.id])).toEqual([[first.id, organizationId]]);

      const twinOnly = await list(`collectionIds=${twin.id}`).expect(200);
      expect(twinOnly.body.collections.map((c: any) => [c.id, c.organization.id])).toEqual([[twin.id, memberOrg]]);

      const unfiltered = await list('limit=50').expect(200);
      expect(unfiltered.body.total).toBe(4);

      await list('collectionIds=not-a-collection-id').expect(422);
      const tooMany = Array.from({ length: 101 }, (_, i) => i.toString(16).padStart(24, '0'));
      await list(`collectionIds=${tooMany.join(',')}`).expect(422);
    });

    it('returns 200 and filtered collection list when name query parameter is provided', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');

      const targetCollection = await createTestCollection({
        _organizationId: organizationId,
        name: `MyTarget_${randomSuffix()}`,
      });

      await createTestCollection({
        _organizationId: organizationId,
        name: `Other_${randomSuffix()}`,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/collections?name=${encodeURIComponent(targetCollection.name)}`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.collections)).toBe(true);
      expect(response.body.collections.length).toBe(1);
      expect(response.body.collections[0].name).toBe(targetCollection.name);
    });

    it('returns 200 with correct collection response structure', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');

      await createTestCollection({ _organizationId: organizationId, private: false });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/collections?limit=1&offset=0`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(typeof response.body.total).toBe('number');
      expect(response.body.collections.length).toBe(1);

      const collection = response.body.collections[0];
      expect(collection.id).toBeDefined();
      expect(collection.name).toBeDefined();
      expect(collection.organization).toBeDefined();
      expect(collection.organization.id).toBeDefined();
      expect(typeof collection.numberOfPricings).toBe('number');
    });

    it('returns 200 with all GET-permitted collections when writableOnly is not set', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      const getOnlyCollection = await createTestCollection({
        _organizationId: organizationId,
        name: `GetOnly_${randomSuffix()}`,
        private: true,
      });

      const getPutCollection = await createTestCollection({
        _organizationId: organizationId,
        name: `GetPut_${randomSuffix()}`,
        private: true,
      });

      await createEntityScopedPermission(member.id, organizationId, getOnlyCollection.slug, 'collection', {
        GET: true,
        PUT: false,
        DELETE: false,
        CREATE: false,
      });

      await createEntityScopedPermission(member.id, organizationId, getPutCollection.slug, 'collection', {
        GET: true,
        PUT: true,
        DELETE: false,
        CREATE: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/collections`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      expect(response.body.collections.length).toBe(2);
      const names = response.body.collections.map((c: any) => c.name);
      expect(names).toContain(getOnlyCollection.name);
      expect(names).toContain(getPutCollection.name);
    });

    it('returns 200 with only GET+PUT permitted collections when writableOnly=true', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      const getOnlyCollection = await createTestCollection({
        _organizationId: organizationId,
        name: `GetOnly_${randomSuffix()}`,
        private: true,
      });

      const getPutCollection = await createTestCollection({
        _organizationId: organizationId,
        name: `GetPut_${randomSuffix()}`,
        private: true,
      });

      await createEntityScopedPermission(member.id, organizationId, getOnlyCollection.slug, 'collection', {
        GET: true,
        PUT: false,
        DELETE: false,
        CREATE: false,
      });

      await createEntityScopedPermission(member.id, organizationId, getPutCollection.slug, 'collection', {
        GET: true,
        PUT: true,
        DELETE: false,
        CREATE: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/collections?writableOnly=true`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      expect(response.body.collections.length).toBe(1);
      expect(response.body.collections[0].name).toBe(getPutCollection.name);
    });

    it('leaves out public collections a MEMBER can see but not edit when writableOnly=true', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      const publicCollection = await createTestCollection({
        _organizationId: organizationId,
        name: `Public_${randomSuffix()}`,
        private: false,
      });

      const editableCollection = await createTestCollection({
        _organizationId: organizationId,
        name: `Editable_${randomSuffix()}`,
        private: false,
      });

      await createEntityScopedPermission(member.id, organizationId, editableCollection.slug, 'collection', {
        GET: true,
        PUT: true,
        DELETE: false,
        CREATE: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/collections?organizationIds=${organizationId}&writableOnly=true`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      const names = response.body.collections.map((c: any) => c.name);
      expect(names).toEqual([editableCollection.name]);
      expect(names).not.toContain(publicCollection.name);
    });

    it('does not treat a writable collection as writable in another organization with the same slug when writableOnly=true', async () => {
      const { organizationId: firstOrgId } = await createTestUser('USER');
      const { organizationId: secondOrgId } = await createTestUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, firstOrgId, 'MEMBER');
      await createMembership(member.id, secondOrgId, 'MEMBER');

      const sharedName = `Shared_${randomSuffix()}`;
      const editableCollection = await createTestCollection({ _organizationId: firstOrgId, name: sharedName, private: true });
      await createTestCollection({ _organizationId: secondOrgId, name: sharedName, private: true });

      await createEntityScopedPermission(member.id, firstOrgId, editableCollection.slug, 'collection', {
        GET: true,
        PUT: true,
        DELETE: false,
        CREATE: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/collections?organizationIds=${firstOrgId},${secondOrgId}&writableOnly=true`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      expect(response.body.collections.map((c: any) => c.organization.id)).toEqual([firstOrgId]);
    });

    it('returns 200 with all collections for OWNER when writableOnly=true', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');

      const privateCollection = await createTestCollection({
        _organizationId: organizationId,
        name: `Private_${randomSuffix()}`,
        private: true,
      });

      const publicCollection = await createTestCollection({
        _organizationId: organizationId,
        name: `Public_${randomSuffix()}`,
        private: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/collections?writableOnly=true`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(response.body.collections.length).toBe(2);
      const names = response.body.collections.map((c: any) => c.name);
      expect(names).toContain(privateCollection.name);
      expect(names).toContain(publicCollection.name);
    });
  });

  describe('POST /api/v1/collections/:organizationId', () => {
    it('Return 201 when user with requested organizationId tries to create a collection', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const payload = {
        name: `Collection_${randomSuffix()}`,
        description: 'A test collection',
        private: false,
      };

      const res = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send(payload);

      expect(res.status).toBe(201);
      if (res.body._id) collectionIdsToDelete.add(res.body._id);
    });

    it('Return 201 when providing pricings list', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const p1 = await createPricingForOrganization({ organizationId });
      const p2 = await createPricingForOrganization({ organizationId });

      const payload = {
        name: `CollectionWithPricings_${randomSuffix()}`,
        description: 'Collection that references existing pricings',
        private: false,
        pricings: [p1.serviceName, p2.serviceName],
      };

      const res = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send(payload);

      expect(res.status).toBe(201);
      // response should include the linked pricings
      expect(Array.isArray(res.body.data.pricings)).toBe(true);
      const linkedNames = res.body.data.pricings.map((p: any) => p.name ?? p);
      expect(linkedNames).toEqual(expect.arrayContaining([p1.serviceName, p2.serviceName]));
    });

    it('Return 201 when ADMIN creates a collection for another user', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const payload = {
        name: `Collection_${randomSuffix()}`,
        description: 'A test collection',
        private: false,
      };

      const res = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send(payload);

      expect(res.status).toBe(201);
      if (res.body._id) collectionIdsToDelete.add(res.body._id);
    });

    it('returns 403 when USER tries to create a collection for another user', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { organizationId } = await createAndLoginUser('USER');

      const payload = { name: `Collection_${randomSuffix()}`, private: false };

      const res = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send(payload);

      expect(res.status).toBe(403);
    });

    it('returns 422 when required fields are missing', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const res = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          description: 'no name',
        });
      expect(res.status).toBe(422);
      expect(Array.isArray(res.body.errors)).toBe(true);
    });
  });

  describe('POST /api/v1/collections/:organizationId/bulk', () => {
    it('accepts a zip file and creates a collection from bulk pricings', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { zipPath, tempPaths } = await createBulkZipFixture();
      generatedFilesToDelete.add(zipPath);

      const res = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}/bulk`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('name', `BulkCollection_${randomSuffix()}`)
        .field('description', 'Collection created from bulk upload')
        .field('private', 'false')
        .attach('zip', zipPath);

      expect(res.status).toBe(201);
      // The fixture's broken YAML comes back with why, as a message the upload checklist can show.
      expect(res.body.pricingsWithErrors).toHaveLength(1);
      expect(res.body.pricingsWithErrors[0].name).toBe('invalid/invalid.yml');
      expect(typeof res.body.pricingsWithErrors[0].error).toBe('string');
      expect(res.body.pricingsWithErrors[0].error.length).toBeGreaterThan(0);
      if (res.body._id) collectionIdsToDelete.add(res.body._id);
      await removeTempPaths(tempPaths);
    });
  });

  describe('POST /api/v1/collections/:organizationId/:collectionSlug', () => {
    it('Return 200 and success message when adding own pricing to a valid collection.', async () => {
      const { user: owner, organizationId} = await createAndLoginUser('USER');

      const collection = await createCollectionForOrganization(organizationId);

      const { serviceName } = await createPricingForOrganization({
        organizationId,
        serviceName: `pricing_${randomSuffix()}`,
        version: '1.0.0',
      });

      const response = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}/${collection.slug}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ pricingSlug: serviceName });

      expect(response.status).toBe(200);
      expect(response.body.message).toBeDefined();
    });

    it('Return 404 and error object when pricing does not exist for authenticated user.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const collection = await createCollectionForOrganization(organizationId);

      const response = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}/${collection.slug}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ pricingSlug: `nonexistent_${randomSuffix()}` });

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('Return 401 and error object with missing Authorization header.', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const collection = await createCollectionForOrganization(organizationId);

      const response = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}/${collection.slug}`)
        .send({ pricingSlug: 'any-pricing' });

      expect(response.status).toBe(401);
      expect(response.body.error).toBeDefined();
    });

    it('Return 200 when MEMBER has PUT on the pricing and the private collection.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      const collection = await createTestCollection({
        _organizationId: organizationId,
        private: true,
      });

      await createEntityScopedPermission(member.id, organizationId, collection.slug, 'collection', {
        GET: true,
        PUT: true,
        DELETE: false,
        CREATE: false,
      });

      const { serviceName } = await createPricingForOrganization({
        organizationId,
        serviceName: `pricing_${randomSuffix()}`,
        version: '1.0.0',
      });

      await createEntityScopedPermission(member.id, organizationId, serviceName, 'pricing', { GET: true, PUT: true, DELETE: false, CREATE: false });

      const response = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}/${collection.slug}`)
        .set('Authorization', `Bearer ${member.token}`)
        .send({ pricingSlug: serviceName });

      expect(response.status).toBe(200);
      expect(response.body.message).toBeDefined();
    });

    it('Return 403 when MEMBER has no PUT permission on a private collection.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      const collection = await createTestCollection({
        _organizationId: organizationId,
        private: true,
      });

      await createEntityScopedPermission(member.id, organizationId, collection.slug, 'collection', {
        GET: true,
        PUT: false,
        DELETE: false,
        CREATE: false,
      });

      const { serviceName } = await createPricingForOrganization({
        organizationId,
        serviceName: `pricing_${randomSuffix()}`,
        version: '1.0.0',
      });

      const response = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}/${collection.slug}`)
        .set('Authorization', `Bearer ${member.token}`)
        .send({ pricingSlug: serviceName });

      expect(response.status).toBe(403);
      expect(response.body.error).toContain('PERMISSION ERROR');
    });

    it('Return 403 when MEMBER has GET but not PUT permission on a private collection.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      const collection = await createTestCollection({
        _organizationId: organizationId,
        private: true,
      });

      await createEntityScopedPermission(member.id, organizationId, collection.slug, 'collection', {
        GET: true,
        PUT: false,
        DELETE: false,
        CREATE: false,
      });

      const { serviceName } = await createPricingForOrganization({
        organizationId,
        serviceName: `pricing_${randomSuffix()}`,
        version: '1.0.0',
      });

      const response = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}/${collection.slug}`)
        .set('Authorization', `Bearer ${member.token}`)
        .send({ pricingSlug: serviceName });

      expect(response.status).toBe(403);
      expect(response.body.error).toContain('PERMISSION ERROR');
    });

    it('Return 200 when the collection already holds a pricing version without analytics.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const collection = await createCollectionForOrganization(organizationId);

      // A version whose analytics were never stored, as left by older publishes.
      const broken = await createPricingForOrganization({ organizationId });
      await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}/${collection.slug}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ pricingSlug: broken.serviceName })
        .expect(200);
      await PricingMongoose.collection.updateOne(
        { _id: new mongoose.Types.ObjectId(broken.id) },
        { $unset: { analytics: 1 } }
      );

      const { serviceName } = await createPricingForOrganization({ organizationId });
      const response = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}/${collection.slug}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ pricingSlug: serviceName });

      expect(response.status, JSON.stringify(response.body)).toBe(200);

      const detail = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}/${collection.slug}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(detail.status).toBe(200);
      expect(detail.body.analytics.evolutionOfPlans.values.every(Number.isFinite)).toBe(true);
    });

    it('Return 200 when adding a pricing version without analytics.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const collection = await createCollectionForOrganization(organizationId);
      const broken = await createPricingForOrganization({ organizationId });
      await PricingMongoose.collection.updateOne(
        { _id: new mongoose.Types.ObjectId(broken.id) },
        { $unset: { analytics: 1 } }
      );

      const response = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}/${collection.slug}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ pricingSlug: broken.serviceName });

      expect(response.status, JSON.stringify(response.body)).toBe(200);
    });

    it('Return 200 when OWNER adds pricing to any collection.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const collection = await createTestCollection({
        _organizationId: organizationId,
        private: true,
      });

      const { serviceName } = await createPricingForOrganization({
        organizationId,
        serviceName: `pricing_${randomSuffix()}`,
        version: '1.0.0',
      });

      const response = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}/${collection.slug}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ pricingSlug: serviceName });

      expect(response.status).toBe(200);
      expect(response.body.message).toBeDefined();
    });
  });

  // Forking parses and analyses the source YAML: slower than the 5s default.
  describe('Forked pricings in collections', { timeout: 20000 }, () => {
    const forkIntoNewOrganization = async () => {
      const { user: sourceOwner, organizationId: sourceOrganizationId } = await createAndLoginUser('USER');
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const source = await createPricingForOrganization({ organizationId: sourceOrganizationId });

      // The origin lives in a collection of its own organization, as most public pricings do.
      const sourceCollection = await createCollectionForOrganization(sourceOrganizationId);
      await request(app)
        .post(`${BASE_PATH}/collections/${sourceOrganizationId}/${sourceCollection.slug}`)
        .set('Authorization', `Bearer ${sourceOwner.token}`)
        .send({ pricingSlug: source.serviceName })
        .expect(200);

      const fork = await forkPricingIntoOrganization({
        token: owner.token,
        sourceOrganizationId,
        sourceSlug: source.serviceName,
        sourceVersion: source.version,
        targetOrganizationId: organizationId,
        name: `Forked ${randomSuffix()}`,
      });

      return { owner, organizationId, fork };
    };

    const collectionPricingSlugs = async (organizationId: string, collectionSlug: string, token: string) => {
      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}?collection=${collectionSlug}`)
        .set('Authorization', `Bearer ${token}`);
      expect(response.status).toBe(200);
      return response.body.pricings.map((p: any) => p.slug);
    };

    it('Return 200 and move the fork into the collection when adding a forked pricing.', async () => {
      const { owner, organizationId, fork } = await forkIntoNewOrganization();
      const collection = await createCollectionForOrganization(organizationId);

      const response = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}/${collection.slug}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ pricingSlug: fork.slug });

      expect(response.status).toBe(200);
      expect(await collectionPricingSlugs(organizationId, collection.slug, owner.token)).toEqual([fork.slug]);
    });

    it('List the fork among the organization pricings without a collection, and create a collection with it.', async () => {
      const { owner, organizationId, fork } = await forkIntoNewOrganization();

      // What the collection form offers to pick from.
      const unassigned = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}?excludePricingsInCollection=true&limit=500`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(unassigned.status).toBe(200);
      expect(unassigned.body.pricings.map((p: any) => p.slug)).toContain(fork.slug);

      const response = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: `ForkCollection_${randomSuffix()}`, private: false, pricings: [fork.slug] });

      expect(response.status).toBe(201);
      if (response.body.id) collectionIdsToDelete.add(response.body.id);
      expect(await collectionPricingSlugs(organizationId, response.body.slug, owner.token)).toEqual([fork.slug]);
    });

    it('Accept a pricing with independent PUT in every collection a MEMBER is offered as writable.', async () => {
      const { organizationId, fork } = await forkIntoNewOrganization();
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');
      await createEntityScopedPermission(member.id, organizationId, fork.slug, 'pricing', { GET: true, PUT: true, DELETE: false, CREATE: false });

      await createTestCollection({ _organizationId: organizationId, private: false });
      const editable = await createTestCollection({ _organizationId: organizationId, private: true });
      await createEntityScopedPermission(member.id, organizationId, editable.slug, 'collection', {
        GET: true,
        PUT: true,
        DELETE: false,
        CREATE: false,
      });

      // The "Add to collection" dialog lists these, then posts to the one picked.
      const offered = await request(app)
        .get(`${BASE_PATH}/users/me/collections?organizationIds=${organizationId}&writableOnly=true`)
        .set('Authorization', `Bearer ${member.token}`);
      expect(offered.status).toBe(200);
      expect(offered.body.collections.map((c: any) => c.slug)).toEqual([editable.slug]);

      for (const collection of offered.body.collections) {
        const response = await request(app)
          .post(`${BASE_PATH}/collections/${organizationId}/${collection.slug}`)
          .set('Authorization', `Bearer ${member.token}`)
          .send({ pricingSlug: fork.slug });
        expect(response.status, JSON.stringify(response.body)).toBe(200);
      }
    });
  });

  describe('GET /api/v1/collections/:organizationId/:collectionName', () => {
    it('returns 200 and collection details without authentication', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const collection = await createTestCollection({ _organizationId: organizationId });

      const res = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(collection.slug)}`);

      expect(res.status).toBe(200);
      expect(res.body.name).toBe(collection.name);
    });
    
    it('returns 200 and collection details for owner', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const collection = await createTestCollection({ _organizationId: organizationId });

      const res = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(collection.slug)}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(res.status).toBe(200);
      expect(res.body.name).toBe(collection.name);
    });
    
    it('returns 200 and collection details with lastUpdate for owner', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const testPricing = await createPricingForOrganization({ organizationId: organizationId });

      const collection = await createTestCollectionWithPricings({ _organizationId: organizationId }, [testPricing.serviceName]);

      const res = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(collection.slug)}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(res.status).toBe(200);
      expect(res.body.name).toBe(collection.name);
      expect(res.body.lastUpdate).toBeDefined();
    });
    
    it('returns 200 and collection with exact name', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const collection1 = await createTestCollection({ _organizationId: organizationId, name: `Test Collection` });
      await createTestCollection({ _organizationId: organizationId, name: `Test Collection 2` });

      const res = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(collection1.slug)}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(res.status).toBe(200);
      expect(res.body.name).toBe(collection1.name);
    });

    it('returns 404 for non-existing collection', async () => {
      const res = await request(app)
        .get(`${BASE_PATH}/collections/${testUser.username}/nonexistent`)
        .set('Authorization', `Bearer ${testUser.token}`);

      expect(res.status).toBe(404);
    });
  });

  describe('PUT /api/v1/collections/:organizationId/:collectionName', () => {
    it('Return 200 and allows owner to update collection metadata', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const collection = await createTestCollection({ _organizationId: organizationId });

      const res = await request(app)
        .put(`${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(collection.slug)}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ description: 'Updated description' });

      expect(res.status).toBe(200);
      expect(res.body.name).toBe(collection.name);
    });
    
    it('Return 200 and allows owner to update collection name', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const collection = await createTestCollection({ _organizationId: organizationId });

      const res = await request(app)
        .put(`${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(collection.slug)}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: 'Updated Collection Name' });

      expect(res.status).toBe(200);
      expect(res.body.name).toBe('Updated Collection Name');
    });
    
    it('Return 200 and allows owner to update name of bulk created collection', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { zipPath, tempPaths } = await createBulkZipFixture();
      generatedFilesToDelete.add(zipPath);

      const resCreate = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}/bulk`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('name', `BulkCollection_${randomSuffix()}`)
        .field('description', 'Collection created from bulk upload')
        .field('private', 'false')
        .attach('zip', zipPath);

      const res = await request(app)
        .put(`${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(resCreate.body.collection.slug)}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: 'Updated Collection Name' });

      expect(res.status).toBe(200);
      expect(res.body.name).toBe('Updated Collection Name');

      if (resCreate.body._id) collectionIdsToDelete.add(resCreate.body._id);
      await removeTempPaths(tempPaths);
    });
    
    it('Return 200 and allows ADMIN to update other user collection metadata', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const collection = await createTestCollection({ _organizationId: organizationId });

      const res = await request(app)
        .put(`${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(collection.slug)}`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ private: true });

      expect(res.status).toBe(200);
      expect(res.body.private).toBe(true);
    });

    it('returns 403 when USER tries to update another user collection', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { user: requester } = await createAndLoginUser('USER');

      const collection = await createTestCollection({ _organizationId: organizationId });

      const res = await request(app)
        .put(`${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(collection.slug)}`)
        .set('Authorization', `Bearer ${requester.token}`)
        .send({ description: 'malicious update' });

      expect(res.status).toBe(403);
    });
  });

  describe('DELETE /api/v1/collections/:organizationId/:collectionName', () => {
    it('Return 200 and allows owner to delete own collection', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const collection = await createTestCollection({ _organizationId: organizationId });

      const res = await request(app)
        .delete(`${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(collection.slug)}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(res.status).toBe(200);
    });
    
    it('Return 200 and allows ADMIN to delete any collection', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const collection = await createTestCollection({ _organizationId: organizationId });

      const res = await request(app)
        .delete(`${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(collection.slug)}`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(res.status).toBe(200);
    });
    
    it('Return 200 and also remove all pricings when deleting a collection', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const testPricing1 = await createPricingForOrganization({ organizationId: organizationId });
      const testPricing2 = await createPricingForOrganization({ organizationId: organizationId });

      const collection = await createTestCollectionWithPricings({ _organizationId: organizationId }, [testPricing1.serviceName, testPricing2.serviceName]);

      const res = await request(app)
        .delete(`${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(collection.slug)}?cascade=true`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(res.status).toBe(200);
      expect(res.body.message).toBe('Successfully deleted.');
      // the pricings that belonged to the collection should also be deleted
      const resGet1 = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}/${testPricing1.serviceName}`)
        .set('Authorization', `Bearer ${adminUser.token}`);
      expect(resGet1.status).toBe(404);
      const resGet2 = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}/${testPricing2.serviceName}`)
        .set('Authorization', `Bearer ${adminUser.token}`);
      expect(resGet2.status).toBe(404);
    });

    it('Return 200 when deleting an empty collection with cascade=true', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const collection = await createTestCollection({ _organizationId: organizationId });

      const res = await request(app)
        .delete(`${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(collection.slug)}?cascade=true`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(res.status).toBe(200);
      expect(res.body.message).toBe('Successfully deleted.');

      const resGet = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(collection.slug)}`)
        .set('Authorization', `Bearer ${adminUser.token}`);
      expect(resGet.status).toBe(404);
    });

    it('returns 403 when USER tries to delete another user collection', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { user: requester } = await createAndLoginUser('USER');

      const collection = await createTestCollection({ _organizationId: organizationId });
      collectionIdsToDelete.add(collection.id);

      const res = await request(app)
        .delete(`${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(collection.slug)}`)
        .set('Authorization', `Bearer ${requester.token}`);

      expect(res.status).toBe(403);
    });
  });

  describe('DELETE /api/v1/collections/:organizationId/:collectionName/pricings/:pricingName', () => {
    it('returns 200 and removes a pricing from the collection for its owner', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const pricingToRemove = await createPricingForOrganization({ organizationId, serviceName: 'My Test Pricing' });
      const pricingToKeep = await createPricingForOrganization({ organizationId });

      const createdCollection = await createTestCollectionWithPricings(
        { _organizationId: organizationId },
        [pricingToRemove.serviceName, pricingToKeep.serviceName]
      );

      const pricingSlug = generateSlug(pricingToRemove.serviceName);
      const res = await request(app)
        .delete(
          `${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(createdCollection.slug)}/pricings/${encodeURIComponent(pricingSlug)}`
        )
        .set('Authorization', `Bearer ${owner.token}`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ message: 'Pricing removed from collection successfully.' });

      const refreshedCollection = await request(app)
        .get(
          `${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(createdCollection.slug)}`
        )
        .set('Authorization', `Bearer ${owner.token}`);

      expect(refreshedCollection.status).toBe(200);
      expect(Array.isArray(refreshedCollection.body.data.pricings)).toBe(true);

      const remainingNames = refreshedCollection.body.data.pricings.map((pricing: any) => pricing.name);
      expect(remainingNames).toContain(pricingToKeep.serviceName);
      expect(remainingNames).not.toContain(pricingToRemove.serviceName);
    });

    it('returns 404 when the pricing does not belong to the specified collection', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const pricingToRemove = await createPricingForOrganization({ organizationId });
      const sourceCollection = await createTestCollectionWithPricings(
        { _organizationId: organizationId },
        [pricingToRemove.serviceName]
      );
      const targetCollection = await createTestCollection({ _organizationId: organizationId });

      if ((sourceCollection as any)?._id) {
        collectionIdsToDelete.add((sourceCollection as any)._id);
      }

      const res = await request(app)
        .delete(
          `${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(targetCollection.name)}/pricings/${encodeURIComponent(pricingToRemove.serviceName)}`
        )
        .set('Authorization', `Bearer ${owner.token}`);

      expect(res.status).toBe(404);
    });

    it('returns 403 when another authenticated user tries to remove the pricing', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { user: requester } = await createAndLoginUser('USER');

      const pricingToRemove = await createPricingForOrganization({ organizationId });
      const createdCollection = await createTestCollectionWithPricings(
        { _organizationId: organizationId },
        [pricingToRemove.serviceName]
      );

      if ((createdCollection as any)?._id) {
        collectionIdsToDelete.add((createdCollection as any)._id);
      }

      const res = await request(app)
        .delete(
          `${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(createdCollection.slug)}/pricings/${encodeURIComponent(pricingToRemove.serviceName)}`
        )
        .set('Authorization', `Bearer ${requester.token}`);

      expect(res.status).toBe(403);
    });
  });

  describe('GET /api/v1/collections/:organizationId/:collectionName/download', () => {
    it('Returns 200 and zip content for existing collection', async () => {
      const {user: owner, organizationId} = await createAndLoginUser('USER');

      const testPricing1 = await createPricingForOrganization({ organizationId });
      const testPricing2 = await createPricingForOrganization({ organizationId });

      const collection = await createTestCollectionWithPricings({ _organizationId: organizationId }, [testPricing1.serviceName, testPricing2.serviceName]);

      const res = await request(app)
        .get(
          `${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(collection.slug)}/download`
        )
        .set('Authorization', `Bearer ${owner.token}`)
        .buffer(true)
        .parse((resStream, cb) => {
          const chunks: Buffer[] = [];
          resStream.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
          resStream.on('end', () => cb(null, Buffer.concat(chunks)));
        });

      expect(res.status).toBe(200);
      expect(res.header['content-type']).toMatch(/zip|application\/zip/);

      const zipBuffer: Buffer = res.body instanceof Buffer ? res.body : Buffer.from(res.body);
      const directory = await unzipper.Open.buffer(zipBuffer);
      const fileNames = directory.files.map(f => f.path);

      expect(fileNames).toEqual(
        expect.arrayContaining([
          `${testPricing1.serviceName}/${testPricing1.version}.yml`,
          `${testPricing2.serviceName}/${testPricing2.version}.yml`,
        ])
      );
    });
    
    it('Returns 400 if existing is empty', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const collection = await createTestCollection({ _organizationId: organizationId });

      const res = await request(app)
        .get(
          `${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(collection.slug)}/download`
        )
        .set('Authorization', `Bearer ${owner.token}`);

      expect(res.status).toBe(400);
      expect(res.body.error).toBeDefined();
    });
    
    it('Returns 404 if collection is private and the caller may not see it', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const collection = await createTestCollection({ _organizationId: organizationId, private: true });

      const res = await request(app)
        .get(
          `${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(collection.slug)}/download`
        )
        .set('Authorization', `Bearer ${testUser.token}`);

      // Answered like a missing collection, so its existence is not revealed.
      expect(res.status).toBe(404);
      expect(res.body.error).toBeDefined();
    });
    
    it('Returns 404 if collection does not exist', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const res = await request(app)
        .get(
          `${BASE_PATH}/collections/${organizationId}/non-existent/download`
        )
        .set('Authorization', `Bearer ${owner.token}`);

      expect(res.status).toBe(404);
      expect(res.body.error).toBeDefined();
    });
  });

  describe('Auto-grant permissions on collection creation for MEMBER', () => {
    it('Return 201 and auto-grant full permissions when MEMBER creates a new collection.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      await createOrgScopedPermission(member.id, organizationId, 'collection', {
        GET: false,
        PUT: false,
        DELETE: false,
        CREATE: true,
      });

      const collectionName = `collection_${randomSuffix()}`;

      const response = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}`)
        .set('Authorization', `Bearer ${member.token}`)
        .send({ name: collectionName, private: false });

      expect(response.status).toBe(201);

      const slug = response.body.slug;
      const permission = await EntityPermissionMongoose.findOne({
        _userId: member.id,
        _organizationId: organizationId,
        entityType: 'collection',
        entitySlug: slug,
      });

      expect(permission).toBeDefined();
      expect((permission!.permissions as any).GET).toBe(true);
      expect((permission!.permissions as any).PUT).toBe(true);
      expect((permission!.permissions as any).DELETE).toBe(true);
      expect((permission!.permissions as any).CREATE).toBe(true);
    });

    it('Return 201 and NOT auto-grant permissions when OWNER creates a collection.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const collectionName = `collection_${randomSuffix()}`;

      const response = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: collectionName, private: false });

      expect(response.status).toBe(201);

      const slug = response.body.slug;
      const permission = await EntityPermissionMongoose.findOne({
        _userId: owner.id,
        _organizationId: organizationId,
        entityType: 'collection',
        entitySlug: slug,
      });

      expect(permission).toBeNull();
    });

    it('Return 201 and MEMBER can access private collection with auto-granted permissions.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      await createOrgScopedPermission(member.id, organizationId, 'collection', {
        GET: false,
        PUT: false,
        DELETE: false,
        CREATE: true,
      });

      const collectionName = `collection_${randomSuffix()}`;

      const postResponse = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}`)
        .set('Authorization', `Bearer ${member.token}`)
        .send({ name: collectionName, private: true });

      expect(postResponse.status).toBe(201);

      const slug = postResponse.body.slug;

      // Member can GET the private collection they created
      const getResponse = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}/${slug}`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(getResponse.status).toBe(200);
      expect(getResponse.body.name).toBe(collectionName);

      // Member can UPDATE the collection they created
      const putResponse = await request(app)
        .put(`${BASE_PATH}/collections/${organizationId}/${slug}`)
        .set('Authorization', `Bearer ${member.token}`)
        .send({ description: 'Updated description' });

      expect(putResponse.status).toBe(200);

      // Member can DELETE the collection they created
      const deleteResponse = await request(app)
        .delete(`${BASE_PATH}/collections/${organizationId}/${slug}`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(deleteResponse.status).toBe(200);
    });

    it('Return 201 and auto-grant full permissions when MEMBER creates a collection via bulk upload', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      await createOrgScopedPermission(member.id, organizationId, 'collection', {
        GET: false,
        PUT: false,
        DELETE: false,
        CREATE: true,
      });

      const { zipPath, tempPaths } = await createBulkZipFixture();
      generatedFilesToDelete.add(zipPath);

      const res = await request(app)
        .post(`${BASE_PATH}/collections/${organizationId}/bulk`)
        .set('Authorization', `Bearer ${member.token}`)
        .field('name', `BulkCollection_${randomSuffix()}`)
        .field('description', 'Collection created from bulk upload')
        .field('private', 'false')
        .attach('zip', zipPath);

      expect(res.status).toBe(201);

      const slug = res.body.collection.slug;
      const permission = await EntityPermissionMongoose.findOne({
        _userId: member.id,
        _organizationId: organizationId,
        entityType: 'collection',
        entitySlug: slug,
      });

      expect(permission).toBeDefined();
      expect((permission!.permissions as any).GET).toBe(true);
      expect((permission!.permissions as any).PUT).toBe(true);
      expect((permission!.permissions as any).DELETE).toBe(true);
      expect((permission!.permissions as any).CREATE).toBe(true);

      await removeTempPaths(tempPaths);
    });
  });
});
