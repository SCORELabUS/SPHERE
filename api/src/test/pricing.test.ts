import dotenv from 'dotenv';
import { PricingService as PricingAnalytics } from 'pricing4ts/server';
import { promises as fs } from 'fs';
import path from 'path';
import request from 'supertest';
import yaml from 'js-yaml';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { shutdownApp, TestApp } from './utils/testApp';
import { createAndLoginUser, createTestUser, deleteTestUser } from './utils/users/userTestUtils';
import { LeanUser } from '../main/types/models/User';
import { BASE_PATH, TEST_PASSWORD } from './utils/config/variables';
import PricingCollectionMongoose from '../main/repositories/mongoose/models/PricingCollectionMongoose';
import testContainer from './utils/config/testContainer';
import {
  createAndTrackPricingYaml,
  createPricingForOrganization,
  createValidPricingYaml,
  forkPricingIntoOrganization,
} from './utils/pricings/pricingTestUtils';
import {
  createCollectionForOrganization,
  createTestCollectionWithPricings,
} from './utils/collections/collectionTestUtils';
import { randomSuffix } from './utils/helpers';
import { createOrgScopedPermission, createMembership, createTestOrganizationDirect } from './utils/organizations';
import PricingMongoose from '../main/repositories/mongoose/models/PricingMongoose';
import PricingPullRequestMongoose from '../main/repositories/mongoose/models/PricingPullRequestMongoose';
import { readPricingText } from '../main/utils/pricing-files';
import EntityPermissionMongoose from '../main/repositories/mongoose/models/EntityPermissionMongoose';
import { createEntityScopedPermission } from './utils/organizations/organizationTestUtils';
import { createEntityPermission } from './utils/permissions/permissionTestUtils';
import mongoose from 'mongoose';
import appContainer from '../main/config/container';
import PricingService from '../main/services/PricingService';
import PricingPullRequestRepository from '../main/repositories/mongoose/PricingPullRequestRepository';
import { PricingPullRequest } from '../main/types/models/PricingPullRequest';

dotenv.config();

