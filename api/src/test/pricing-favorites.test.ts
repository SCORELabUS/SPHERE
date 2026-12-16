/**
 * Favorite pricings: a user keeps pricings to find them again without remembering
 * where they live. A favorite is bound to the pricing's identity (pricingId), never
 * shows what its user can no longer read (private versions, private organizations
 * and collections), keeps unlisted pricings (they read by their link), and goes
 * with its pricing when the pricing is deleted.
 */
import dotenv from 'dotenv';
import request from 'supertest';
import fs from 'fs/promises';
import path from 'path';
import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { shutdownApp, TestApp } from './utils/testApp';
import testContainer from './utils/config/testContainer';
import { BASE_PATH } from './utils/config/variables';
import { randomSuffix } from './utils/helpers';
import { createAndLoginUser, deleteTestUser } from './utils/users/userTestUtils';
import { createTestCollection } from './utils/collections/collectionTestUtils';
import { createValidPricingYaml } from './utils/pricings/pricingTestUtils';
import { cleanupOrganization, createMembership, createTestOrganization } from './utils/organizations';
import { createEntityScopedPermission } from './utils/organizations/organizationTestUtils';
import PricingMongoose from '../main/repositories/mongoose/models/PricingMongoose';
import PricingCollectionMongoose from '../main/repositories/mongoose/models/PricingCollectionMongoose';
import PricingFavoriteMongoose from '../main/repositories/mongoose/models/PricingFavoriteMongoose';
import EntityPermissionMongoose from '../main/repositories/mongoose/models/EntityPermissionMongoose';
import { MAX_FAVORITES } from '../main/services/PricingFavoriteService';

dotenv.config();

const NONE = { GET: false, PUT: false, DELETE: false, CREATE: false };

const label = () => `${Math.floor(Math.random() * 9000) + 1000}.${Math.floor(Math.random() * 900) + 100}.${Math.floor(Math.random() * 90) + 10}`;