describe('Pricings API integration', () => {
  let app: TestApp;
  const adminUser: LeanUser = testContainer.resolve('adminUser');
  const testUser: LeanUser = testContainer.resolve('testUser');
  const usersToDelete: Set<string> = testContainer.resolve('usersToDelete');
  const pricingsToDelete: Set<string> = testContainer.resolve('pricingsToDelete');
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

    for (const pricingId of pricingsToDelete) {
      await PricingMongoose.deleteOne({ _id: pricingId });
    }
    pricingsToDelete.clear();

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

  describe('POST /api/v1/pricing-optima', () => {
    it('optimizes a readable pricing version with scalable add-ons', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const name = `Seats_${randomSuffix()}`;
      const version = '1.0.0';
      const pricingYaml = yaml.dump({
        saasName: name,
        syntaxVersion: '3.0',
        version,
        createdAt: '2026-01-01',
        currency: 'EUR',
        features: { members: { type: 'DOMAIN', valueType: 'BOOLEAN', defaultValue: true } },
        usageLimits: {
          seats: { type: 'NON_RENEWABLE', valueType: 'NUMERIC', defaultValue: 100, linkedFeatures: ['members'] },
        },
        plans: { BASIC: { price: 10, features: null } },
        addOns: {
          highQuota: { price: 5, usageLimits: { seats: { value: 500 } } },
          seatsPack: { price: 2, usageLimitsExtensions: { seats: { value: 50 } } },
        },
      });
      const created = await request(app).post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .field('private', 'true')
        .attach('yaml', Buffer.from(pricingYaml), 'test-optimization.yaml')
        .expect(200);
      pricingsToDelete.add(created.body.id);

      const endpoint = `${BASE_PATH}/pricing-optima/${organizationId}/${created.body.slug}/${version}`;
      const payload = { filters: { usageLimits: { seats: 590 } } };
      await request(app).post(endpoint).send(payload).expect(401);
      await request(app).post(endpoint).set('Authorization', `Bearer ${testUser.token}`).send(payload).expect(404);

      const result = await request(app).post(endpoint).set('Authorization', `Bearer ${adminUser.token}`)
        .send(payload).expect(200);
      expect(result.body).toEqual({
        subscription: {
          plan: 'BASIC',
          addOns: ['highQuota', 'seatsPack'],
          addOnQuantities: { highQuota: 1, seatsPack: 2 },
          features: ['members'],
          usageLimits: [{ seats: 600 }],
        },
        cost: 19,
      });
      expect(result.headers['cache-control']).toBe('no-store');

      await request(app).post(endpoint).set('Authorization', `Bearer ${adminUser.token}`)
        .send({ filters: { ...payload.filters, maxPrice: 18 } }).expect(422);
      await request(app).post(endpoint).set('Authorization', `Bearer ${adminUser.token}`)
        .send({ filters: { maxSubscriptionSize: '2' } }).expect(422);
    });
  });

  describe('GET /api/v1/pricings', () => {
    it('Return 200 and paginated pricing list with valid Bearer Authorization header.', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      for (let i = 0; i < 5; i++) {
        await createPricingForOrganization({
          organizationId: organizationId,
          isPrivate: false,
        });
      }

      const response = await request(app).get(`${BASE_PATH}/pricings?limit=3&offset=0`);

      expect(response.status).toBe(200);
      expect(response.body).toBeDefined();
      expect(Array.isArray(response.body.pricings)).toBe(true);
      if (response.body.total !== undefined) {
        expect(typeof response.body.total).toBe('number');
      }
      expect(response.body.pricings.length).toBe(3);
    });

    it('Return 200 and filtered/sorted pricing list when query parameters are provided.', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const testPricing = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const response = await request(app).get(
        `${BASE_PATH}/pricings?name=${testPricing.serviceName}&limit=5&offset=0`
      );

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(typeof response.body.total).toBe('number');
      expect(response.body.pricings.length).toBe(1);
    });

    it('Return 200 and only PUBLIC pricings if unauthenticated user make the request.', async () => {
      const { organizationId } = await createTestUser('USER');

      const publicPricing = await createPricingForOrganization({
        organizationId: organizationId,
        isPrivate: false,
      });

      await createPricingForOrganization({
        organizationId: organizationId,
        isPrivate: true,
      });

      const response = await request(app).get(`${BASE_PATH}/pricings`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(typeof response.body.total).toBe('number');
      expect(response.body.pricings.length).toBe(1);
      expect(response.body.pricings[0].name).toBe(publicPricing.serviceName);
    });

    it('Return 200 and only PUBLIC pricings if USER make the request.', async () => {
      const { organizationId } = await createTestUser('USER');

      const publicPricing = await createPricingForOrganization({
        organizationId: organizationId,
        isPrivate: false,
      });

      await createPricingForOrganization({
        organizationId: organizationId,
        isPrivate: true,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings`)
        .set('Authorization', `Bearer ${testUser.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(typeof response.body.total).toBe('number');
      expect(response.body.pricings.length).toBe(1);
      expect(response.body.pricings[0].name).toBe(publicPricing.serviceName);
    });
    
    it('Return 200 and only pricings within collection.', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const pricingInCollection = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const collection = await createTestCollectionWithPricings(
        { _organizationId: organizationId },
        [pricingInCollection.serviceName]
      );

      const response = await request(app).get(
        `${BASE_PATH}/pricings?collection=${encodeURIComponent(collection.slug || '')}`
      );

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(response.body.pricings.length).toBe(1);
      expect(response.body.pricings[0].name).toBe(pricingInCollection.serviceName);
    });

    it('Return 200 and all pricings if ADMIN make the request.', async () => {
      const { organizationId } = await createTestUser('USER');

      const publicPricing = await createPricingForOrganization({
        organizationId: organizationId,
        isPrivate: false,
      });

      const privatePricing = await createPricingForOrganization({
        organizationId: organizationId,
        isPrivate: true,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(typeof response.body.total).toBe('number');
      expect(response.body.pricings.length).toBeGreaterThanOrEqual(2);
      const pricingNames = response.body.pricings.map((p: any) => p.name);
      expect(pricingNames).toContain(publicPricing.serviceName);
      expect(pricingNames).toContain(privatePricing.serviceName);
    });

    it('Return 200 and organization avatar as absolute URL.', async () => {
      const org = await createTestOrganizationDirect({
        name: `org_with_avatar_${randomSuffix()}`,
        displayName: 'Org With Avatar',
        avatar: 'static/avatars/orgs/test-avatar.webp',
      });
      const { user: owner } = await createAndLoginUser('USER');
      await createMembership(owner.id, org.id, 'OWNER');

      await createPricingForOrganization({
        organizationId: org.id,
        isPrivate: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.pricings.length).toBeGreaterThanOrEqual(1);
      const pricing = response.body.pricings.find((p: any) => p.organization?.id === org.id);
      expect(pricing).toBeDefined();
      expect(pricing.organization.avatar).toBeDefined();
      expect(pricing.organization.avatar).toMatch(/^https?:\/\//);
    });
  });

  describe('Name search with special regex characters', () => {
    it('Return 200 and not crash when name contains unmatched opening parenthesis', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      await createPricingForOrganization({ organizationId, isPrivate: false });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings?name=(test`)
        .set('Authorization', `Bearer ${testUser.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.pricings)).toBe(true);
    });

    it('Return 200 and not crash when name contains unmatched opening bracket', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      await createPricingForOrganization({ organizationId, isPrivate: false });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings?name=[test`)
        .set('Authorization', `Bearer ${testUser.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.pricings)).toBe(true);
    });

    it('Return 200 and not crash when name contains regex metacharacters .*+?', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      await createPricingForOrganization({ organizationId, isPrivate: false });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings?name=.*+?test`)
        .set('Authorization', `Bearer ${testUser.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.pricings)).toBe(true);
    });

    it('Return 200 with empty results when searching literal dot pattern does not match name without dot', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { serviceName } = await createPricingForOrganization({
        organizationId,
        serviceName: `NoDotName_${randomSuffix()}`,
        isPrivate: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings?name=${serviceName}.`)
        .set('Authorization', `Bearer ${testUser.token}`);

      expect(response.status).toBe(200);
      expect(response.body.pricings.length).toBe(0);
    });

    it('Return 200 and match pricing whose name contains a literal dot', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { serviceName } = await createPricingForOrganization({
        organizationId,
        serviceName: `Dot.Name_${randomSuffix()}`,
        isPrivate: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings?name=${encodeURIComponent(serviceName)}`)
        .set('Authorization', `Bearer ${testUser.token}`);

      expect(response.status).toBe(200);
      expect(response.body.pricings.length).toBe(1);
      expect(response.body.pricings[0].name).toBe(serviceName);
    });

    it('Return 200 and match pricing when searching pipe character literally', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { serviceName } = await createPricingForOrganization({
        organizationId,
        serviceName: `Pipe|Name_${randomSuffix()}`,
        isPrivate: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings?name=${encodeURIComponent(serviceName)}`)
        .set('Authorization', `Bearer ${testUser.token}`);

      expect(response.status).toBe(200);
      expect(response.body.pricings.length).toBe(1);
      expect(response.body.pricings[0].name).toBe(serviceName);
    });

    it('Return 200 with empty results when regex-like input does not match any pricing', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      await createPricingForOrganization({ organizationId, isPrivate: false });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings?name=egegeg`)
        .set('Authorization', `Bearer ${testUser.token}`);

      expect(response.status).toBe(200);
      expect(response.body.pricings.length).toBe(0);
      expect(response.body.total).toBe(0);
    });
  });

  describe('PUT /api/v1/pricings', () => {
    it('Return 200 and updated pricing object when sending a valid pricing YAML string.', async () => {
      const serviceName = `updated_pricing_${randomSuffix()}`;
      const version = `3.1.${Math.floor(Math.random() * 1000)}`;
      const filePath = await createAndTrackPricingYaml(serviceName, version);
      const pricingYaml = await fs.readFile(filePath, 'utf8');

      const response = await request(app)
        .put(`${BASE_PATH}/pricings`)
        .set('Authorization', `Bearer ${testUser.token}`)
        .send({ pricing: pricingYaml });

      expect(response.status).toBe(200);
      expect(response.body.version).toBeDefined();
      expect(response.body.features).toBeDefined();
      expect(response.body.usageLimits).toBeDefined();
      expect(response.body.plans).toBeDefined();
    });

    it('Return 200 and updated pricing object with unauthenticated user.', async () => {
      const serviceName = `updated_pricing_${randomSuffix()}`;
      const version = `3.1.${Math.floor(Math.random() * 1000)}`;
      const filePath = await createAndTrackPricingYaml(serviceName, version);
      const pricingYaml = await fs.readFile(filePath, 'utf8');

      const response = await request(app)
        .put(`${BASE_PATH}/pricings`)
        .send({ pricing: pricingYaml });

      expect(response.status).toBe(200);
      expect(response.body.version).toBeDefined();
      expect(response.body.features).toBeDefined();
      expect(response.body.usageLimits).toBeDefined();
      expect(response.body.plans).toBeDefined();
    });

    it('Return 422 with malformed pricing text (must not return 500).', async () => {
      const response = await request(app)
        .put(`${BASE_PATH}/pricings`)
        .set('Authorization', `Bearer ${testUser.token}`)
        .send({ pricing: '::::invalid-yaml::::' });

      expect(response.status).toBe(422);
      expect(response.body.error).toBeDefined();
    });
  });

  describe('GET /api/v1/pricings/:organizationId', () => {
    it('Return 200 and pricing list with owner requesting own username.', async () => {
      const { user: owner, organizationId } = await createTestUser('USER');

      await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body).toBeDefined();
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(response.body.pricings.length).toBeGreaterThanOrEqual(1);
    });

    it('Return 200 and public pricing list with regular user requesting an organization they are not member of.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: requester } = await createAndLoginUser('USER');

      await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      await createPricingForOrganization({
        organizationId,
        isPrivate: true,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${requester.token}`);

      expect(response.status).toBe(200);
      expect(response.body).toBeDefined();
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(response.body.pricings.length).toBe(1);
    });

    it('Return 200 and list with all public a certain private pricings with MEMBER with scoped permissions requesting.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      const pricing = await createPricingForOrganization({
        organizationId,
        isPrivate: true,
      });

      await createEntityScopedPermission(member.id, organizationId, pricing.serviceName, 'pricing', {
        GET: true,
        PUT: false,
        DELETE: false,
        CREATE: false,
      });

      await createPricingForOrganization({
        organizationId,
        isPrivate: true,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      expect(response.body).toBeDefined();
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(response.body.pricings.length).toBe(1);
      expect(response.body.pricings[0].id).toBe(pricing.id);
    });

    it('Return 200 and list with exactly 5 pricings with MEMBER with scoped permissions requesting.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      for (let i = 0; i < 3; i++) {
        await createPricingForOrganization({
          organizationId,
          isPrivate: true,
        });
      }

      for (let i = 0; i < 5; i++) {
        await createPricingForOrganization({
          organizationId,
          isPrivate: false,
        });
      }

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}?limit=5&offset=0`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      expect(response.body).toBeDefined();
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(response.body.pricings.length).toBe(5);
      expect(response.body.pricings.every((p: any) => !p.isPrivate)).toBe(true);
    });

    it('Return 200 and public/private pricing list with ADMIN user requesting random organization.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: requester } = await createAndLoginUser('ADMIN');

      await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const privatePricing = await createPricingForOrganization({
        organizationId,
        isPrivate: true,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${requester.token}`);

      expect(response.status).toBe(200);
      expect(response.body).toBeDefined();
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(response.body.pricings.length).toBe(2);
      expect(response.body.pricings.some((p: any) => p.id === privatePricing.id)).toBe(true);
    });

    it('Return 200 with pricings in collection.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: requester } = await createAndLoginUser('ADMIN');

      const pricingInCollection = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      await createPricingForOrganization({
        organizationId: organizationId,
      });

      await createTestCollectionWithPricings({ _organizationId: organizationId }, [
        pricingInCollection.serviceName,
      ]);

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${requester.token}`);

      expect(response.status).toBe(200);
      expect(response.body).toBeDefined();
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(response.body.pricings.length).toBe(2);
    });

    it('Return 200 and list of private pricings when only having access to the collection.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      const pricingsInCollection = [];

      for (let i = 0; i < 3; i++) {
        const pricingInCollection = await createPricingForOrganization({
          organizationId,
          isPrivate: true,
        });

        pricingsInCollection.push(pricingInCollection.serviceName);
      }

      const collection = await createTestCollectionWithPricings(
        { _organizationId: organizationId },
        pricingsInCollection
      );

      await createEntityScopedPermission(member.id, organizationId, collection.slug, 'collection', {
        GET: true,
        PUT: false,
        DELETE: false,
        CREATE: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      expect(response.body).toBeDefined();
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(response.body.pricings.length).toBe(3);
    });

    it('Return 200 and a single private pricing due to not having access to whole collection.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      const privatePricingWithAccess = await createPricingForOrganization({
        organizationId,
        isPrivate: true,
      });

      const privatePricingWithoutAccess = await createPricingForOrganization({
        organizationId,
        isPrivate: true,
      });

      const publicPricing = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      await createTestCollectionWithPricings(
        { _organizationId: organizationId },
        [privatePricingWithAccess, privatePricingWithoutAccess, publicPricing].map(
          p => p.serviceName
        )
      );

      await createEntityScopedPermission(
        member.id,
        organizationId,
        privatePricingWithAccess.serviceName,
        'pricing',
        {
          GET: true,
          PUT: false,
          DELETE: false,
          CREATE: false,
        }
      );

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      expect(response.body).toBeDefined();
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(response.body.pricings.length).toBe(2);
    });

    it('Return 200 with pricings in collections.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: requester } = await createAndLoginUser('ADMIN');

      const pricingInCollection = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      await createTestCollectionWithPricings({ _organizationId: organizationId }, [
        pricingInCollection.serviceName,
      ]);

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${requester.token}`);

      expect(response.status).toBe(200);
      expect(response.body).toBeDefined();
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(response.body.pricings.length).toBe(2);
    });

    it('Return 200 and filter pricings by collection with spaces in name', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      const pricingInCollection = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      await createTestCollectionWithPricings(
        { _organizationId: organizationId, name: 'IEEE TSC 2025' },
        [pricingInCollection.serviceName]
      );

      const response = await request(app)
        .get(
          `${BASE_PATH}/pricings/${organizationId}`
        )
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(response.body.pricings.length).toBe(1);
      expect(response.body.pricings[0].name).toBe(pricingInCollection.serviceName);
    });
    
    it('Return 200 and list of pricings (including private) in public collection the user has access to', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      const publicPricingInCollection = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const privatePricingInCollection = await createPricingForOrganization({
        organizationId,
        isPrivate: true,
      });

      await createTestCollectionWithPricings(
        { _organizationId: organizationId, name: 'IEEE TSC 2025' },
        [publicPricingInCollection.serviceName, privatePricingInCollection.serviceName]
      );

      await createEntityPermission(
        member.id,
        organizationId,
        'pricing',
        privatePricingInCollection.serviceName,
        {
          GET: true,
          CREATE: false,
          PUT: false,
          DELETE: false,
        }
      );

      const response = await request(app)
        .get(
          `${BASE_PATH}/pricings/${organizationId}`
        )
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(response.body.pricings.length).toBe(2);
      response.body.pricings.forEach((pricing: any) => {
        expect([
          publicPricingInCollection.serviceName,
          privatePricingInCollection.serviceName,
        ]).toContain(pricing.name);
      });
    });

    it('Return 200 and organization avatar as absolute URL.', async () => {
      const org = await createTestOrganizationDirect({
        name: `org_with_avatar_${randomSuffix()}`,
        displayName: 'Org With Avatar',
        avatar: 'static/avatars/orgs/test-avatar.webp',
      });
      const { user: owner } = await createAndLoginUser('USER');
      await createMembership(owner.id, org.id, 'OWNER');

      await createPricingForOrganization({
        organizationId: org.id,
        isPrivate: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${org.id}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.pricings.length).toBeGreaterThanOrEqual(1);
      const pricing = response.body.pricings.find((p: any) => p.organization?.id === org.id);
      expect(pricing).toBeDefined();
      expect(pricing.organization.avatar).toBeDefined();
      expect(pricing.organization.avatar).toMatch(/^https?:\/\//);
    });
  });

  describe('POST /api/v1/pricings/:organizationId', () => {
    it('publishes a pricing and an If-Match version even when analytics fail', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const analytics = vi.spyOn(PricingAnalytics.prototype, 'getAnalytics').mockRejectedValue(new Error('Analytics unavailable'));
      try {
        const created = await createPricingForOrganization({ organizationId, isPrivate: false });
        const slug = created.response.body.slug;
        expect(await PricingMongoose.findById(created.id)).not.toBeNull();
        const read = await request(app).get(`${BASE_PATH}/pricings/${organizationId}/${slug}`).auth(owner.token, { type: 'bearer' }).expect(200);
        expect(read.headers.etag).toBeTruthy();
        const fixture = await createValidPricingYaml(created.serviceName);
        await request(app).post(`${BASE_PATH}/pricings/${organizationId}/${slug}/${fixture.version}`)
          .auth(owner.token, { type: 'bearer' }).set('If-Match', read.headers.etag)
          .field('private', 'false').attach('yaml', fixture.filePath).expect(200);
        expect(await PricingMongoose.countDocuments({ slug, _organizationId: organizationId })).toBe(2);
        const updated = await request(app).get(`${BASE_PATH}/pricings/${organizationId}/${slug}`).auth(owner.token, { type: 'bearer' }).expect(200);
        expect(updated.headers.etag).not.toBe(read.headers.etag);
      } finally { analytics.mockRestore(); }
    });

    it('Return 200 and pricing object when owner uploads valid pricing YAML.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const fixture = await createValidPricingYaml(`pricing_${randomSuffix()}`);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('private', 'false')
        .field('saasName', fixture.saasName)
        .field('version', fixture.version)
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(200);
      expect(response.body.name ?? response.body[0]?.name).toBe(fixture.saasName);
    });

    it('Return 403 with USER role trying to create pricing for another user.', async () => {
      const { user: owner } = await createAndLoginUser('USER');
      const { organizationId: otherOrganizationId } = await createTestUser('USER');

      const filePath = await createAndTrackPricingYaml(`pricing_${randomSuffix()}`);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${otherOrganizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('private', 'false')
        .attach('yaml', filePath);

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('Return 422 and validation errors object with missing private field.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('saasName', `pricing_${randomSuffix()}`);

      expect(response.status).toBe(422);
      expect(Array.isArray(response.body.errors)).toBe(true);
    });

    it('Return 401 and error object with missing Authorization header.', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .field('private', 'false');

      expect(response.status).toBe(401);
      expect(response.body.error).toBeDefined();
    });

    it('Return 200 when MEMBER with CREATE permission uploads valid pricing YAML.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      // Add member to owner's org
      await createMembership(member.id, organizationId, 'MEMBER');

      // Grant CREATE permission to member
      await createOrgScopedPermission(member.id, organizationId, 'pricing', {
        GET: false,
        PUT: false,
        DELETE: false,
        CREATE: true,
      });

      const fixture = await createValidPricingYaml(`pricing_${randomSuffix()}`);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${member.token}`)
        .field('private', 'false')
        .field('saasName', fixture.saasName)
        .field('version', fixture.version)
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(200);
      expect(response.body.name ?? response.body[0]?.name).toBe(fixture.saasName);
    });

    it('Return 403 when MEMBER without CREATE permission tries to create pricing.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      // Add member to owner's org (no CREATE permission granted)
      await createMembership(member.id, organizationId, 'MEMBER');

      const fixture = await createValidPricingYaml(`pricing_${randomSuffix()}`);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${member.token}`)
        .field('private', 'false')
        .field('saasName', fixture.saasName)
        .field('version', fixture.version)
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('Return 200 when OWNER creates pricing (bypasses CREATE check).', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const fixture = await createValidPricingYaml(`pricing_${randomSuffix()}`);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('private', 'false')
        .field('saasName', fixture.saasName)
        .field('version', fixture.version)
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(200);
      expect(response.body.name ?? response.body[0]?.name).toBe(fixture.saasName);
    });

    it('Return 200 when global ADMIN creates pricing (bypasses CREATE check).', async () => {
      const { organizationId } = await createTestUser('USER');

      const fixture = await createValidPricingYaml(`pricing_${randomSuffix()}`);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .field('private', 'false')
        .field('saasName', fixture.saasName)
        .field('version', fixture.version)
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(200);
      expect(response.body.name ?? response.body[0]?.name).toBe(fixture.saasName);
    });

    it('Return 403 when user not in org tries to create pricing.', async () => {
      const { user: outsider } = await createAndLoginUser('USER');
      const { organizationId } = await createAndLoginUser('USER');

      const fixture = await createValidPricingYaml(`pricing_${randomSuffix()}`);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${outsider.token}`)
        .field('private', 'false')
        .field('saasName', fixture.saasName)
        .field('version', fixture.version)
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('Return 403 when MEMBER with org CREATE permission but without entity CREATE permission tries to add version to existing pricing.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      // Grant org-level CREATE permission
      await createOrgScopedPermission(member.id, organizationId, 'pricing', {
        GET: false,
        PUT: false,
        DELETE: false,
        CREATE: true,
      });

      // Owner creates the pricing first
      const { serviceName } = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      // Member tries to add a new version — should be denied at entity level
      const fixture = await createValidPricingYaml(serviceName);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${member.token}`)
        .field('private', 'false')
        .field('saasName', fixture.saasName)
        .field('version', fixture.version)
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('Return 200 when MEMBER with both org CREATE and entity CREATE permission adds version to existing pricing.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      // Grant org-level CREATE permission
      await createOrgScopedPermission(member.id, organizationId, 'pricing', {
        GET: false,
        PUT: false,
        DELETE: false,
        CREATE: true,
      });

      // Owner creates the pricing first
      const { serviceName, id: pricingId } = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      // Grant entity-level CREATE permission on the specific pricing
      await createEntityScopedPermission(member.id, organizationId, serviceName, 'pricing', {
        GET: true,
        PUT: false,
        DELETE: false,
        CREATE: true,
      });

      // Member adds a new version
      const fixture = await createValidPricingYaml(serviceName);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${member.token}`)
        .field('private', 'false')
        .field('saasName', fixture.saasName)
        .field('version', fixture.version)
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(200);
      expect(response.body.name ?? response.body[0]?.name).toBe(fixture.saasName);
    });

    it('Return 200 when OWNER adds version to existing pricing (bypasses entity-level check).', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      // Owner creates the pricing first
      const { serviceName } = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      // Owner adds a new version
      const fixture = await createValidPricingYaml(serviceName);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('private', 'false')
        .field('saasName', fixture.saasName)
        .field('version', fixture.version)
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(200);
      expect(response.body.name ?? response.body[0]?.name).toBe(fixture.saasName);
    });

    it('Return 200 and pricing name uses custom name when provided.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const customName = `Rewritten Pricing ${randomSuffix()}`;

      const fixture = await createValidPricingYaml(`original_saas_${randomSuffix()}`);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('private', 'false')
        .field('name', customName)
        .field('saasName', fixture.saasName)
        .field('version', fixture.version)
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(customName);

      const yamlUrl = response.body.yaml;
      const relativePath = yamlUrl.replace(/^https?:\/\/[^/]+\//, '');
      const yamlContent = await readPricingText(relativePath);
      const parsed = yaml.load(yamlContent) as Record<string, any>;
      expect(parsed.saasName).toBe(customName);
    });

    it('Return 200 and YAML saasName is rewritten on disk when adding version with different saasName via named endpoint.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const differentName = `different_name_${randomSuffix()}`;
      const fixture = await createValidPricingYaml(differentName);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${fixture.version}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('private', 'false')
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(serviceName);

      const yamlUrl = response.body.yaml;
      const relativePath = yamlUrl.replace(/^https?:\/\/[^/]+\//, '');
      const yamlContent = await readPricingText(relativePath);
      const parsed = yaml.load(yamlContent) as Record<string, any>;
      expect(parsed.saasName).toBe(serviceName);
    });

    it('Return 200 and YAML saasName is rewritten on disk when adding version with different saasName via named endpoint.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const differentName = `different_name_${randomSuffix()}`;
      const fixture = await createValidPricingYaml(differentName);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${fixture.version}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('private', 'false')
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(serviceName);

      const yamlUrl = response.body.yaml;
      const relativePath = yamlUrl.replace(/^https?:\/\/[^/]+\//, '');
      const yamlContent = await readPricingText(relativePath);
      const parsed = yaml.load(yamlContent) as Record<string, any>;
      expect(parsed.saasName).toBe(serviceName);
    });

    it('Return 200 and YAML on disk has saasName rewritten to match existing pricing when adding version with different saasName via named endpoint.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const differentName = `different_name_${randomSuffix()}`;
      const fixture = await createValidPricingYaml(differentName);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${fixture.version}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('private', 'false')
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(serviceName);

      const yamlUrl = response.body.yaml;
      expect(yamlUrl).toBeDefined();

      const relativePath = yamlUrl.replace(/^https?:\/\/[^/]+\//, '');
      const yamlContent = await readPricingText(relativePath);
      const parsed = yaml.load(yamlContent) as Record<string, any>;
      expect(parsed.saasName).toBe(serviceName);
    });
  });

  describe('POST /api/v1/pricings/:organizationId/:pricingName/:pricingVersion', () => {
    it('Return 200 when OWNER adds version with matching name.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const fixture = await createValidPricingYaml(serviceName);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${fixture.version}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('private', 'false')
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(serviceName);
    });

    it('Return 200 when OWNER adds version with different YAML name (name is overridden).', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const fixture = await createValidPricingYaml(`different_name_${randomSuffix()}`);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${fixture.version}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('private', 'false')
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(serviceName);
    });

    it('Return 200 when MEMBER with org CREATE and entity CREATE adds version.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      await createOrgScopedPermission(member.id, organizationId, 'pricing', {
        GET: false,
        PUT: false,
        DELETE: false,
        CREATE: true,
      });

      const { serviceName, id: pricingId } = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      await createEntityScopedPermission(member.id, organizationId, serviceName, 'pricing', {
        GET: true,
        PUT: false,
        DELETE: false,
        CREATE: true,
      });

      const fixture = await createValidPricingYaml(serviceName);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${fixture.version}`)
        .set('Authorization', `Bearer ${member.token}`)
        .field('private', 'false')
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(serviceName);
    });

    it('Return 403 when MEMBER with org CREATE but without entity CREATE tries to add version.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      await createOrgScopedPermission(member.id, organizationId, 'pricing', {
        GET: false,
        PUT: false,
        DELETE: false,
        CREATE: true,
      });

      const { serviceName } = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const fixture = await createValidPricingYaml(serviceName);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${fixture.version}`)
        .set('Authorization', `Bearer ${member.token}`)
        .field('private', 'false')
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('Return 403 when MEMBER without org CREATE tries to add version.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const fixture = await createValidPricingYaml(serviceName);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${fixture.version}`)
        .set('Authorization', `Bearer ${member.token}`)
        .field('private', 'false')
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('Return 403 when user not in org tries to add version.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: outsider } = await createAndLoginUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const fixture = await createValidPricingYaml(serviceName);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${fixture.version}`)
        .set('Authorization', `Bearer ${outsider.token}`)
        .field('private', 'false')
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('Return 401 when no auth header is provided.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const fixture = await createValidPricingYaml(serviceName);

      // No file attached: the request is refused before its body is read, and the
      // server closing the socket mid-upload makes supertest fail with EPIPE.
      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${fixture.version}`)
        .field('private', 'false');

      expect(response.status).toBe(401);
      expect(response.body.error).toBeDefined();
    });

    it('Return 200 when MEMBER with entity CREATE but WITHOUT org CREATE adds version via named endpoint.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      // NO org-level CREATE permission granted

      // Owner creates the pricing first
      const { serviceName, id: pricingId } = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      // Grant ONLY entity-level CREATE permission on the specific pricing
      await createEntityScopedPermission(member.id, organizationId, serviceName, 'pricing', {
        GET: true,
        PUT: false,
        DELETE: false,
        CREATE: true,
      });

      // Member adds a new version via the named endpoint
      const fixture = await createValidPricingYaml(serviceName);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${fixture.version}`)
        .set('Authorization', `Bearer ${member.token}`)
        .field('private', 'false')
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(serviceName);
    });
  });

  describe('GET /api/v1/pricings/:organizationId/:pricingName', () => {
    it('Return 200 and pricing details with owner requesting own pricing.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}/${serviceName}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(serviceName);
      expect(Array.isArray(response.body.versions)).toBe(true);
    });

    it('Return 200 and organization avatar as absolute URL in versions.', async () => {
      const org = await createTestOrganizationDirect({
        name: `org_with_avatar_${randomSuffix()}`,
        displayName: 'Org With Avatar',
        avatar: 'static/avatars/orgs/test-avatar.webp',
      });
      const { user: owner } = await createAndLoginUser('USER');
      await createMembership(owner.id, org.id, 'OWNER');

      const { serviceName } = await createPricingForOrganization({
        organizationId: org.id,
        isPrivate: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${org.id}/${serviceName}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.versions).toBeDefined();
      expect(response.body.versions.length).toBeGreaterThanOrEqual(1);
      const version = response.body.versions[0];
      expect(version.organization).toBeDefined();
      expect(version.organization.avatar).toBeDefined();
      expect(version.organization.avatar).toMatch(/^https?:\/\//);
    });

    it('Return 404 and error object with non-existing pricing name.', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}/nonexistent_pricing`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });
  });

  describe('GET /api/v1/pricings/:organizationId/:pricingName/:pricingVersion', () => {
    it('Return 200 and configuration space with non authenticated request over public pricing.', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const { serviceName, version } = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const response = await request(app).get(
        `${BASE_PATH}/pricings/${organizationId}/${serviceName}/${version}`
      );

      expect(response.status).toBe(200);
      expect(response.body.configurationSpace).toBeDefined();
      expect(response.body.configurationSpaceSize).toBeGreaterThan(0);
    });

    it('Return 200 and configuration space with USER request over public pricing.', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const { serviceName, version } = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${version}`)
        .set('Authorization', `Bearer ${testUser.token}`);

      expect(response.status).toBe(200);
      expect(response.body.configurationSpace).toBeDefined();
      expect(response.body.configurationSpaceSize).toBeGreaterThan(0);
    });

    it('Return 200 and configuration space with ADMIN request over private pricing.', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const { serviceName, version } = await createPricingForOrganization({
        organizationId,
        isPrivate: true,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${version}`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(response.body.configurationSpace).toBeDefined();
      expect(response.body.configurationSpaceSize).toBeGreaterThan(0);
    });

    it('Return 200 and configuration space with owner request over private pricing.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { serviceName, version } = await createPricingForOrganization({
        organizationId,
        isPrivate: true,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${version}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.configurationSpace).toBeDefined();
      expect(response.body.configurationSpaceSize).toBeGreaterThan(0);
    });

    it('Return 404 and configuration space with USER request over private pricing.', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const { serviceName, version } = await createPricingForOrganization({
        organizationId,
        isPrivate: true,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${version}`)
        .set('Authorization', `Bearer ${testUser.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('Return 404 and error object with non-existing pricing name.', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}/nonexistent_pricing`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });
  });

  describe('PUT /api/v1/pricings/:organizationId/:pricingName', () => {
    it('Return 200 and updated pricing details when owner updates metadata.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
      });

      const response = await request(app)
        .put(`${BASE_PATH}/pricings/${organizationId}/${serviceName}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ url: 'https://example.com/pricing' });

      expect(response.status).toBe(200);
      expect(response.body).toBeDefined();
      expect(Array.isArray(response.body.versions)).toBe(true);
    });

    it('Return 200 and updated pricing details when ADMIN updates another user pricing.', async () => {
      const { organizationId } = await createTestUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
      });

      const response = await request(app)
        .put(`${BASE_PATH}/pricings/${organizationId}/${serviceName}`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ url: 'https://example.com/admin-update' });

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(serviceName);
      expect(Array.isArray(response.body.versions)).toBe(true);
    });

    it('Return 403 with USER role trying to update another user pricing.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: requester } = await createAndLoginUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
      });

      const response = await request(app)
        .put(`${BASE_PATH}/pricings/${organizationId}/${serviceName}`)
        .set('Authorization', `Bearer ${requester.token}`)
        .send({ private: true });

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('Return 422 and validation errors object with invalid url field.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
      });

      const response = await request(app)
        .put(`${BASE_PATH}/pricings/${organizationId}/${serviceName}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ url: 'not-a-url' });

      expect(response.status).toBe(422);
      expect(Array.isArray(response.body.errors)).toBe(true);
    });

    it('Return 404 and error object with non-existing pricing.', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .put(`${BASE_PATH}/pricings/${organizationId}/nonexistent_pricing`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .send({ private: true });

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('Return 200 and updated name/slug when owner renames pricing.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
      });

      const newName = `Renamed_${randomSuffix()}`;

      const response = await request(app)
        .put(`${BASE_PATH}/pricings/${organizationId}/${serviceName}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: newName });

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(newName);
      expect(response.body.slug).toBeDefined();
      expect(response.body.versions.length).toBeGreaterThanOrEqual(1);

      const getResponse = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}/${response.body.slug}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(getResponse.status).toBe(200);
      expect(getResponse.body.name).toBe(newName);
    });

    it('Return 200 and deduplicated slug when rename target collides with existing pricing.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { serviceName: existingName } = await createPricingForOrganization({
        organizationId,
      });

      const { serviceName: pricingToRename } = await createPricingForOrganization({
        organizationId,
      });

      const response = await request(app)
        .put(`${BASE_PATH}/pricings/${organizationId}/${pricingToRename}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: existingName });

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(existingName);
      expect(response.body.slug).toBeDefined();

      const expectedSlug = existingName.toLowerCase().trim().replace(/\s+/g, '-').replace(/[^\w\-]+/g, '').replace(/\-\-+/g, '-');
      expect(response.body.slug).not.toBe(expectedSlug);
      expect(response.body.slug).toMatch(new RegExp(`^${expectedSlug}-`));
    });

    it('Return 200 and all versions updated when renaming pricing with multiple versions.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
      });

      const fixture = await createValidPricingYaml(serviceName);
      await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${fixture.version}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('private', 'false')
        .attach('yaml', fixture.filePath);

      const newName = `MultiVersion_${randomSuffix()}`;

      const response = await request(app)
        .put(`${BASE_PATH}/pricings/${organizationId}/${serviceName}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: newName });

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(newName);
      expect(response.body.versions.length).toBe(2);

      const getResponse = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}/${response.body.slug}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(getResponse.status).toBe(200);
      expect(getResponse.body.name).toBe(newName);
      expect(getResponse.body.versions.length).toBe(2);
    });

    it('Return 200 and slug unchanged when name is not provided.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
      });

      const response = await request(app)
        .put(`${BASE_PATH}/pricings/${organizationId}/${serviceName}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ url: 'https://example.com/updated' });

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(serviceName);
    });

    it('Return 200 and YAML saasName updated when owner renames pricing.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
      });

      const newName = `YamlRename_${randomSuffix()}`;

      const response = await request(app)
        .put(`${BASE_PATH}/pricings/${organizationId}/${serviceName}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: newName });

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(newName);

      const yamlRelativePath = response.body.versions[0].yaml;
      expect(yamlRelativePath).toBeDefined();

      const yamlContent = await readPricingText(yamlRelativePath);
      const yamlData = yaml.load(yamlContent) as Record<string, any>;

      expect(yamlData['saasName']).toBe(newName);
    });

    it('Return 200 and all YAML saasNames updated when renaming pricing with multiple versions.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
      });

      const fixture = await createValidPricingYaml(serviceName);
      await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${fixture.version}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('private', 'false')
        .attach('yaml', fixture.filePath);

      const newName = `MultiYaml_${randomSuffix()}`;

      const response = await request(app)
        .put(`${BASE_PATH}/pricings/${organizationId}/${serviceName}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: newName });

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(newName);
      expect(response.body.versions.length).toBe(2);

      const processedPaths = new Set<string>();

      for (const version of response.body.versions) {
        const yamlRelativePath = version.yaml;
        expect(yamlRelativePath).toBeDefined();

        if (processedPaths.has(yamlRelativePath)) continue;
        processedPaths.add(yamlRelativePath);

        const yamlContent = await readPricingText(yamlRelativePath);
        const yamlData = yaml.load(yamlContent) as Record<string, any>;

        expect(yamlData['saasName']).toBe(newName);
      }
    });

    it('Return 200 and no error when renaming pricing with missing YAML file.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { serviceName, id } = await createPricingForOrganization({
        organizationId,
      });

      await PricingMongoose.findByIdAndUpdate(id, { yaml: 'static/pricings/nonexistent/file.yml' });

      const newName = `MissingYaml_${randomSuffix()}`;

      const response = await request(app)
        .put(`${BASE_PATH}/pricings/${organizationId}/${serviceName}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ name: newName });

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(newName);
    });
  });

  describe('DELETE /api/v1/pricings/:organizationId/:pricingName', () => {
    it('Return 200 and success message when owner deletes own pricing.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
      });

      const response = await request(app)
        .delete(`${BASE_PATH}/pricings/${organizationId}/${serviceName}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBeDefined();
    });

    it('Return 200 and success message when ADMIN deletes another user pricing.', async () => {
      const { organizationId } = await createTestUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
      });

      const response = await request(app)
        .delete(`${BASE_PATH}/pricings/${organizationId}/${serviceName}`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBeDefined();
    });

    it('Return 403 with USER role trying to delete another user pricing.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: requester } = await createAndLoginUser('USER');

      const { serviceName } = await createPricingForOrganization({
        organizationId,
      });

      const response = await request(app)
        .delete(`${BASE_PATH}/pricings/${organizationId}/${serviceName}`)
        .set('Authorization', `Bearer ${requester.token}`);

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('Return 404 with non-existing pricing (must not return 500).', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .delete(`${BASE_PATH}/pricings/${organizationId}/nonexistent_pricing`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });
  });

  describe('GET /api/v1/users/me/pricings', () => {
    it('Return 401 with missing Authorization header.', async () => {
      const response = await request(app).get(`${BASE_PATH}/users/me/pricings`);

      expect(response.status).toBe(401);
      expect(response.body.error).toBeDefined();
    });

    it('Return 200 with empty list when user has no pricings.', async () => {
      const { user } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/pricings`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(response.body).toBeDefined();
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(response.body.pricings.length).toBe(0);
      expect(response.body.total).toBe(0);
    });

    it('Return 200 and paginated pricing list from user organizations.', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');

      for (let i = 0; i < 5; i++) {
        await createPricingForOrganization({
          organizationId,
          isPrivate: false,
        });
      }

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/pricings?limit=3&offset=0`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(response.body).toBeDefined();
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(typeof response.body.total).toBe('number');
      expect(response.body.pricings.length).toBe(3);
    });

    it('Return 200 and pricings from multiple organizations the user belongs to.', async () => {
      const { user, organizationId: org1 } = await createAndLoginUser('USER');
      const { organizationId: org2 } = await createTestUser('USER');

      await createMembership(user.id, org2, 'MEMBER');

      await createPricingForOrganization({ organizationId: org1, isPrivate: false });
      await createPricingForOrganization({ organizationId: org2, isPrivate: false });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/pricings`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(response.body.pricings.length).toBeGreaterThanOrEqual(2);
      const orgIds = response.body.pricings.map((p: any) => p.organization?.id);
      expect(orgIds).toContain(org1);
      expect(orgIds).toContain(org2);
    });

    it('Return 200 and only PUBLIC pricings for regular USER in another organization.', async () => {
      const { organizationId: otherOrg } = await createTestUser('USER');
      const { user } = await createAndLoginUser('USER');

      await createMembership(user.id, otherOrg, 'MEMBER');

      await createPricingForOrganization({ organizationId: otherOrg, isPrivate: false });
      await createPricingForOrganization({ organizationId: otherOrg, isPrivate: true });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/pricings`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(response.body.pricings.length).toBe(1);
      expect(response.body.pricings[0].private).toBe(false);
    });

    it('Return 200 and all pricings (public + private) when user is OWNER of the org.', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');

      await createPricingForOrganization({ organizationId, isPrivate: false });
      await createPricingForOrganization({ organizationId, isPrivate: true });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/pricings`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(response.body.pricings.length).toBe(2);
    });

    it('Return 200 and all pricings for ADMIN user across any organization.', async () => {
      const { organizationId } = await createTestUser('USER');

      await createPricingForOrganization({ organizationId, isPrivate: false });
      await createPricingForOrganization({ organizationId, isPrivate: true });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/pricings?limit=100`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(response.body.pricings.length).toBeGreaterThanOrEqual(2);
      const pricingNames = response.body.pricings.map((p: any) => p.name);
      expect(pricingNames).toContain(
        response.body.pricings.find((p: any) => p.private === false)?.name
      );
      expect(pricingNames).toContain(
        response.body.pricings.find((p: any) => p.private === true)?.name
      );
    });

    it('Return 200 and private pricing visible via entity-scoped GET permission.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      const privatePricing = await createPricingForOrganization({
        organizationId,
        isPrivate: true,
      });

      await createEntityScopedPermission(member.id, organizationId, privatePricing.serviceName, 'pricing', {
        GET: true,
        PUT: false,
        DELETE: false,
        CREATE: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/pricings`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      expect(response.body.pricings.length).toBe(1);
      expect(response.body.pricings[0].id).toBe(privatePricing.id);
    });

    it('Return 200 and only the pricings named by pricingIds, as the listing would list them (Recent Pricings).', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');
      const { organizationId: memberOrg } = await createTestUser('USER');
      const { organizationId: foreignOrg } = await createTestUser('USER');
      await createMembership(user.id, memberOrg, 'MEMBER');

      const pricingIdOf = async (created: { id: string }) =>
        String((await PricingMongoose.findById(created.id).select('pricingId').lean())!.pricingId);
      const [first, second, third] = [
        await createPricingForOrganization({ organizationId, isPrivate: false }),
        await createPricingForOrganization({ organizationId, isPrivate: false }),
        await createPricingForOrganization({ organizationId, isPrivate: true }),
      ];
      // Readable elsewhere, but not listed for this user: private without a grant, or outside their organizations.
      const hiddenPrivate = await createPricingForOrganization({ organizationId: memberOrg, isPrivate: true });
      const foreignPublic = await createPricingForOrganization({ organizationId: foreignOrg, isPrivate: false });
      const ids = {
        first: await pricingIdOf(first),
        second: await pricingIdOf(second),
        third: await pricingIdOf(third),
        hiddenPrivate: await pricingIdOf(hiddenPrivate),
        foreignPublic: await pricingIdOf(foreignPublic),
      };

      const list = (query: string) =>
        request(app).get(`${BASE_PATH}/users/me/pricings?${query}`).set('Authorization', `Bearer ${user.token}`);

      const response = await list(
        `pricingIds=${[ids.third, ids.hiddenPrivate, ids.first, ids.foreignPublic].join(',')}&limit=20`
      );
      expect(response.status).toBe(200);
      expect(response.body.total).toBe(2);
      expect(response.body.pricings.map((p: any) => p.pricingId).sort()).toEqual([ids.first, ids.third].sort());
      expect(response.body.pricings.map((p: any) => p.id).sort()).toEqual([first.id, third.id].sort());

      // Upper case and repeated ids name the same pricings.
      const repeated = await list(`pricingIds=${ids.second.toUpperCase()},${ids.second}`);
      expect(repeated.status).toBe(200);
      expect(repeated.body.pricings.map((p: any) => p.pricingId)).toEqual([ids.second]);

      // Without the filter, the same pricings come back, paginated as before.
      const all = await list('limit=20');
      expect(all.body.total).toBe(3);

      await list('pricingIds=not-a-pricing-id').expect(422);
      await list(`pricingIds=${Array.from({ length: 101 }, () => new mongoose.Types.ObjectId().toString()).join(',')}`).expect(422);
    });

    it('Return 200 and filtered pricing list when name query parameter is provided.', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');

      const testPricing = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      await createPricingForOrganization({ organizationId, isPrivate: false });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/pricings?name=${testPricing.serviceName}`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(response.body.pricings.length).toBe(1);
      expect(response.body.pricings[0].name).toBe(testPricing.serviceName);
    });

    it('Return 200 with correct pricing response structure.', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');

      await createPricingForOrganization({ organizationId, isPrivate: false });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/pricings?limit=1&offset=0`)
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(typeof response.body.total).toBe('number');
      expect(response.body.pricings.length).toBe(1);

      const pricing = response.body.pricings[0];
      expect(pricing.id).toBeDefined();
      expect(pricing.name).toBeDefined();
      expect(pricing.version).toBeDefined();
      expect(pricing.organization).toBeDefined();
      expect(pricing.organization.id).toBeDefined();
      expect(typeof pricing.private).toBe('boolean');
    });

    it('Return 200 with pricings in collection when collection filter is used.', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');

      const pricingInCollection = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      await createPricingForOrganization({ organizationId, isPrivate: false });

      const collection = await createTestCollectionWithPricings(
        { _organizationId: organizationId },
        [pricingInCollection.serviceName]
      );

      const response = await request(app)
        .get(
          `${BASE_PATH}/users/me/pricings?collection=${encodeURIComponent(collection.slug || '')}`
        )
        .set('Authorization', `Bearer ${user.token}`);

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.pricings)).toBe(true);
      expect(response.body.pricings.length).toBe(1);
      expect(response.body.pricings[0].name).toBe(pricingInCollection.serviceName);
    });

    it('Return 200 with pricings from org where user is MEMBER with scoped permissions only.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      const accessiblePricing = await createPricingForOrganization({
        organizationId,
        isPrivate: true,
      });

      await createPricingForOrganization({ organizationId, isPrivate: true });

      await createEntityScopedPermission(
        member.id,
        organizationId,
        accessiblePricing.serviceName,
        'pricing',
        {
          GET: true,
          PUT: false,
          DELETE: false,
          CREATE: false,
        }
      );

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/pricings`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      expect(response.body.pricings.length).toBe(1);
      expect(response.body.pricings[0].id).toBe(accessiblePricing.id);
    });
  });

  describe('MEMBER visibility of pricings without collection', () => {
    it('Return 200 and public pricings without collection for MEMBER via /users/me/pricings.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      const publicPricingNoCollection = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/users/me/pricings`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      const pricingNames = response.body.pricings.map((p: any) => p.name);
      expect(pricingNames).toContain(publicPricingNoCollection.serviceName);
    });

    it('Return 200 and public pricings without collection via org endpoint for MEMBER.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      const publicPricingNoCollection = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      const pricingNames = response.body.pricings.map((p: any) => p.name);
      expect(pricingNames).toContain(publicPricingNoCollection.serviceName);
    });
  });

  describe('GET /api/v1/pricings with excludePricingsInCollection filter', () => {
    it('Return 200 and only pricings without collection when excludePricingsInCollection=true.', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const pricingWithoutCollection = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      const pricingInCollection = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      await createTestCollectionWithPricings(
        { _organizationId: organizationId },
        [pricingInCollection.serviceName]
      );

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}?excludePricingsInCollection=true`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(response.body.pricings.length).toBeGreaterThanOrEqual(1);
      const pricingNames = response.body.pricings.map((p: any) => p.name);
      expect(pricingNames).toContain(pricingWithoutCollection.serviceName);
      expect(pricingNames).not.toContain(pricingInCollection.serviceName);
    });

    it('Return 200 and empty list when all pricings are in collections and excludePricingsInCollection=true.', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const pricingInCollection = await createPricingForOrganization({
        organizationId,
        isPrivate: false,
      });

      await createTestCollectionWithPricings(
        { _organizationId: organizationId },
        [pricingInCollection.serviceName]
      );

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}?excludePricingsInCollection=true`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(response.body.pricings.length).toBe(0);
    });

    it('Return 400 when excludePricingsInCollection and collection are used together.', async () => {
      const { organizationId } = await createAndLoginUser('USER');

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}?excludePricingsInCollection=true&collection=some-slug`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(422);
      expect(response.body.error).toBeDefined();
    });
  });

  describe('DELETE /api/v1/pricings/:organizationId/:pricingName/:pricingVersion', () => {
    it('Return 200 and success message when owner deletes a specific pricing version.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const serviceName = `pricing_${randomSuffix()}`;
      const version = `2.0.${Math.floor(Math.random() * 1000)}`;
      await createPricingForOrganization({
        organizationId,
        serviceName,
        version,
      });

      const response = await request(app)
        .delete(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${version}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBeDefined();
    });

    it('Return 200 and success message when ADMIN deletes another user pricing version.', async () => {
      const { organizationId } = await createTestUser('USER');

      const serviceName = `pricing_${randomSuffix()}`;
      const version = `2.1.${Math.floor(Math.random() * 1000)}`;
      await createPricingForOrganization({
        organizationId,
        serviceName,
        version,
      });

      const response = await request(app)
        .delete(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${version}`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(200);
      expect(response.body.message).toBeDefined();
    });

    it('Return 403 with USER role trying to delete another user pricing version.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: requester } = await createAndLoginUser('USER');

      const serviceName = `pricing_${randomSuffix()}`;
      const version = `2.2.${Math.floor(Math.random() * 1000)}`;
      await createPricingForOrganization({
        organizationId,
        serviceName,
        version,
      });

      const response = await request(app)
        .delete(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${version}`)
        .set('Authorization', `Bearer ${requester.token}`);

      expect(response.status).toBe(403);
      expect(response.body.error).toBeDefined();
    });

    it('Return 404 with non-existing pricing version (must not return 500).', async () => {
      const { organizationId } = await createTestUser('USER');

      const response = await request(app)
        .delete(`${BASE_PATH}/pricings/${organizationId}/nonexistent_pricing/9.9.9`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });

    it('Return 404 with existing pricing name but non-existing version.', async () => {
      const { organizationId } = await createTestUser('USER');

      const serviceName = `pricing_${randomSuffix()}`;
      await createPricingForOrganization({
        organizationId,
        serviceName,
        version: '1.0.0',
      });

      const response = await request(app)
        .delete(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/nonexistent_version`)
        .set('Authorization', `Bearer ${adminUser.token}`);

      expect(response.status).toBe(404);
      expect(response.body.error).toBeDefined();
    });
  });

  describe('Pricing version name consistency', () => {
    it('Return 409 with a clear message when publishing an existing pricing version.', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const serviceName = `DuplicateVersion_${randomSuffix()}`;
      const version = '1.0.0';

      await createPricingForOrganization({
        organizationId,
        serviceName,
        version,
        isPrivate: false,
      });

      const duplicateFixture = await createValidPricingYaml(serviceName, version);
      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .field('name', serviceName)
        .field('private', 'false')
        .attach('yaml', duplicateFixture.filePath);

      expect(response.status).toBe(409);
      expect(response.body.error).toBe(
        `CONFLICT: ${serviceName} version ${version} already exists. Change the version in the YAML before publishing.`
      );

      const storedVersions = await PricingMongoose.countDocuments({
        name: serviceName,
        version,
        _organizationId: organizationId,
      });
      expect(storedVersions).toBe(1);
    });

    it('publishes a different YAML version under the existing pricing.', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const serviceName = `AdditionalVersion_${randomSuffix()}`;

      await createPricingForOrganization({
        organizationId,
        serviceName,
        version: '1.0.0',
        isPrivate: false,
      });

      const nextVersionFixture = await createValidPricingYaml(serviceName, '1.0.1');
      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .field('name', serviceName)
        .field('private', 'false')
        .attach('yaml', nextVersionFixture.filePath);

      expect(response.status).toBe(200);
      expect(response.body.version).toBe('1.0.1');
      pricingsToDelete.add(response.body.id);

      const storedVersions = await PricingMongoose.find({
        name: serviceName,
        _organizationId: organizationId,
      });
      expect(storedVersions).toHaveLength(2);
      expect(storedVersions.map(pricing => pricing.version).sort()).toEqual(['1.0.0', '1.0.1']);
    });

    it('stores the createdAt timestamp sent with a new version, keeping its time of day.', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { serviceName } = await createPricingForOrganization({
        organizationId,
        version: '1.0.0',
        isPrivate: false,
      });
      const releasedAt = new Date(Date.now() - 60 * 60 * 1000);

      const fixture = await createValidPricingYaml(serviceName, '1.0.1');
      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/1.0.1`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .field('private', 'false')
        .field('createdAt', releasedAt.toISOString())
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(200);
      pricingsToDelete.add(response.body.id);
      const stored = await PricingMongoose.findOne({
        name: serviceName,
        version: '1.0.1',
        _organizationId: organizationId,
      });
      expect(stored?.createdAt.toISOString()).toBe(releasedAt.toISOString());

      // The stored YAML says the same instant, so consumers comparing both agree.
      const storedYaml = await readPricingText(stored!.yaml);
      expect((yaml.load(storedYaml) as { createdAt: string }).createdAt).toBe(releasedAt.toISOString());
    });

    it.each([false, true])('orders versions by release date and breaks exact ties by upload date (backdated: %s).', async olderRelease => {
      const { organizationId } = await createAndLoginUser('USER');
      const { serviceName } = await createPricingForOrganization({
        organizationId,
        version: '1.0.0',
        isPrivate: false,
      });
      const releasedAt = new Date();
      const forgedAddedAt = '2000-01-01T00:00:00.000Z';

      // Publish 1.0.2 first, then 1.0.1 with the same release date or one millisecond earlier.
      const added: Record<string, string> = {};
      for (const version of ['1.0.2', '1.0.1']) {
        const fixture = await createValidPricingYaml(serviceName, version);
        const response = await request(app)
          .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${version}`)
          .set('Authorization', `Bearer ${adminUser.token}`)
          .field('private', 'false')
          .field('createdAt', new Date(releasedAt.getTime() - (olderRelease && version === '1.0.1' ? 1 : 0)).toISOString())
          .field('addedAt', forgedAddedAt)
          .attach('yaml', fixture.filePath);
        expect(response.status).toBe(200);
        pricingsToDelete.add(response.body.id);
        const stored = await PricingMongoose.findById(response.body.id).lean();
        expect(stored?.addedAt).toBeInstanceOf(Date);
        expect(stored!.addedAt!.toISOString()).not.toBe(forgedAddedAt);
        added[version] = stored!.addedAt!.toISOString();
        // Two inserts in the same millisecond would still be ordered by _id; keep them apart.
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      expect(Date.parse(added['1.0.1'])).toBeGreaterThan(Date.parse(added['1.0.2']));

      const order = olderRelease ? ['1.0.2', '1.0.1', '1.0.0'] : ['1.0.1', '1.0.2', '1.0.0'];
      const shown = await request(app).get(`${BASE_PATH}/pricings/${organizationId}/${serviceName}`);
      expect(shown.status).toBe(200);
      expect(shown.body.versions.map((v: any) => v.version)).toEqual(order);
      expect(shown.body.versions[0].addedAt).toBe(added[order[0]]);

      // The listing names the same latest version.
      const listed = await request(app).get(`${BASE_PATH}/pricings/${organizationId}`);
      const row = listed.body.pricings.find((pricing: any) => pricing.name === serviceName);
      expect(row?.version).toBe(order[0]);

      const graph = await request(app).get(`${BASE_PATH}/pricing-graphs/${organizationId}/${serviceName}`);
      expect(graph.status).toBe(200);
      expect(graph.body.lanes[0].versions.map((v: any) => v.version)).toEqual(order);

      // Updates cannot move it either.
      await PricingMongoose.updateOne({ name: serviceName, version: '1.0.1' }, { $set: { addedAt: new Date(0) } });
      const kept = await PricingMongoose.findOne({ name: serviceName, version: '1.0.1' }).lean();
      expect(kept!.addedAt!.toISOString()).toBe(added['1.0.1']);
    });

    it('Return 422 when the createdAt sent with a new version is invalid or in the future.', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { serviceName } = await createPricingForOrganization({
        organizationId,
        version: '1.0.0',
        isPrivate: false,
      });

      for (const createdAt of ['not-a-date', new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()]) {
        const fixture = await createValidPricingYaml(serviceName, '1.0.1');
        const response = await request(app)
          .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/1.0.1`)
          .set('Authorization', `Bearer ${adminUser.token}`)
          .field('private', 'false')
          .field('createdAt', createdAt)
          .attach('yaml', fixture.filePath);

        expect(response.status).toBe(422);
      }
      const count = await PricingMongoose.countDocuments({ name: serviceName, _organizationId: organizationId });
      expect(count).toBe(1);
    });

    it('should preserve the original pricing name when adding a new version', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const serviceName = `TestPricing_${randomSuffix()}`;

      // Create first version with a specific name
      const v1 = await createPricingForOrganization({
        organizationId,
        serviceName,
        version: '1.0.0',
        isPrivate: false,
      });

      expect(v1.serviceName).toBe(serviceName);

      // Create a second version using the slug
      const fixture = await createValidPricingYaml(serviceName, '2.0.0');
      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/2.0.0`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .field('private', 'false')
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(200);

      // Verify both versions exist with the SAME name in the database
      const allVersions = await PricingMongoose.find({
        name: serviceName,
        _organizationId: organizationId,
      }).sort({ version: 1 });

      expect(allVersions.length).toBe(2);
      expect(allVersions[0].name).toBe(serviceName);
      expect(allVersions[0].version).toBe('1.0.0');
      expect(allVersions[1].name).toBe(serviceName);
      expect(allVersions[1].version).toBe('2.0.0');

      // Verify slugs are the same for both versions
      expect(allVersions[0].slug).toBeDefined();
      expect(allVersions[1].slug).toBeDefined();
      expect(allVersions[0].slug).toBe(allVersions[1].slug);
    });

    it('should not use the slug as the pricing name', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const serviceName = `MyPricing_${randomSuffix()}`;

      const v1 = await createPricingForOrganization({
        organizationId,
        serviceName,
        version: '1.0.0',
        isPrivate: false,
      });

      // The slug should be lowercase version of the name
      const pricingDoc = await PricingMongoose.findOne({
        name: serviceName,
        _organizationId: organizationId,
      });
      expect(pricingDoc).toBeDefined();
      expect(pricingDoc!.name).toBe(serviceName);
      expect(pricingDoc!.slug).toBeDefined();
      expect(pricingDoc!.slug).not.toBe(serviceName); // slug is lowercase, name preserves case

      // Add another version
      const fixture = await createValidPricingYaml(serviceName, '2.0.0');
      await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/2.0.0`)
        .set('Authorization', `Bearer ${adminUser.token}`)
        .field('private', 'false')
        .attach('yaml', fixture.filePath);

      // Verify the second version also has the original name, not the slug
      const v2Doc = await PricingMongoose.findOne({
        name: serviceName,
        version: '2.0.0',
        _organizationId: organizationId,
      });
      expect(v2Doc).toBeDefined();
      expect(v2Doc!.name).toBe(serviceName);
      expect(v2Doc!.name).not.toBe(pricingDoc!.slug);
    });
  });

  describe('Auto-grant permissions on pricing creation for MEMBER', () => {
    it('Return 200 and auto-grant full permissions when MEMBER creates a new pricing.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      await createOrgScopedPermission(member.id, organizationId, 'pricing', {
        GET: false,
        PUT: false,
        DELETE: false,
        CREATE: true,
      });

      const fixture = await createValidPricingYaml(`pricing_${randomSuffix()}`);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${member.token}`)
        .field('private', 'false')
        .field('saasName', fixture.saasName)
        .field('version', fixture.version)
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(200);

      const permission = await EntityPermissionMongoose.findOne({
        _userId: member.id,
        _organizationId: organizationId,
        entityType: 'pricing',
        entitySlug: fixture.saasName.toLowerCase().replace(/\s+/g, '-'),
      });

      expect(permission).toBeDefined();
      expect((permission!.permissions as any).GET).toBe(true);
      expect((permission!.permissions as any).PUT).toBe(true);
      expect((permission!.permissions as any).DELETE).toBe(true);
      expect((permission!.permissions as any).CREATE).toBe(true);
    });

    it('Return 200 and NOT auto-grant permissions when OWNER creates a pricing.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');

      const fixture = await createValidPricingYaml(`pricing_${randomSuffix()}`);

      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('private', 'false')
        .field('saasName', fixture.saasName)
        .field('version', fixture.version)
        .attach('yaml', fixture.filePath);

      expect(response.status).toBe(200);

      const permission = await EntityPermissionMongoose.findOne({
        _userId: owner.id,
        _organizationId: organizationId,
        entityType: 'pricing',
        entitySlug: fixture.saasName.toLowerCase().replace(/\s+/g, '-'),
      });

      expect(permission).toBeNull();
    });

    it('Return 200 and NOT auto-grant full permissions when MEMBER adds a version to an existing pricing.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      // Grant org-level CREATE so member can create new pricings
      await createOrgScopedPermission(member.id, organizationId, 'pricing', {
        GET: false,
        PUT: false,
        DELETE: false,
        CREATE: true,
      });

      // Member creates a new pricing first (should get auto-granted permissions)
      const fixture1 = await createValidPricingYaml(`pricing_${randomSuffix()}`);
      await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${member.token}`)
        .field('private', 'false')
        .field('saasName', fixture1.saasName)
        .field('version', fixture1.version)
        .attach('yaml', fixture1.filePath);

      // Grant entity-level CREATE so member can add versions
      await createEntityScopedPermission(member.id, organizationId, fixture1.saasName, 'pricing', {
        GET: true,
        PUT: false,
        DELETE: false,
        CREATE: true,
      });

      // Member adds a second version to the same pricing
      const fixture2 = await createValidPricingYaml(fixture1.saasName);
      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${member.token}`)
        .field('private', 'false')
        .field('saasName', fixture2.saasName)
        .field('version', fixture2.version)
        .attach('yaml', fixture2.filePath);

      expect(response.status).toBe(200);

      // Verify permissions are NOT auto-granted when adding a version
      const permission = await EntityPermissionMongoose.findOne({
        _userId: member.id,
        _organizationId: organizationId,
        entityType: 'pricing',
        entitySlug: fixture1.saasName.toLowerCase().replace(/\s+/g, '-'),
      });

      expect(permission).toBeDefined();
      expect((permission!.permissions as any).GET).toBe(true);
      expect((permission!.permissions as any).PUT).toBe(false);
      expect((permission!.permissions as any).DELETE).toBe(false);
      expect((permission!.permissions as any).CREATE).toBe(true);
    });

    it('Return 200 and MEMBER can access private pricing with auto-granted permissions.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');

      await createMembership(member.id, organizationId, 'MEMBER');

      await createOrgScopedPermission(member.id, organizationId, 'pricing', {
        GET: false,
        PUT: false,
        DELETE: false,
        CREATE: true,
      });

      // Member creates a private pricing
      const fixture = await createValidPricingYaml(`pricing_${randomSuffix()}`);
      const postResponse = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${member.token}`)
        .field('private', 'true')
        .field('saasName', fixture.saasName)
        .field('version', fixture.version)
        .attach('yaml', fixture.filePath);

      expect(postResponse.status).toBe(200);

      // Member can GET the private pricing they created
      const getResponse = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}/${fixture.saasName}`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(getResponse.status).toBe(200);
      expect(getResponse.body.name).toBe(fixture.saasName);

      // Member can UPDATE the pricing they created
      const putResponse = await request(app)
        .put(`${BASE_PATH}/pricings/${organizationId}/${fixture.saasName}`)
        .set('Authorization', `Bearer ${member.token}`)
        .send({ url: 'https://example.com/updated' });

      expect(putResponse.status).toBe(200);

      // Member can DELETE the pricing they created
      const deleteResponse = await request(app)
        .delete(`${BASE_PATH}/pricings/${organizationId}/${fixture.saasName}`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(deleteResponse.status).toBe(200);
      expect(deleteResponse.body.message).toBeDefined();
    });
  });
  describe('Pricings with public and private versions', { timeout: 20000 }, () => {
    /**
     * Creates one pricing whose versions have the given visibility, oldest first,
     * and pins their createdAt so "newest" does not depend on the fixture dates.
     */
    const createMixedPricing = async (organizationId: string, visibilities: boolean[]) => {
      const { serviceName } = await createPricingForOrganization({
        organizationId,
        version: '1.0.0',
        isPrivate: visibilities[0],
      });

      for (const [index, isPrivate] of visibilities.slice(1).entries()) {
        const version = `${index + 2}.0.0`;
        const fixture = await createValidPricingYaml(serviceName, version);
        const response = await request(app)
          .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${version}`)
          .set('Authorization', `Bearer ${adminUser.token}`)
          .field('private', String(isPrivate))
          .attach('yaml', fixture.filePath);
        if (response.status !== 200) {
          throw new Error(`Version creation failed with ${response.status}: ${JSON.stringify(response.body)}`);
        }
      }

      const docs = await PricingMongoose.find({ name: serviceName, _organizationId: organizationId }).sort({ version: 1 });
      for (const [index, doc] of docs.entries()) {
        await PricingMongoose.updateOne({ _id: doc._id }, { createdAt: new Date(Date.UTC(2020, 0, index + 1)) });
        pricingsToDelete.add(doc._id.toString());
      }

      return { serviceName, slug: docs[0].slug as string };
    };

    const listedVersion = (body: any, serviceName: string) =>
      body.pricings.find((p: any) => p.name === serviceName)?.version;

    it('lists the newest public version when the newest version is private.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { serviceName } = await createMixedPricing(organizationId, [false, false, true]);

      const response = await request(app).get(`${BASE_PATH}/pricings/${organizationId}`);

      expect(response.status).toBe(200);
      expect(listedVersion(response.body, serviceName)).toBe('2.0.0');
    });

    it('lists the newest public version in the public catalogue.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { serviceName } = await createMixedPricing(organizationId, [false, true]);

      const response = await request(app).get(`${BASE_PATH}/pricings?name=${serviceName}`);

      expect(response.status).toBe(200);
      expect(listedVersion(response.body, serviceName)).toBe('1.0.0');
    });

    it('lists the newest version, private included, to the OWNER.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { serviceName } = await createMixedPricing(organizationId, [false, true]);

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(listedVersion(response.body, serviceName)).toBe('2.0.0');
    });

    it('lists the newest private version to a MEMBER with GET permission on the pricing.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');
      const { serviceName, slug } = await createMixedPricing(organizationId, [false, true]);
      await createEntityScopedPermission(member.id, organizationId, slug, 'pricing', {
        GET: true, PUT: false, DELETE: false, CREATE: false,
      });

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      expect(listedVersion(response.body, serviceName)).toBe('2.0.0');
    });

    it('does not list a pricing whose versions are all private.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { serviceName } = await createMixedPricing(organizationId, [true, true]);

      const response = await request(app).get(`${BASE_PATH}/pricings/${organizationId}`);

      expect(response.status).toBe(200);
      expect(listedVersion(response.body, serviceName)).toBeUndefined();
    });

    it('shows only the public versions in the pricing card when the first stored version is private.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: outsider } = await createAndLoginUser('USER');
      const { slug } = await createMixedPricing(organizationId, [true, false, true]);

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}/${slug}`)
        .set('Authorization', `Bearer ${outsider.token}`);

      expect(response.status).toBe(200);
      expect(response.body.versions.map((v: any) => v.version)).toEqual(['2.0.0']);
    });

    it('hides the private versions from a MEMBER without permissions on the pricing.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');
      const { slug } = await createMixedPricing(organizationId, [true, false]);

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}/${slug}`)
        .set('Authorization', `Bearer ${member.token}`);

      expect(response.status).toBe(200);
      expect(response.body.versions.map((v: any) => v.version)).toEqual(['2.0.0']);
    });

    it('shows every version in the pricing card to the OWNER.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { slug } = await createMixedPricing(organizationId, [true, false]);

      const response = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}/${slug}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(response.status).toBe(200);
      expect(response.body.versions.map((v: any) => v.version)).toEqual(['2.0.0', '1.0.0']);
    });

    it('returns 404 for the pricing card when every version is private.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { slug } = await createMixedPricing(organizationId, [true, true]);

      const response = await request(app).get(`${BASE_PATH}/pricings/${organizationId}/${slug}`);

      expect(response.status).toBe(404);
    });

    it('returns 404 for the configuration space of a private version to an anonymous user.', async () => {
      const { organizationId } = await createTestUser('USER');
      const { slug } = await createMixedPricing(organizationId, [false, true]);

      const response = await request(app).get(`${BASE_PATH}/pricings/${organizationId}/${slug}/2.0.0`);

      expect(response.status).toBe(404);
    });

    describe('PUT /api/v1/pricings/:organizationId/:pricingName/:pricingVersion', () => {
      it('changes the visibility of that version only.', async () => {
        const { user: owner, organizationId } = await createAndLoginUser('USER');
        const { slug } = await createMixedPricing(organizationId, [false, false]);

        const response = await request(app)
          .put(`${BASE_PATH}/pricings/${organizationId}/${slug}/2.0.0`)
          .set('Authorization', `Bearer ${owner.token}`)
          .send({ private: true });

        expect(response.status).toBe(200);
        const visibility = Object.fromEntries(response.body.versions.map((v: any) => [v.version, v.private]));
        expect(visibility).toEqual({ '1.0.0': false, '2.0.0': true });
      });

      it('makes a private version public again.', async () => {
        const { user: owner, organizationId } = await createAndLoginUser('USER');
        const { slug } = await createMixedPricing(organizationId, [true, true]);

        const response = await request(app)
          .put(`${BASE_PATH}/pricings/${organizationId}/${slug}/1.0.0`)
          .set('Authorization', `Bearer ${owner.token}`)
          .send({ private: false });

        expect(response.status).toBe(200);
        const anonymous = await request(app).get(`${BASE_PATH}/pricings/${organizationId}/${slug}`);
        expect(anonymous.body.versions.map((v: any) => v.version)).toEqual(['1.0.0']);
      });

      it('returns 403 to a MEMBER without PUT permission.', async () => {
        const { organizationId } = await createTestUser('USER');
        const { user: member } = await createAndLoginUser('USER');
        await createMembership(member.id, organizationId, 'MEMBER');
        const { slug } = await createMixedPricing(organizationId, [false]);

        const response = await request(app)
          .put(`${BASE_PATH}/pricings/${organizationId}/${slug}/1.0.0`)
          .set('Authorization', `Bearer ${member.token}`)
          .send({ private: true });

        expect(response.status).toBe(403);
        expect((await PricingMongoose.findOne({ slug, _organizationId: organizationId }))?.private).toBe(false);
      });

      it('returns 401 without authentication.', async () => {
        const { organizationId } = await createTestUser('USER');
        const { slug } = await createMixedPricing(organizationId, [false]);

        const response = await request(app)
          .put(`${BASE_PATH}/pricings/${organizationId}/${slug}/1.0.0`)
          .send({ private: true });

        expect(response.status).toBe(401);
      });

      it('returns 422 when private is missing.', async () => {
        const { user: owner, organizationId } = await createAndLoginUser('USER');
        const { slug } = await createMixedPricing(organizationId, [false]);

        const response = await request(app)
          .put(`${BASE_PATH}/pricings/${organizationId}/${slug}/1.0.0`)
          .set('Authorization', `Bearer ${owner.token}`)
          .send({});

        expect(response.status).toBe(422);
      });

      it('returns 404 for a version that does not exist.', async () => {
        const { user: owner, organizationId } = await createAndLoginUser('USER');
        const { slug } = await createMixedPricing(organizationId, [false]);

        const response = await request(app)
          .put(`${BASE_PATH}/pricings/${organizationId}/${slug}/9.9.9`)
          .set('Authorization', `Bearer ${owner.token}`)
          .send({ private: true });

        expect(response.status).toBe(404);
      });
    });
  });

  // Each fork case seeds two organizations, a source pricing and then the fork itself,
  // which parses and analyses two YAML files: slower than the 5s default.
  describe('Pricing follows', { timeout: 20000 }, () => {
    const followPath = (organizationId: string, slug: string) =>
      `${BASE_PATH}/pricing-follows/${organizationId}/${slug}`;

    const slugOf = async (pricingDocId: string) =>
      (await PricingMongoose.findOne({ _id: pricingDocId }).lean())!.slug as string;

    const publishVersion = async (
      token: string,
      organizationId: string,
      slug: string,
      saasName: string,
      isPrivate = false
    ) => {
      const fixture = await createValidPricingYaml(saasName);
      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}/${slug}/${fixture.version}`)
        .set('Authorization', `Bearer ${token}`)
        .field('private', String(isPrivate))
        .attach('yaml', fixture.filePath);
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      if (response.body?.id) pricingsToDelete.add(response.body.id);
      return fixture.version;
    };

    const pricingUpdates = async (token: string) => {
      const response = await request(app).get(`${BASE_PATH}/notifications`).set('Authorization', `Bearer ${token}`);
      return (response.body as any[]).filter(notification => notification.kind === 'PricingUpdated');
    };

    // Followers are notified without awaiting the publish request.
    const settle = () => new Promise(resolve => setTimeout(resolve, 300));

    it('Follow, check and unfollow a public pricing of another organization.', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { user: follower } = await createAndLoginUser('USER');
      const pricing = await createPricingForOrganization({ organizationId });
      const slug = await slugOf(pricing.id);

      const before = await request(app).get(followPath(organizationId, slug)).set('Authorization', `Bearer ${follower.token}`);
      expect(before.status).toBe(200);
      expect(before.body.following).toBe(false);

      const follow = await request(app).put(followPath(organizationId, slug)).set('Authorization', `Bearer ${follower.token}`);
      expect(follow.status).toBe(200);
      expect(follow.body.following).toBe(true);

      const after = await request(app).get(followPath(organizationId, slug)).set('Authorization', `Bearer ${follower.token}`);
      expect(after.body.following).toBe(true);

      const unfollow = await request(app).delete(followPath(organizationId, slug)).set('Authorization', `Bearer ${follower.token}`);
      expect(unfollow.status).toBe(200);
      expect(unfollow.body.following).toBe(false);
    });

    it('Return 404 when following a private pricing of an organization the user does not belong to.', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { user: outsider } = await createAndLoginUser('USER');
      const pricing = await createPricingForOrganization({ organizationId, isPrivate: true });

      const response = await request(app)
        .put(followPath(organizationId, await slugOf(pricing.id)))
        .set('Authorization', `Bearer ${outsider.token}`);

      expect(response.status).toBe(404);
    });

    it('Return 401 without authentication.', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const pricing = await createPricingForOrganization({ organizationId });

      const response = await request(app).put(followPath(organizationId, await slugOf(pricing.id)));

      expect(response.status).toBe(401);
    });

    it('Notify followers, but not the author, when a new version is published.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: follower } = await createAndLoginUser('USER');
      const pricing = await createPricingForOrganization({ organizationId });
      const slug = await slugOf(pricing.id);
      await request(app).put(followPath(organizationId, slug)).set('Authorization', `Bearer ${follower.token}`);
      await request(app).put(followPath(organizationId, slug)).set('Authorization', `Bearer ${owner.token}`);

      const version = await publishVersion(owner.token, organizationId, slug, pricing.serviceName);
      await settle();

      const received = await pricingUpdates(follower.token);
      expect(received).toHaveLength(1);
      expect(received[0].message).toContain(version);
      expect(received[0].data).toMatchObject({ organizationId, pricingSlug: slug, version });
      expect(await pricingUpdates(owner.token)).toHaveLength(0);
    });

    it('Stop notifying a user after they unfollow the pricing.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: follower } = await createAndLoginUser('USER');
      const pricing = await createPricingForOrganization({ organizationId });
      const slug = await slugOf(pricing.id);
      await request(app).put(followPath(organizationId, slug)).set('Authorization', `Bearer ${follower.token}`);
      await request(app).delete(followPath(organizationId, slug)).set('Authorization', `Bearer ${follower.token}`);

      await publishVersion(owner.token, organizationId, slug, pricing.serviceName);
      await settle();

      expect(await pricingUpdates(follower.token)).toHaveLength(0);
    });

    it('Tell followers about a private version only if they may read it.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: outsider } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      const { user: reader } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');
      await createMembership(reader.id, organizationId, 'MEMBER');
      const pricing = await createPricingForOrganization({ organizationId });
      const slug = await slugOf(pricing.id);
      await createEntityScopedPermission(reader.id, organizationId, slug, 'pricing', {
        GET: true,
        PUT: false,
        DELETE: false,
        CREATE: false,
      });
      for (const follower of [outsider, member, reader]) {
        await request(app).put(followPath(organizationId, slug)).set('Authorization', `Bearer ${follower.token}`);
      }

      await publishVersion(owner.token, organizationId, slug, pricing.serviceName, true);
      await settle();

      // Being a member is not enough: the private version needs GET on the pricing (or its collection).
      expect(await pricingUpdates(outsider.token)).toHaveLength(0);
      expect(await pricingUpdates(member.token)).toHaveLength(0);
      expect(await pricingUpdates(reader.token)).toHaveLength(1);
    });

    it('Skip the in-app notification when the follower turned off the Pricing Updated inbox channel.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: follower } = await createAndLoginUser('USER');
      const pricing = await createPricingForOrganization({ organizationId });
      const slug = await slugOf(pricing.id);
      await request(app).put(followPath(organizationId, slug)).set('Authorization', `Bearer ${follower.token}`);
      await request(app)
        .put(`${BASE_PATH}/users/me/settings/notifications`)
        .set('Authorization', `Bearer ${follower.token}`)
        .send({ PricingUpdated: { email: false, inbox: false } });

      await publishVersion(owner.token, organizationId, slug, pricing.serviceName);
      await settle();

      expect(await pricingUpdates(follower.token)).toHaveLength(0);
    });
  });

  describe('POST /api/v1/pricing-forks', { timeout: 20000 }, () => {
    const trackFork = (body: any) => {
      if (body?.id) {
        pricingsToDelete.add(body.id);
      }
      if (typeof body?.yaml === 'string') {
        const relativePath = body.yaml.replace(/^https?:\/\/[^/]+\//, '');
        generatedFilesToDelete.add(path.resolve(process.cwd(), 'public', relativePath));
      }
    };

    const forkRequest = (token: string, payload: Record<string, unknown>) =>
      request(app)
        .post(`${BASE_PATH}/pricing-forks`)
        .set('Authorization', `Bearer ${token}`)
        .send(payload);

    it('Return 200 and a new pricing carrying its origin when the target organization has no match.', async () => {
      const { organizationId: sourceOrganizationId } = await createAndLoginUser('USER');
      const { user: forker, organizationId: targetOrganizationId } = await createAndLoginUser('USER');
      const source = await createPricingForOrganization({ organizationId: sourceOrganizationId });

      const response = await forkRequest(forker.token, {
        sourceOrganizationId,
        sourceSlug: source.serviceName,
        sourceVersion: source.version,
        targetOrganizationId,
      });
      trackFork(response.body);

      expect(response.status).toBe(200);
      expect(response.body.name).toBe(source.serviceName);
      expect(response.body._organizationId).toBe(targetOrganizationId);
      expect(response.body.forkedFrom).toMatchObject({
        organizationId: sourceOrganizationId,
        name: source.serviceName,
        version: source.version,
      });
      expect(response.body.forkedFrom.organizationName).toBeTruthy();
    });

    it('Return a forked version whose createdAt is the moment of the fork, not the origin version date.', async () => {
      const { organizationId: sourceOrganizationId } = await createAndLoginUser('USER');
      const { user: forker, organizationId: targetOrganizationId } = await createAndLoginUser('USER');
      const source = await createPricingForOrganization({ organizationId: sourceOrganizationId });

      const originVersion = await PricingMongoose.findOne({ _id: source.id }).lean();
      const forkedAfter = Date.now();

      const response = await forkRequest(forker.token, {
        sourceOrganizationId,
        sourceSlug: source.serviceName,
        sourceVersion: source.version,
        targetOrganizationId,
      });
      trackFork(response.body);

      expect(response.status).toBe(200);
      const forkedCreatedAt = new Date(response.body.createdAt).getTime();
      expect(forkedCreatedAt).toBeGreaterThanOrEqual(forkedAfter - 1000);
      expect(forkedCreatedAt).not.toBe(new Date(originVersion!.createdAt).getTime());

      // The forked YAML carries the fork's instant too, not the origin version's date.
      const forked = await PricingMongoose.findOne({ _id: response.body.id }).lean();
      const forkedYaml = await readPricingText(forked!.yaml);
      expect(new Date((yaml.load(forkedYaml) as { createdAt: string }).createdAt).getTime()).toBe(forkedCreatedAt);
    });

    it('Ask for a different name, writing nothing, when the target organization already has a pricing with the same name.', async () => {
      const { organizationId: sourceOrganizationId } = await createAndLoginUser('USER');
      const { user: forker, organizationId: targetOrganizationId } = await createAndLoginUser('USER');

      const sharedName = `pricing_${randomSuffix()}`;
      const source = await createPricingForOrganization({
        organizationId: sourceOrganizationId,
        serviceName: sharedName,
        version: '1.0.0',
      });
      await createPricingForOrganization({
        organizationId: targetOrganizationId,
        serviceName: sharedName,
        version: '2.0.0',
      });

      const response = await forkRequest(forker.token, {
        sourceOrganizationId,
        sourceSlug: source.serviceName,
        sourceVersion: source.version,
        targetOrganizationId,
      });

      expect(response.status).toBe(200);
      expect(response.body.nameTaken).toBe(true);
      expect(response.body.existingPricing.name).toBe(sharedName);
      expect(await PricingMongoose.countDocuments({ _organizationId: targetOrganizationId })).toBe(1);
    });

    it('Return 409 when the requested name already belongs to a pricing in the target organization.', async () => {
      const { organizationId: sourceOrganizationId } = await createAndLoginUser('USER');
      const { user: forker, organizationId: targetOrganizationId } = await createAndLoginUser('USER');

      const existingName = `pricing_${randomSuffix()}`;
      const source = await createPricingForOrganization({ organizationId: sourceOrganizationId });
      await createPricingForOrganization({
        organizationId: targetOrganizationId,
        serviceName: existingName,
        version: '2.0.0',
      });

      const response = await forkRequest(forker.token, {
        sourceOrganizationId,
        sourceSlug: source.serviceName,
        sourceVersion: source.version,
        targetOrganizationId,
        name: existingName,
      });

      expect(response.status).toBe(409);
      expect(response.body.error).toContain('CONFLICT');
      expect(await PricingMongoose.countDocuments({ _organizationId: targetOrganizationId })).toBe(1);
    });

    it('Do not let a second fork of the same origin go into the existing fork, even with another version.', async () => {
      const { organizationId: sourceOrganizationId } = await createAndLoginUser('USER');
      const { user: forker, organizationId: targetOrganizationId } = await createAndLoginUser('USER');
      const source = await createPricingForOrganization({
        organizationId: sourceOrganizationId,
        version: '1.0.0',
      });
      const secondVersion = await createPricingForOrganization({
        organizationId: sourceOrganizationId,
        serviceName: source.serviceName,
        version: '2.0.0',
      });

      const first = await forkRequest(forker.token, {
        sourceOrganizationId,
        sourceSlug: source.serviceName,
        sourceVersion: source.version,
        targetOrganizationId,
      });
      trackFork(first.body);
      expect(first.status).toBe(200);

      const second = await forkRequest(forker.token, {
        sourceOrganizationId,
        sourceSlug: source.serviceName,
        sourceVersion: secondVersion.version,
        targetOrganizationId,
      });
      expect(second.status).toBe(200);
      expect(second.body.nameTaken).toBe(true);

      const forced = await forkRequest(forker.token, {
        sourceOrganizationId,
        sourceSlug: source.serviceName,
        sourceVersion: secondVersion.version,
        targetOrganizationId,
        name: source.serviceName,
      });
      expect(forced.status).toBe(409);
      expect(await PricingMongoose.countDocuments({ _organizationId: targetOrganizationId })).toBe(1);
    });

    it('Create a separate pricing, leaving the first fork untouched, when forking again under another name.', async () => {
      const { organizationId: sourceOrganizationId } = await createAndLoginUser('USER');
      const { user: forker, organizationId: targetOrganizationId } = await createAndLoginUser('USER');
      const source = await createPricingForOrganization({ organizationId: sourceOrganizationId });

      const first = await forkRequest(forker.token, {
        sourceOrganizationId,
        sourceSlug: source.serviceName,
        sourceVersion: source.version,
        targetOrganizationId,
      });
      trackFork(first.body);
      expect(first.status).toBe(200);

      const anotherName = `fork_${randomSuffix()}`;
      const second = await forkRequest(forker.token, {
        sourceOrganizationId,
        sourceSlug: source.serviceName,
        sourceVersion: source.version,
        targetOrganizationId,
        name: anotherName,
      });
      trackFork(second.body);

      expect(second.status).toBe(200);
      expect(second.body.name).toBe(anotherName);
      expect(second.body.slug).not.toBe(first.body.slug);
      expect(second.body.forkedFrom.version).toBe(source.version);

      const stillThere = await PricingMongoose.find({
        _organizationId: targetOrganizationId,
        slug: first.body.slug,
      }).lean();
      expect(stillThere).toHaveLength(1);
      expect(stillThere[0].name).toBe(first.body.name);
    });

    it('Return 200 when the forker publishes a new version to the forked pricing, as owner and as MEMBER.', async () => {
      const { organizationId: sourceOrganizationId } = await createAndLoginUser('USER');
      const { user: owner, organizationId: targetOrganizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, targetOrganizationId, 'MEMBER');
      await createOrgScopedPermission(member.id, targetOrganizationId, 'pricing', {
        GET: false,
        PUT: false,
        DELETE: false,
        CREATE: true,
      });
      const source = await createPricingForOrganization({ organizationId: sourceOrganizationId });

      const fork = await forkRequest(member.token, {
        sourceOrganizationId,
        sourceSlug: source.serviceName,
        sourceVersion: source.version,
        targetOrganizationId,
        name: `renamed_${Date.now()}`,
      });
      trackFork(fork.body);
      expect(fork.status).toBe(200);

      const fixture = await createValidPricingYaml(source.serviceName);
      const asMember = await request(app)
        .post(`${BASE_PATH}/pricings/${targetOrganizationId}/${fork.body.slug}/${fixture.version}`)
        .set('Authorization', `Bearer ${member.token}`)
        .field('private', 'false')
        .attach('yaml', fixture.filePath);
      expect(asMember.status, JSON.stringify(asMember.body)).toBe(200);

      const fixture2 = await createValidPricingYaml(source.serviceName);
      const asOwner = await request(app)
        .post(`${BASE_PATH}/pricings/${targetOrganizationId}/${fork.body.slug}/${fixture2.version}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('private', 'false')
        .attach('yaml', fixture2.filePath);
      expect(asOwner.status, JSON.stringify(asOwner.body)).toBe(200);
    });

    it('Return 422 when forking a pricing into its own organization.', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const source = await createPricingForOrganization({ organizationId });

      const response = await forkRequest(owner.token, {
        sourceOrganizationId: organizationId,
        sourceSlug: source.serviceName,
        sourceVersion: source.version,
        targetOrganizationId: organizationId,
      });

      expect(response.status).toBe(422);
      expect(response.body.error).toContain('INVALID DATA');
    });

    it('Return 422 when required fields are missing.', async () => {
      const { user: forker, organizationId: targetOrganizationId } = await createAndLoginUser('USER');

      const response = await forkRequest(forker.token, { targetOrganizationId });

      expect(response.status).toBe(422);
      expect(response.body.error).toContain('INVALID DATA');
    });

    it('Return 404 when the source pricing does not exist.', async () => {
      const { organizationId: sourceOrganizationId } = await createAndLoginUser('USER');
      const { user: forker, organizationId: targetOrganizationId } = await createAndLoginUser('USER');

      const response = await forkRequest(forker.token, {
        sourceOrganizationId,
        sourceSlug: `missing_${randomSuffix()}`,
        sourceVersion: '1.0.0',
        targetOrganizationId,
      });

      expect(response.status).toBe(404);
    });

    it('Return 401 without an Authorization header.', async () => {
      const { organizationId: sourceOrganizationId } = await createAndLoginUser('USER');
      const { organizationId: targetOrganizationId } = await createAndLoginUser('USER');
      const source = await createPricingForOrganization({ organizationId: sourceOrganizationId });

      const response = await request(app)
        .post(`${BASE_PATH}/pricing-forks`)
        .send({
          sourceOrganizationId,
          sourceSlug: source.serviceName,
          sourceVersion: source.version,
          targetOrganizationId,
        });

      expect(response.status).toBe(401);
    });

    it('Return 403 when the forker is not allowed to create pricings in the target organization.', async () => {
      const { organizationId: sourceOrganizationId } = await createAndLoginUser('USER');
      const { organizationId: foreignOrganizationId } = await createAndLoginUser('USER');
      const { user: forker } = await createAndLoginUser('USER');
      const source = await createPricingForOrganization({ organizationId: sourceOrganizationId });

      const response = await forkRequest(forker.token, {
        sourceOrganizationId,
        sourceSlug: source.serviceName,
        sourceVersion: source.version,
        targetOrganizationId: foreignOrganizationId,
      });

      expect(response.status).toBe(403);
      expect(response.body.error).toContain('PERMISSION ERROR');
    });

    it('Leave the origin YAML file untouched after forking.', async () => {
      const { organizationId: sourceOrganizationId } = await createAndLoginUser('USER');
      const { user: forker, organizationId: targetOrganizationId } = await createAndLoginUser('USER');
      const source = await createPricingForOrganization({ organizationId: sourceOrganizationId });

      const originDocument = await PricingMongoose.findOne({ _id: source.id }).lean();
      const originalContent = await readPricingText(originDocument!.yaml);

      const response = await forkRequest(forker.token, {
        sourceOrganizationId,
        sourceSlug: source.serviceName,
        sourceVersion: source.version,
        targetOrganizationId,
      });
      trackFork(response.body);

      expect(response.status).toBe(200);
      expect(await readPricingText(originDocument!.yaml)).toBe(originalContent);
    });
  });

  describe('GET /api/v1/pricing-graphs/{organizationId}/{slug}', { timeout: 30000 }, () => {
    const graphOf = (organizationId: string, slug: string, token?: string) => {
      const call = request(app).get(`${BASE_PATH}/pricing-graphs/${organizationId}/${slug}`);
      return token ? call.set('Authorization', `Bearer ${token}`) : call;
    };
    const fork = async (token: string, payload: Record<string, unknown>) => {
      const response = await request(app).post(`${BASE_PATH}/pricing-forks`).set('Authorization', `Bearer ${token}`).send(payload);
      if (response.status !== 200) throw new Error(`Fork failed: ${response.status} ${JSON.stringify(response.body)}`);
      pricingsToDelete.add(response.body.id);
      if (typeof response.body.yaml === 'string') {
        generatedFilesToDelete.add(path.resolve(process.cwd(), 'public', response.body.yaml.replace(/^https?:\/\/[^/]+\//, '')));
      }
      return response.body;
    };

    it('Draws the pricing and the one it was forked from, joined by its first version, never its forks.', async () => {
      const { organizationId: originalOrg } = await createAndLoginUser('USER');
      const { user: personalOwner, organizationId: personalOrg } = await createAndLoginUser('USER');
      const original = await createPricingForOrganization({ organizationId: originalOrg, version: '1.0.0' });
      await createPricingForOrganization({ organizationId: originalOrg, serviceName: original.serviceName, version: '1.1.0' });

      const forked = await fork(personalOwner.token, {
        sourceOrganizationId: originalOrg,
        sourceSlug: original.serviceName,
        sourceVersion: '1.1.0',
        targetOrganizationId: personalOrg,
        name: `personal_${randomSuffix()}`,
      });

      // From the fork: its own lane first, then the original it came from.
      const fromFork = await graphOf(personalOrg, forked.slug, personalOwner.token);
      expect(fromFork.status).toBe(200);
      expect(fromFork.body.truncated).toBe(false);
      const [own, source] = fromFork.body.lanes;
      expect(own).toMatchObject({ role: 'current', slug: forked.slug, available: true });
      expect(own.versions).toHaveLength(1);
      expect(own.versions[0].forkedFrom).toEqual({ pricingId: source.pricingId, version: '1.1.0' });
      // Each readable version links its YAML, so the graph can say what changed.
      expect(own.versions[0].yaml).toMatch(/\.ya?ml$/);
      // When the fork was made, set by the server.
      expect(Date.parse(own.versions[0].addedAt)).toBeGreaterThan(Date.now() - 60 * 1000);
      expect(source).toMatchObject({ role: 'source', name: original.serviceName, available: true });
      expect(source.versions.map((v: any) => v.version).sort()).toEqual(['1.0.0', '1.1.0']);
      expect(source.organization.id).toBe(originalOrg);
      // Without merged versions, no version carries the key (CA-63).
      expect([...own.versions, ...source.versions].some((v: any) => 'mergedFrom' in v)).toBe(false);

      // From the original, anonymously: only its own lane; the forks made of it are not drawn.
      const fromOriginal = await graphOf(originalOrg, original.serviceName);
      expect(fromOriginal.status).toBe(200);
      expect(fromOriginal.body.lanes.map((lane: any) => lane.role)).toEqual(['current']);
      expect(fromOriginal.body.lanes[0].versions.some((v: any) => 'mergedFrom' in v)).toBe(false);
    });

    it('Names a source the caller may not read only by what the fork says.', async () => {
      const { organizationId: originalOrg } = await createAndLoginUser('USER');
      const { user: personalOwner, organizationId: personalOrg } = await createAndLoginUser('USER');
      const original = await createPricingForOrganization({ organizationId: originalOrg, version: '1.0.0' });
      const forked = await fork(personalOwner.token, {
        sourceOrganizationId: originalOrg,
        sourceSlug: original.serviceName,
        sourceVersion: '1.0.0',
        targetOrganizationId: personalOrg,
        name: `personal_${randomSuffix()}`,
      });

      // The original turns private: the fork's owner keeps a lane with only the label forked.
      await PricingMongoose.updateMany({ _id: original.id }, { $set: { private: true } });
      const fromFork = await graphOf(personalOrg, forked.slug, personalOwner.token);
      expect(fromFork.status).toBe(200);
      const source = fromFork.body.lanes[1];
      expect(source).toMatchObject({ role: 'source', available: false, name: original.serviceName });
      expect(source.versions).toEqual([
        { id: `${source.pricingId}:1.0.0`, version: '1.0.0', createdAt: null, addedAt: null, yaml: null, private: false, forkedFrom: null },
      ]);
    });

    it('Answers 404 for a pricing the caller may not read.', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { user: outsider } = await createAndLoginUser('USER');
      const hidden = await createPricingForOrganization({ organizationId, isPrivate: true });

      expect((await graphOf(organizationId, hidden.serviceName, outsider.token)).status).toBe(404);
      expect((await graphOf(organizationId, `missing-${randomSuffix()}`)).status).toBe(404);
    });
  });

  describe('Versions merged from a pull request', { timeout: 30000 }, () => {
    const pullRequests = (): PricingPullRequestRepository => appContainer.resolve('pricingPullRequestRepository');
    const pricingService = (): PricingService => appContainer.resolve('pricingService');
    const versionsByLabel = (versions: any[]) => Object.fromEntries(versions.map(version => [version.version, version]));
    const identityOf = async (versionId: string) => String((await PricingMongoose.findById(versionId).lean())!.pricingId);

    /**
     * Merges an open pull request as the merge does: it reserves it, publishes
     * `version` through `createVersion` with its `mergedFrom`, and marks it merged.
     */
    async function publishMerged(params: {
      owner: LeanUser;
      organizationId: string;
      name: string;
      version: string;
      pullRequest: PricingPullRequest;
    }) {
      const { pullRequest } = params;
      const lock = await pullRequests().reserveForMerge(pullRequest.id, pullRequest.proposalRevision, params.owner.id);
      const fixture = await createValidPricingYaml(params.name, params.version);
      const file = path.resolve(
        process.env.SERVER_STATICS_FOLDER || 'public',
        'static', 'pricings', 'uploaded', `merged-${randomSuffix()}.yml`
      );
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.copyFile(fixture.filePath, file);
      generatedFilesToDelete.add(file);
      const [created] = await pricingService().createVersion(
        { path: file }, params.organizationId, params.name, false, params.owner,
        undefined, undefined, undefined, { number: pullRequest.number, prId: pullRequest.id }
      );
      const versionId = String(created._id);
      pricingsToDelete.add(versionId);
      await pullRequests().markMerged(pullRequest.id, lock!.id, {
        byId: params.owner.id, at: new Date(), versionId, version: params.version, proposalRevision: pullRequest.proposalRevision,
      });
      return versionId;
    }

    /** P in its owner's organization, a fork F of it, and three merged pull requests. */
    async function mergedScenario() {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: forker, organizationId: forkOrganizationId } = await createAndLoginUser('USER');
      const pricing = await createPricingForOrganization({ organizationId, version: '1.0.0' });
      const fork = await forkPricingIntoOrganization({
        token: forker.token,
        sourceOrganizationId: organizationId,
        sourceSlug: pricing.serviceName,
        sourceVersion: '1.0.0',
        targetOrganizationId: forkOrganizationId,
        name: `fork_${randomSuffix()}`,
      });
      const pricingId = await identityOf(pricing.id);
      const forkId = await identityOf(fork.id);

      const open = (origin?: { edited: boolean }) => pullRequests().create({
        pricingId,
        title: 'Change PRO',
        description: '',
        authorId: forker.id,
        base: { versionId: pricing.id, version: '1.0.0', yaml: 'saasName: P\n' },
        proposed: { yaml: 'saasName: P\n', suggestedVersion: '2.0.0' },
        ...(origin ? {
          origin: { pricingId: forkId, versionId: fork.id, version: '1.0.0', baseVersionId: fork.id, edited: origin.edited },
        } : {}),
      });
      // A fork has one open pull request at a time, so each is merged before the next is opened.
      const proposals: Array<[string, { edited: boolean } | undefined]> = [
        ['2.0.0', { edited: false }],
        // Edited by hand after it was proposed from the fork.
        ['3.0.0', { edited: true }],
        // Proposed from the editor.
        ['4.0.0', undefined],
      ];
      const merged: Record<string, { number: number; prId: string }> = {};
      const versionIds: Record<string, string> = { '1.0.0': pricing.id };
      for (const [version, origin] of proposals) {
        const pullRequest = await open(origin);
        versionIds[version] = await publishMerged({ owner, organizationId, name: pricing.serviceName, version, pullRequest });
        merged[version] = { number: pullRequest.number, prId: pullRequest.id };
      }
      return { owner, forker, organizationId, forkOrganizationId, pricing, pricingId, fork, forkId, merged, versionIds };
    }

    const graphOf = (organizationId: string, slug: string, token?: string) => {
      const call = request(app).get(`${BASE_PATH}/pricing-graphs/${organizationId}/${slug}`);
      return token ? call.set('Authorization', `Bearer ${token}`) : call;
    };

    it('Marks merged versions in the graph, naming the fork only to who reads it and never drawing its lane.', async () => {
      const { forker, organizationId, forkOrganizationId, pricing, fork, forkId, merged } = await mergedScenario();
      // Only its own organization reads the fork from now on.
      await PricingMongoose.updateMany({ pricingId: forkId }, { $set: { private: true } });
      const { user: outsider } = await createAndLoginUser('USER');

      // The three merged pull requests are read in one query, not one each.
      const byId = vi.spyOn(PricingPullRequestMongoose, 'findById');
      const find = vi.spyOn(PricingPullRequestMongoose, 'find');
      const asForker = await graphOf(organizationId, pricing.serviceName, forker.token);
      expect(byId).not.toHaveBeenCalled();
      expect(find).toHaveBeenCalledTimes(1);
      byId.mockRestore();
      find.mockRestore();
      expect(asForker.status).toBe(200);
      expect(asForker.body.lanes.map((lane: any) => lane.role)).toEqual(['current']);
      const seen = versionsByLabel(asForker.body.lanes[0].versions);
      expect('mergedFrom' in seen['1.0.0']).toBe(false);
      expect(seen['2.0.0'].mergedFrom).toEqual({
        ...merged['2.0.0'],
        from: {
          pricingId: forkId,
          name: fork.name,
          slug: fork.slug,
          organization: { id: forkOrganizationId, name: expect.any(String), displayName: expect.any(String) },
        },
      });
      // Edited by hand after it was proposed from the fork, the version is not the fork's (CA-105).
      expect(seen['3.0.0'].mergedFrom).toEqual({ ...merged['3.0.0'], from: null });
      // Proposed from the editor: there is no fork to name.
      expect(seen['4.0.0'].mergedFrom).toEqual({ ...merged['4.0.0'], from: null });

      for (const token of [outsider.token, undefined]) {
        const response = await graphOf(organizationId, pricing.serviceName, token);
        expect(response.status).toBe(200);
        expect(response.body.lanes.map((lane: any) => lane.role)).toEqual(['current']);
        expect(versionsByLabel(response.body.lanes[0].versions)['2.0.0'].mergedFrom).toEqual({ ...merged['2.0.0'], from: null });
        expect(JSON.stringify(response.body)).not.toContain(forkId);
      }
    });

    it('Show, listings and permanent links give only the number and id of the pull request.', async () => {
      const { owner, forker, organizationId, pricing, pricingId, forkId, merged, versionIds } = await mergedScenario();

      for (const token of [owner.token, forker.token, undefined]) {
        const call = request(app).get(`${BASE_PATH}/pricings/${organizationId}/${pricing.serviceName}`);
        const shown = await (token ? call.set('Authorization', `Bearer ${token}`) : call);
        expect(shown.status).toBe(200);
        const versions = versionsByLabel(shown.body.versions);
        expect('mergedFrom' in versions['1.0.0']).toBe(false);
        for (const label of ['2.0.0', '3.0.0', '4.0.0']) {
          expect(versions[label].mergedFrom).toEqual(merged[label]);
        }
        expect(JSON.stringify(shown.body)).not.toContain(forkId);
      }

      const listed = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(listed.status).toBe(200);
      const entry = listed.body.pricings.find((item: any) => item.name === pricing.serviceName);
      // The listing shows the newest version with its own fields, as it does with forkedFrom: never the fork.
      expect(entry.version).toBe('4.0.0');
      expect(entry).not.toHaveProperty('mergedFrom.from');
      expect(JSON.stringify(listed.body)).not.toContain(forkId);

      const permalink = await request(app).get(`${BASE_PATH}/permalinks/pricing/${pricingId}?version=${versionIds['2.0.0']}`);
      expect(permalink.status).toBe(200);
      expect(permalink.body).toEqual({ location: `/pricings/${organizationId}/${pricing.serviceName}?version=${versionIds['2.0.0']}` });
    });

    it('Publishing through the API never sets mergedFrom, whatever the request says (CA-61).', async () => {
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { serviceName } = await createPricingForOrganization({ organizationId, version: '1.0.0' });
      const forged = { number: '7', prId: new mongoose.Types.ObjectId().toString() };

      const added = await createValidPricingYaml(serviceName, '2.0.0');
      const addVersion = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/2.0.0`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('private', 'false')
        .field('mergedFrom[number]', forged.number)
        .field('mergedFrom[prId]', forged.prId)
        .attach('yaml', added.filePath);
      expect(addVersion.status).toBe(200);
      pricingsToDelete.add(addVersion.body.id);
      expect('mergedFrom' in addVersion.body).toBe(false);

      const created = await createValidPricingYaml(`pricing_${randomSuffix()}`, '1.0.0');
      const createPricing = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .field('private', 'false')
        .field('mergedFrom[number]', forged.number)
        .field('mergedFrom[prId]', forged.prId)
        .attach('yaml', created.filePath);
      expect(createPricing.status).toBe(200);
      pricingsToDelete.add(createPricing.body.id);

      const updated = await request(app)
        .put(`${BASE_PATH}/pricings/${organizationId}/${serviceName}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ url: 'https://example.com/pricing', mergedFrom: forged });
      // A field the server manages is refused, as before.
      expect(updated.status).toBe(422);
      expect(updated.body.error).toContain('mergedFrom cannot be changed');

      const stored = await PricingMongoose.find({ _id: { $in: [addVersion.body.id, createPricing.body.id] } }).lean();
      expect(stored).toHaveLength(2);
      expect(stored.every(version => !('mergedFrom' in version))).toBe(true);
      expect(await PricingMongoose.countDocuments({ _organizationId: organizationId, mergedFrom: { $exists: true } })).toBe(0);

      const shown = await request(app)
        .get(`${BASE_PATH}/pricings/${organizationId}/${serviceName}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(shown.status).toBe(200);
      expect(shown.body.versions).toHaveLength(2);
      expect(shown.body.versions.every((version: any) => !('mergedFrom' in version))).toBe(true);
    });

    it('A merged version keeps the pull request it came from.', async () => {
      const { versionIds, merged } = await mergedScenario();

      await PricingMongoose.updateOne(
        { _id: versionIds['2.0.0'] },
        { $set: { mergedFrom: { number: 99, prId: new mongoose.Types.ObjectId() } } }
      );

      const stored = await PricingMongoose.findById(versionIds['2.0.0']).lean();
      expect({ number: stored!.mergedFrom!.number, prId: String(stored!.mergedFrom!.prId) }).toEqual(merged['2.0.0']);
    });
  });
});