describe('Favorite pricings', { timeout: 60000 }, () => {
  let app: TestApp;
  const usersToDelete: Set<string> = testContainer.resolve('usersToDelete');
  const orgsToDelete: Set<string> = testContainer.resolve('orgsToDelete');
  const collectionIdsToDelete: Set<string> = testContainer.resolve('collectionIdsToDelete');
  const generatedFilesToDelete: Set<string> = testContainer.resolve('generatedFilesToDelete');
  const organizationsWithData = new Set<string>();
  const usersWithFavorites = new Set<string>();

  beforeAll(async () => {
    app = testContainer.resolve('app');
  });

  afterEach(async () => {
    await PricingFavoriteMongoose.deleteMany({ _userId: { $in: [...usersWithFavorites].map(id => new mongoose.Types.ObjectId(id)) } });
    usersWithFavorites.clear();
    for (const organizationId of organizationsWithData) {
      const objectId = new mongoose.Types.ObjectId(organizationId);
      const versions: any[] = await PricingMongoose.find({ _organizationId: objectId }).select('yaml').lean();
      for (const version of versions) {
        if (typeof version.yaml === 'string' && version.yaml.startsWith('static/pricings/uploaded/')) {
          generatedFilesToDelete.add(path.resolve(process.cwd(), 'public', version.yaml));
        }
      }
      await PricingMongoose.deleteMany({ _organizationId: objectId });
      await PricingCollectionMongoose.deleteMany({ _organizationId: objectId });
      await EntityPermissionMongoose.deleteMany({ _organizationId: objectId });
    }
    organizationsWithData.clear();
    for (const collectionId of collectionIdsToDelete) await PricingCollectionMongoose.deleteOne({ _id: collectionId });
    collectionIdsToDelete.clear();
    for (const username of usersToDelete) await deleteTestUser(username);
    usersToDelete.clear();
    for (const organizationId of orgsToDelete) await cleanupOrganization(organizationId);
    orgsToDelete.clear();
    for (const filePath of generatedFilesToDelete) await fs.rm(filePath, { force: true, recursive: true });
    generatedFilesToDelete.clear();
  });

  afterAll(async () => {
    await shutdownApp();
  });

  const newUser = async (prefix: string) => {
    const { user, organizationId } = await createAndLoginUser('USER', `${prefix}_${randomSuffix()}`);
    organizationsWithData.add(organizationId);
    usersWithFavorites.add(String((user as any).id));
    return Object.assign(user as any, { personalOrganizationId: organizationId });
  };

  const newOrganization = async (owner: any) => {
    const organization = await createTestOrganization(owner.token, { displayName: `Favorites ${randomSuffix()}` });
    organizationsWithData.add(organization.id);
    return organization;
  };

  /** Publishes a version as the web app uploads a YAML, and returns the pricing's slug and pricingId. */
  const publish = async (
    token: string,
    organizationId: string,
    name: string,
    version = label(),
    options: { private?: boolean; unlisted?: boolean } = {}
  ) => {
    const fixture = await createValidPricingYaml(name, version);
    const call = request(app)
      .post(`${BASE_PATH}/pricings/${organizationId}`)
      .set('Authorization', `Bearer ${token}`)
      .field('private', String(options.private ?? false))
      .field('saasName', name)
      .field('version', version);
    if (options.unlisted !== undefined) call.field('unlisted', String(options.unlisted));
    const response = await call.attach('yaml', fixture.filePath);
    expect([200, 201], JSON.stringify(response.body)).toContain(response.status);
    const stored: any = await PricingMongoose.findOne({ slug: response.body.slug, _organizationId: new mongoose.Types.ObjectId(organizationId) }).lean();
    return { slug: response.body.slug as string, pricingId: String(stored.pricingId), version };
  };

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const favorite = (token: string, pricingId: string) => request(app).put(`${BASE_PATH}/pricing-favorites/${pricingId}`).set(auth(token));
  const unfavorite = (token: string, pricingId: string) => request(app).delete(`${BASE_PATH}/pricing-favorites/${pricingId}`).set(auth(token));
  const list = (token: string, query = '') => request(app).get(`${BASE_PATH}/pricing-favorites${query}`).set(auth(token));
  const ids = async (token: string) => {
    const response = await request(app).get(`${BASE_PATH}/pricing-favorites/ids`).set(auth(token));
    expect(response.status).toBe(200);
    return response.body.pricingIds as string[];
  };
  const stored = (userId: string, pricingId: string) =>
    PricingFavoriteMongoose.countDocuments({ _userId: new mongoose.Types.ObjectId(userId), pricingId: new mongoose.Types.ObjectId(pricingId) });

  it('Requires a signed-in user.', async () => {
    expect((await request(app).get(`${BASE_PATH}/pricing-favorites`)).status).toBe(401);
    expect((await request(app).get(`${BASE_PATH}/pricing-favorites/ids`)).status).toBe(401);
    expect((await request(app).put(`${BASE_PATH}/pricing-favorites/${new mongoose.Types.ObjectId()}`)).status).toBe(401);
  });

  it('Adds a public pricing of another organization, idempotently, and lists it with its card data.', async () => {
    const owner = await newUser('owner');
    const organization = await newOrganization(owner);
    const pricing = await publish(owner.token, organization.id, `Fav ${randomSuffix()}`);
    const fan = await newUser('fan');

    expect((await favorite(fan.token, pricing.pricingId)).body).toEqual({ favorite: true });
    expect((await favorite(fan.token, pricing.pricingId)).status).toBe(200);
    expect(await stored(fan.id, pricing.pricingId)).toBe(1);

    expect(await ids(fan.token)).toEqual([pricing.pricingId]);
    const response = await list(fan.token);
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.total).toBe(1);
    expect(response.body.pricings[0]).toMatchObject({
      pricingId: pricing.pricingId,
      slug: pricing.slug,
      version: pricing.version,
      private: false,
      unlisted: false,
      collection: null,
      organization: { id: organization.id },
    });
    expect(response.body.pricings[0].favoritedAt).toBeTruthy();
    expect(response.body.pricings[0].analytics).toBeTypeOf('object');

    // Nobody else sees it among theirs.
    const other = await newUser('other');
    expect((await list(other.token)).body).toEqual({ pricings: [], total: 0 });
  });

  it('Lists the most recently marked first, filters by name and paginates.', async () => {
    const owner = await newUser('owner');
    const organization = await newOrganization(owner);
    const tag = randomSuffix();
    const first = await publish(owner.token, organization.id, `Alpha ${tag}`);
    const second = await publish(owner.token, organization.id, `Beta ${tag}`);
    const third = await publish(owner.token, organization.id, `Alphabet ${tag}`);
    const fan = await newUser('fan');
    for (const pricing of [first, second, third]) {
      expect((await favorite(fan.token, pricing.pricingId)).status).toBe(200);
      await new Promise(resolve => setTimeout(resolve, 5));
    }

    expect(await ids(fan.token)).toEqual([third.pricingId, second.pricingId, first.pricingId]);
    const page = await list(fan.token, '?limit=2&offset=1');
    expect(page.body.total).toBe(3);
    expect(page.body.pricings.map((entry: any) => entry.pricingId)).toEqual([second.pricingId, first.pricingId]);
    const named = await list(fan.token, '?name=ALPHA');
    expect(named.body.total).toBe(2);
    expect(named.body.pricings.map((entry: any) => entry.pricingId)).toEqual([third.pricingId, first.pricingId]);
  });

  it('Keeps a favorite through a rename and a move into a collection.', async () => {
    const owner = await newUser('owner');
    const organization = await newOrganization(owner);
    const pricing = await publish(owner.token, organization.id, `Rename ${randomSuffix()}`);
    const fan = await newUser('fan');
    await favorite(fan.token, pricing.pricingId).expect(200);

    const collection = await createTestCollection({ _organizationId: organization.id, name: `col-${randomSuffix()}` });
    await request(app).post(`${BASE_PATH}/collections/${organization.id}/${collection.slug}`)
      .set(auth(owner.token)).send({ pricingSlug: pricing.slug }).expect(200);
    await PricingMongoose.updateMany({ pricingId: new mongoose.Types.ObjectId(pricing.pricingId) }, { $set: { name: 'Renamed pricing' } });

    const entry = (await list(fan.token)).body.pricings[0];
    expect(entry).toMatchObject({ pricingId: pricing.pricingId, name: 'Renamed pricing', collection: { id: collection.id, slug: collection.slug } });
  });

  it('Hides a favorite whose versions all turn private, says nothing about it, and shows it again with access.', async () => {
    const owner = await newUser('owner');
    const organization = await newOrganization(owner);
    const pricing = await publish(owner.token, organization.id, `Private ${randomSuffix()}`);
    const fan = await newUser('fan');
    await favorite(fan.token, pricing.pricingId).expect(200);
    const filter = { pricingId: new mongoose.Types.ObjectId(pricing.pricingId) };

    await PricingMongoose.updateMany(filter, { $set: { private: true } });
    expect((await list(fan.token)).body).toEqual({ pricings: [], total: 0 });
    expect(await ids(fan.token)).toEqual([]);
    // Kept, so it comes back; adding it again answers as for a missing pricing.
    expect(await stored(fan.id, pricing.pricingId)).toBe(1);
    expect((await favorite(fan.token, pricing.pricingId)).status).toBe(404);
    // Removing answers the same as for any pricing.
    expect((await unfavorite(fan.token, new mongoose.Types.ObjectId().toString())).body).toEqual({ favorite: false });

    // Their organization's owner still sees it, private version and all.
    await favorite(owner.token, pricing.pricingId).expect(200);
    expect((await list(owner.token)).body.pricings[0]).toMatchObject({ pricingId: pricing.pricingId, private: true });

    // Given GET on the pricing, the fan sees it again.
    await createMembership(fan.id, organization.id, 'MEMBER');
    await createEntityScopedPermission(fan.id, organization.id, pricing.slug, 'pricing', { ...NONE, GET: true });
    expect(await ids(fan.token)).toEqual([pricing.pricingId]);
  });

  it('Shows the newest public version to who may not read the newest, private one.', async () => {
    const owner = await newUser('owner');
    const organization = await newOrganization(owner);
    const name = `Mixed ${randomSuffix()}`;
    const older = await publish(owner.token, organization.id, name, '1.0.0');
    const newer = await publish(owner.token, organization.id, name, '2.0.0', { private: true });
    expect(newer.pricingId).toBe(older.pricingId);
    const fan = await newUser('fan');
    await favorite(fan.token, older.pricingId).expect(200);
    await favorite(owner.token, older.pricingId).expect(200);

    expect((await list(fan.token)).body.pricings[0]).toMatchObject({ version: '1.0.0', private: false });
    expect((await list(owner.token)).body.pricings[0]).toMatchObject({ version: '2.0.0', private: true });
  });

  it('Keeps an unlisted pricing, which reads by its link, among its user\'s favorites.', async () => {
    const owner = await newUser('owner');
    const organization = await newOrganization(owner);
    const pricing = await publish(owner.token, organization.id, `Unlisted ${randomSuffix()}`, label(), { unlisted: true });
    const fan = await newUser('fan');

    await favorite(fan.token, pricing.pricingId).expect(200);
    expect((await list(fan.token)).body.pricings[0]).toMatchObject({ pricingId: pricing.pricingId, unlisted: true });
  });

  it('Hides favorites of a private organization from who is not in it, and of a private collection from who may not read it.', async () => {
    const owner = await newUser('owner');
    const organization = await newOrganization(owner);
    const inOrganization = await publish(owner.token, organization.id, `Org ${randomSuffix()}`);
    const collection = await createTestCollection({ _organizationId: organization.id, name: `private-${randomSuffix()}`, private: true });
    const inCollection = await publish(owner.token, organization.id, `Col ${randomSuffix()}`);
    await request(app).post(`${BASE_PATH}/collections/${organization.id}/${collection.slug}`)
      .set(auth(owner.token)).send({ pricingSlug: inCollection.slug }).expect(200);

    const fan = await newUser('fan');
    await favorite(fan.token, inOrganization.pricingId).expect(200);
    expect((await favorite(fan.token, inCollection.pricingId)).status).toBe(404);
    const member = await newUser('member');
    await createMembership(member.id, organization.id, 'MEMBER');
    expect((await favorite(member.token, inCollection.pricingId)).status).toBe(404);
    await createEntityScopedPermission(member.id, organization.id, collection.slug, 'collection', { ...NONE, GET: true });
    await favorite(member.token, inCollection.pricingId).expect(200);
    expect(await ids(member.token)).toEqual([inCollection.pricingId]);

    await request(app).put(`${BASE_PATH}/orgs/${organization.id}`).set(auth(owner.token)).send({ visibility: 'private' }).expect(200);
    expect(await ids(fan.token)).toEqual([]);
    expect(await ids(member.token)).toEqual([inCollection.pricingId]);
  });

  it('Deletes the favorites of a deleted pricing, for every user.', async () => {
    const owner = await newUser('owner');
    const organization = await newOrganization(owner);
    const pricing = await publish(owner.token, organization.id, `Gone ${randomSuffix()}`);
    const fan = await newUser('fan');
    await favorite(fan.token, pricing.pricingId).expect(200);
    await favorite(owner.token, pricing.pricingId).expect(200);

    await request(app).delete(`${BASE_PATH}/pricings/${organization.id}/${pricing.slug}`).set(auth(owner.token)).expect(200);
    expect(await PricingFavoriteMongoose.countDocuments({ pricingId: new mongoose.Types.ObjectId(pricing.pricingId) })).toBe(0);
    expect((await list(fan.token)).body.total).toBe(0);
    expect((await favorite(fan.token, pricing.pricingId)).status).toBe(404);
  });

  it('Removes a favorite, idempotently, and refuses a malformed id.', async () => {
    const owner = await newUser('owner');
    const organization = await newOrganization(owner);
    const pricing = await publish(owner.token, organization.id, `Remove ${randomSuffix()}`);
    const fan = await newUser('fan');
    await favorite(fan.token, pricing.pricingId).expect(200);

    expect((await unfavorite(fan.token, pricing.pricingId)).body).toEqual({ favorite: false });
    expect((await unfavorite(fan.token, pricing.pricingId)).status).toBe(200);
    expect(await stored(fan.id, pricing.pricingId)).toBe(0);
    expect((await unfavorite(fan.token, 'not-an-id')).status).toBe(404);
    expect((await favorite(fan.token, 'not-an-id')).status).toBe(404);
  });

  it(`Keeps at most ${MAX_FAVORITES} favorites per user, and keeps one already there when full.`, async () => {
    const owner = await newUser('owner');
    const organization = await newOrganization(owner);
    const kept = await publish(owner.token, organization.id, `Kept ${randomSuffix()}`);
    const extra = await publish(owner.token, organization.id, `Extra ${randomSuffix()}`);
    const fan = await newUser('fan');
    await favorite(fan.token, kept.pricingId).expect(200);
    const userId = new mongoose.Types.ObjectId(fan.id);
    await PricingFavoriteMongoose.insertMany(
      Array.from({ length: MAX_FAVORITES - 1 }, () => ({ _userId: userId, pricingId: new mongoose.Types.ObjectId() }))
    );

    const refused = await favorite(fan.token, extra.pricingId);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain(String(MAX_FAVORITES));
    await favorite(fan.token, kept.pricingId).expect(200);
    // Favorites whose pricing is gone are never listed.
    expect((await list(fan.token)).body.total).toBe(1);
  });
});
