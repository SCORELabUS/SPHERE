import dotenv from 'dotenv';
import request from 'supertest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { createWriteStream } from 'fs';
import archiver from 'archiver';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { shutdownApp, TestApp } from './utils/testApp';
import { createAndLoginUser, deleteTestUser } from './utils/users/userTestUtils';
import { createTempPricingYaml, removeTempPaths } from './utils/pricingFixtures';
import { createMembership, createOrgScopedPermission } from './utils/organizations';
import testContainer from './utils/config/testContainer';
import { BASE_PATH } from './utils/config/variables';
import { randomSuffix } from './utils/helpers';
import container from '../main/config/container';
import CollectionImportMongoose from '../main/repositories/mongoose/models/CollectionImportMongoose';
import PricingCollectionMongoose from '../main/repositories/mongoose/models/PricingCollectionMongoose';
import PricingMongoose from '../main/repositories/mongoose/models/PricingMongoose';
import NotificationMongoose from '../main/repositories/mongoose/models/NotificationMongoose';
import EntityPermissionMongoose from '../main/repositories/mongoose/models/EntityPermissionMongoose';
import { resolvePricingFile } from '../main/utils/pricing-files';
import type CollectionImportService from '../main/services/CollectionImportService';

dotenv.config();

/**
 * Collections uploaded as a ZIP whose pricings are added in the background
 * (`POST /collections/{org}/bulk` with `Prefer: respond-async`, and
 * `/collection-imports`). The pricings are really analysed (MiniZinc), in the
 * worker thread of `PricingAnalysisPool`.
 */
describe('Background collection uploads', () => {
  let app: TestApp;
  const usersToDelete: Set<string> = testContainer.resolve('usersToDelete');
  const service: CollectionImportService = container.resolve('collectionImportService');
  const tempPaths: string[] = [];
  const savedEnv = { ...process.env };

  const IMPORT_ENV = [
    'COLLECTION_IMPORT_MAX_ACTIVE_PER_USER',
    'COLLECTION_IMPORT_MAX_QUEUED',
    'COLLECTION_IMPORT_MAX_FILES',
    'COLLECTION_IMPORT_MAX_EXTRACTED_MB',
    'COLLECTION_IMPORT_MAX_ATTEMPTS',
    'COLLECTION_IMPORT_RETRY_SECONDS',
  ];

  /** Uploads wait in the queue (nothing processes them) until `resume()`. */
  const holdQueue = () => service.pause();
  /** As the API does when it starts: interrupted uploads go back to the queue, which runs. */
  const resume = async () => {
    service.resume();
    await service.recover();
    await service.idle();
  };

  /** A ZIP with `valid` pricings (each its own SaaS) and, optionally, files it cannot add. */
  const makeZip = async (options: { valid?: number; broken?: boolean; duplicate?: boolean } = {}) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'collection-import-'));
    tempPaths.push(root);
    const names: string[] = [];
    for (let index = 0; index < (options.valid ?? 1); index++) {
      const pricing = await createTempPricingYaml(`Import${index}`);
      tempPaths.push(pricing.filePath);
      await fs.mkdir(path.join(root, `saas${index}`), { recursive: true });
      await fs.copyFile(pricing.filePath, path.join(root, `saas${index}`, '1.yml'));
      if (options.duplicate && index === 0) {
        await fs.mkdir(path.join(root, 'copy'), { recursive: true });
        await fs.copyFile(pricing.filePath, path.join(root, 'copy', 'same.yml'));
      }
      names.push(pricing.saasName);
    }
    if (options.broken) {
      await fs.mkdir(path.join(root, 'broken'), { recursive: true });
      await fs.writeFile(path.join(root, 'broken', 'broken.yml'), 'invalid: [', 'utf8');
    }
    const zipPath = path.join(os.tmpdir(), `collection-import-${randomSuffix()}.zip`);
    tempPaths.push(zipPath);
    await new Promise<void>((resolve, reject) => {
      const output = createWriteStream(zipPath);
      const archive = archiver('zip', { zlib: { level: 9 } });
      output.on('close', () => resolve());
      output.on('error', reject);
      archive.on('error', reject);
      archive.pipe(output);
      archive.directory(root, false);
      archive.finalize();
    });
    return { zipPath, names };
  };

  const upload = (token: string, organizationId: string, zipPath: string, options: { async?: boolean; name?: string } = {}) => {
    let call = request(app)
      .post(`${BASE_PATH}/collections/${organizationId}/bulk`)
      .set('Authorization', `Bearer ${token}`);
    if (options.async !== false) call = call.set('Prefer', 'respond-async');
    return call
      .field('name', options.name ?? `Uploaded ${randomSuffix()}`)
      .field('description', 'Uploaded in the background')
      .field('private', 'false')
      .attach('zip', zipPath);
  };

  const getImport = (token: string, importId: string) =>
    request(app).get(`${BASE_PATH}/collection-imports/${importId}`).set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    app = testContainer.resolve('app');
    // The harness drops the database once the app started, which can take the
    // indexes mongoose had just built: a repeated name and version needs the unique one.
    await Promise.all([PricingMongoose.createIndexes(), PricingCollectionMongoose.createIndexes()]);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const key of IMPORT_ENV) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
    await resume();
    for (const username of usersToDelete) await deleteTestUser(username);
    usersToDelete.clear();
    await removeTempPaths(tempPaths.splice(0));
  });

  afterAll(async () => {
    await service.close();
    await shutdownApp();
  });

  describe('POST /collections/{organizationId}/bulk with Prefer: respond-async', () => {
    it('answers 202 at once with the upload, then adds the pricings and reports the files it could not add', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');
      const { zipPath } = await makeZip({ valid: 2, broken: true });

      const response = await upload(user.token, organizationId, zipPath);

      expect(response.status).toBe(202);
      expect(response.headers['preference-applied']).toBe('respond-async');
      const job = response.body.import;
      expect(response.headers.location).toBe(`${BASE_PATH}/collection-imports/${job.id}`);
      expect(job).toMatchObject({ status: 'pending', total: 3, processed: 0, added: 0, organizationId, error: null });
      expect(job.collection).toMatchObject({ id: response.body.collection.id, slug: response.body.collection.slug });
      expect(response.body.collection.importing).toEqual({ importId: job.id, processed: 0, total: 3 });

      const finished = await service.waitFor(job.id);
      expect(finished).toMatchObject({ status: 'done', total: 3, processed: 3, added: 2, error: null });
      expect(finished.pricingsWithErrors).toHaveLength(1);
      expect(finished.pricingsWithErrors[0].name).toBe('broken/broken.yml');
      expect(finished.pricingsWithErrors[0].error.length).toBeGreaterThan(0);

      const pricings = await PricingMongoose.find({ _collectionId: response.body.collection.id }).lean();
      expect(pricings).toHaveLength(2);
      // Stored like any other upload: compressed, under the path in `yaml`.
      for (const pricing of pricings) {
        expect(resolvePricingFile(pricing.yaml)).toBeTruthy();
        await expect(fs.stat(`${resolvePricingFile(pricing.yaml)}.gz`)).resolves.toBeTruthy();
      }

      const collection = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}/${response.body.collection.slug}`)
        .set('Authorization', `Bearer ${user.token}`);
      expect(collection.status).toBe(200);
      expect(collection.body.importing).toBeUndefined();

      const read = await getImport(user.token, job.id);
      expect(read.status).toBe(200);
      expect(read.headers['cache-control']).toBe('no-store');
      expect(read.body).toMatchObject({ id: job.id, status: 'done', added: 2, processed: 3 });
      expect(read.body.finishedAt).toBeTruthy();
    });

    it('tells the uploader when it ends, with how many pricings were added', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');
      const { zipPath } = await makeZip({ valid: 1, broken: true });

      const response = await upload(user.token, organizationId, zipPath);
      expect(response.status).toBe(202);
      await service.waitFor(response.body.import.id);

      const notification = await NotificationMongoose.findOne({ _userId: user.id, kind: 'CollectionImport' }).lean();
      expect(notification).toBeTruthy();
      expect(notification!.title).toBe('Collection uploaded with errors');
      expect(notification!.message).toContain('1 of 2 pricings were added');
      expect(notification!.message).toContain('1 file could not be added');
      expect(notification!.data).toMatchObject({
        importId: response.body.import.id,
        organizationId,
        collectionId: response.body.collection.id,
        collectionSlug: response.body.collection.slug,
        status: 'done',
      });
    });

    it('fails only the file that repeats the name and version of another one', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');
      const { zipPath } = await makeZip({ valid: 2, duplicate: true });

      const response = await upload(user.token, organizationId, zipPath);
      const finished = await service.waitFor(response.body.import.id);

      expect(finished.status).toBe('done');
      expect(finished.added).toBe(2);
      expect(finished.pricingsWithErrors).toHaveLength(1);
      expect(finished.pricingsWithErrors[0].error).toMatch(/Another pricing of this collection is already called .+ with version/);
      expect(await PricingMongoose.countDocuments({ _collectionId: response.body.collection.id })).toBe(2);
    });

    it('shows the progress in the collection while its pricings are waiting', async () => {
      holdQueue();
      const { user, organizationId } = await createAndLoginUser('USER');
      const { zipPath } = await makeZip({ valid: 2 });

      const response = await upload(user.token, organizationId, zipPath);
      expect(response.status).toBe(202);
      const { slug, id } = response.body.collection;

      const shown = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}/${slug}`)
        .set('Authorization', `Bearer ${user.token}`);
      expect(shown.body.importing).toEqual({ importId: response.body.import.id, processed: 0, total: 2 });

      const listed = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}`)
        .set('Authorization', `Bearer ${user.token}`);
      expect(listed.status).toBe(200);
      const entry = (listed.body.collections ?? listed.body).find((item: any) => item.id === id || item.slug === slug);
      expect(entry?.importing).toMatchObject({ processed: 0, total: 2 });

      const active = await request(app)
        .get(`${BASE_PATH}/collection-imports?active=true`)
        .set('Authorization', `Bearer ${user.token}`);
      expect(active.status).toBe(200);
      expect(active.body.imports.map((item: any) => item.id)).toEqual([response.body.import.id]);

      await resume();
      const done = await getImport(user.token, response.body.import.id);
      expect(done.body.status).toBe('done');
      const after = await request(app)
        .get(`${BASE_PATH}/collection-imports?active=true`)
        .set('Authorization', `Bearer ${user.token}`);
      expect(after.body.imports).toEqual([]);
      const all = await request(app)
        .get(`${BASE_PATH}/collection-imports?collectionId=${id}`)
        .set('Authorization', `Bearer ${user.token}`);
      expect(all.body.imports.map((item: any) => item.id)).toEqual([response.body.import.id]);
    });

    it('keeps answering other requests while it analyses the pricings', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');
      const { zipPath } = await makeZip({ valid: 4 });

      const response = await upload(user.token, organizationId, zipPath);
      expect(response.status).toBe(202);
      const importId = response.body.import.id;

      const timings: number[] = [];
      for (let index = 0; index < 5; index++) {
        const started = Date.now();
        const health = await request(app).get(`${BASE_PATH}/healthcheck`);
        timings.push(Date.now() - started);
        expect(health.status).toBe(200);
      }
      const meanwhile = await CollectionImportMongoose.findById(importId).lean();
      expect(['pending', 'processing']).toContain(meanwhile!.status);
      expect(Math.max(...timings)).toBeLessThan(1000);

      const finished = await service.waitFor(importId);
      expect(finished).toMatchObject({ status: 'done', added: 4 });
    });
  });

  describe('POST /collections/{organizationId}/bulk without Prefer', () => {
    it('still waits for the pricings and answers 201 with the files it could not add', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');
      const { zipPath } = await makeZip({ valid: 1, broken: true });

      const response = await upload(user.token, organizationId, zipPath, { async: false });

      expect(response.status).toBe(201);
      expect(response.headers['preference-applied']).toBeUndefined();
      expect(response.body.collection.importing).toBeUndefined();
      expect(response.body.pricingsWithErrors.map((item: any) => item.name)).toEqual(['broken/broken.yml']);
      expect(await PricingMongoose.countDocuments({ _collectionId: response.body.collection.id })).toBe(1);
    });
  });

  describe('Who may upload and read uploads', () => {
    it('refuses a member without CREATE on collections before extracting anything', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');
      const { zipPath } = await makeZip();

      const response = await upload(member.token, organizationId, zipPath);

      expect(response.status).toBe(403);
      expect(await CollectionImportMongoose.countDocuments({ _userId: member.id })).toBe(0);
    });

    it('refuses someone outside the organization', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { user: outsider } = await createAndLoginUser('USER');
      const { zipPath } = await makeZip();

      const response = await upload(outsider.token, organizationId, zipPath);

      expect(response.status).toBe(403);
    });

    it('lets a member with CREATE upload, granting them the new collection', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');
      await createOrgScopedPermission(member.id, organizationId, 'collection', { GET: false, PUT: false, DELETE: false, CREATE: true });
      const { zipPath } = await makeZip();

      const response = await upload(member.token, organizationId, zipPath);

      expect(response.status).toBe(202);
      const finished = await service.waitFor(response.body.import.id);
      expect(finished).toMatchObject({ status: 'done', added: 1 });
    });

    it('shows an upload only to whoever started it', async () => {
      holdQueue();
      const { user: owner, organizationId } = await createAndLoginUser('USER');
      const { user: admin } = await createAndLoginUser('USER');
      await createMembership(admin.id, organizationId, 'ADMIN');
      const { zipPath } = await makeZip();

      const response = await upload(owner.token, organizationId, zipPath);
      const importId = response.body.import.id;

      expect((await getImport(owner.token, importId)).status).toBe(200);
      const other = await getImport(admin.token, importId);
      expect(other.status).toBe(404);
      const list = await request(app).get(`${BASE_PATH}/collection-imports`).set('Authorization', `Bearer ${admin.token}`);
      expect(list.body.imports).toEqual([]);
      expect((await getImport(owner.token, '0123456789abcdef01234567')).status).toBe(404);
      expect((await getImport(owner.token, 'not-an-id')).status).toBe(404);
      expect((await request(app).get(`${BASE_PATH}/collection-imports/${importId}`)).status).toBe(401);
      expect((await request(app).get(`${BASE_PATH}/collection-imports`)).status).toBe(401);
    });

    it('stops when the uploader can no longer edit the collection', async () => {
      holdQueue();
      const { organizationId } = await createAndLoginUser('USER');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');
      await createOrgScopedPermission(member.id, organizationId, 'collection', { GET: false, PUT: false, DELETE: false, CREATE: true });
      const { zipPath } = await makeZip({ valid: 2 });

      const response = await upload(member.token, organizationId, zipPath);
      expect(response.status).toBe(202);
      await EntityPermissionMongoose.deleteMany({ _userId: member.id, entityType: 'collection', entitySlug: response.body.collection.slug });

      await resume();

      const finished = (await getImport(member.token, response.body.import.id)).body;
      expect(finished.status).toBe('failed');
      expect(finished.error).toMatch(/can no longer edit this collection/);
      expect(finished.added).toBe(0);
      expect(finished.pricingsWithErrors).toHaveLength(2);
      expect(finished.pricingsWithErrors[0].error).toMatch(/stopped before this file/);
      expect(await PricingMongoose.countDocuments({ _collectionId: response.body.collection.id })).toBe(0);
      const notification = await NotificationMongoose.findOne({ _userId: member.id, kind: 'CollectionImport' }).lean();
      expect(notification?.title).toBe('Collection upload stopped');
    });

    it('stops, leaving no pricings behind, when the collection is deleted before its pricings are added', async () => {
      holdQueue();
      const { user, organizationId } = await createAndLoginUser('USER');
      const { zipPath } = await makeZip({ valid: 2 });

      const response = await upload(user.token, organizationId, zipPath);
      const deleted = await request(app)
        .delete(`${BASE_PATH}/collections/${organizationId}/${response.body.collection.slug}`)
        .set('Authorization', `Bearer ${user.token}`);
      expect(deleted.status).toBe(200);

      await resume();

      const finished = (await getImport(user.token, response.body.import.id)).body;
      expect(finished.status).toBe('failed');
      expect(finished.collection).toBeNull();
      expect(finished.error).toMatch(/collection was deleted/);
      expect(await PricingMongoose.countDocuments({ _collectionId: response.body.collection.id })).toBe(0);
    });
  });

  describe('Limits', () => {
    it('refuses a user who already has too many uploads in progress', async () => {
      holdQueue();
      process.env.COLLECTION_IMPORT_MAX_ACTIVE_PER_USER = '1';
      const { user, organizationId } = await createAndLoginUser('USER');
      const { zipPath } = await makeZip();

      expect((await upload(user.token, organizationId, zipPath)).status).toBe(202);
      const second = await upload(user.token, organizationId, zipPath);

      expect(second.status).toBe(429);
      expect(second.body.error).toMatch(/collection uploads in progress/);
      expect(await PricingCollectionMongoose.countDocuments({ _organizationId: organizationId })).toBe(1);
    });

    it('refuses new uploads when the server has too many waiting', async () => {
      holdQueue();
      process.env.COLLECTION_IMPORT_MAX_QUEUED = '1';
      const { user, organizationId } = await createAndLoginUser('USER');
      const { user: other, organizationId: otherOrganization } = await createAndLoginUser('USER');
      const { zipPath } = await makeZip();

      expect((await upload(user.token, organizationId, zipPath)).status).toBe(202);
      const second = await upload(other.token, otherOrganization, zipPath);

      expect(second.status).toBe(429);
      expect(second.body.error).toMatch(/many collection uploads/);
    });

    it('refuses a ZIP with more pricing files than allowed, creating nothing', async () => {
      process.env.COLLECTION_IMPORT_MAX_FILES = '2';
      const { user, organizationId } = await createAndLoginUser('USER');
      const { zipPath } = await makeZip({ valid: 3 });

      const response = await upload(user.token, organizationId, zipPath);

      expect(response.status).toBe(422);
      expect(response.body.error).toMatch(/more than 2 pricing files/);
      expect(await PricingCollectionMongoose.countDocuments({ _organizationId: organizationId })).toBe(0);
      expect(await CollectionImportMongoose.countDocuments({ _userId: user.id })).toBe(0);
    });

    it('answers 409 for a name the organization already uses, before queueing anything', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');
      const { zipPath } = await makeZip();
      const name = `Twice ${randomSuffix()}`;

      const first = await upload(user.token, organizationId, zipPath, { name });
      expect(first.status).toBe(202);
      await service.waitFor(first.body.import.id);
      const second = await upload(user.token, organizationId, zipPath, { name });

      expect(second.status).toBe(409);
      expect(await CollectionImportMongoose.countDocuments({ _userId: user.id })).toBe(1);
    });
  });

  describe('Errors while adding the pricings', () => {
    /** What the driver throws when the connection to MongoDB drops for a moment. */
    const connectionDropped = () => Object.assign(new Error('read ECONNRESET'), { name: 'MongoNetworkError' });

    it('goes on from where it stopped when the database connection drops for a moment, keeping the file it was storing', async () => {
      process.env.COLLECTION_IMPORT_RETRY_SECONDS = '1';
      const pricingRepository = container.resolve('pricingRepository');
      const create = vi.spyOn(pricingRepository, 'create').mockRejectedValueOnce(connectionDropped());
      const { user, organizationId } = await createAndLoginUser('USER');
      const { zipPath } = await makeZip({ valid: 3 });

      const response = await upload(user.token, organizationId, zipPath);
      const importId = response.body.import.id;
      await service.waitFor(importId);

      const finished = (await getImport(user.token, importId)).body;
      expect(finished).toMatchObject({ status: 'done', processed: 3, added: 3, pricingsWithErrors: [] });
      expect(create).toHaveBeenCalledTimes(4);
      expect((await CollectionImportMongoose.findById(importId).lean())?.attempts).toBe(2);
      expect(await PricingMongoose.countDocuments({ _collectionId: response.body.collection.id })).toBe(3);
    });

    it('fails once the error keeps coming back, discarding the files it never added', async () => {
      process.env.COLLECTION_IMPORT_RETRY_SECONDS = '1';
      process.env.COLLECTION_IMPORT_MAX_ATTEMPTS = '2';
      const pricingRepository = container.resolve('pricingRepository');
      vi.spyOn(pricingRepository, 'create').mockRejectedValue(connectionDropped());
      const { user, organizationId } = await createAndLoginUser('USER');
      const { zipPath } = await makeZip({ valid: 2 });

      const response = await upload(user.token, organizationId, zipPath);
      const importId = response.body.import.id;
      await service.waitFor(importId);

      const finished = (await getImport(user.token, importId)).body;
      expect(finished).toMatchObject({ status: 'failed', added: 0 });
      expect(finished.error).toMatch(/interrupted too many times/);
      expect(finished.pricingsWithErrors).toHaveLength(2);
      const stored = await CollectionImportMongoose.findById(importId).lean();
      for (const file of stored?.files ?? []) {
        await expect(fs.access(resolvePricingFile(file.yaml)!)).rejects.toThrow();
      }
      expect(await PricingMongoose.countDocuments({ _collectionId: response.body.collection.id })).toBe(0);
    });
  });

  describe('Restarts', () => {
    it('goes on with the files an interrupted upload had not handled, without adding any twice', async () => {
      holdQueue();
      const { user, organizationId } = await createAndLoginUser('USER');
      const { zipPath } = await makeZip({ valid: 3 });
      const response = await upload(user.token, organizationId, zipPath);
      const importId = response.body.import.id;

      // As a restart leaves it: claimed once, the first file already recorded.
      await CollectionImportMongoose.updateOne(
        { _id: importId },
        { $set: { status: 'processing', attempts: 1, 'files.0.status': 'failed', 'files.0.error': 'Recorded before the restart.' }, $inc: { processed: 1 } }
      );

      await resume();

      const finished = (await getImport(user.token, importId)).body;
      expect(finished).toMatchObject({ status: 'done', processed: 3, added: 2 });
      expect(finished.pricingsWithErrors).toEqual([{ name: expect.any(String), error: 'Recorded before the restart.' }]);
      expect(await PricingMongoose.countDocuments({ _collectionId: response.body.collection.id })).toBe(2);
    });

    it('keeps a pricing added just before a restart that had not recorded it yet', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');
      const { zipPath } = await makeZip({ valid: 2 });
      const response = await upload(user.token, organizationId, zipPath);
      const importId = response.body.import.id;
      await service.waitFor(importId);

      // The restart came after the second pricing was stored, before its file was marked.
      await CollectionImportMongoose.updateOne(
        { _id: importId },
        { $set: { status: 'processing', attempts: 1, 'files.1.status': 'pending' }, $inc: { processed: -1 }, $unset: { finishedAt: 1 } }
      );

      await resume();

      const finished = (await getImport(user.token, importId)).body;
      expect(finished).toMatchObject({ status: 'done', processed: 2, added: 2, pricingsWithErrors: [] });
      expect(await PricingMongoose.countDocuments({ _collectionId: response.body.collection.id })).toBe(2);
    });

    it('fails an upload that was interrupted too many times', async () => {
      holdQueue();
      const { user, organizationId } = await createAndLoginUser('USER');
      const { zipPath } = await makeZip();
      const response = await upload(user.token, organizationId, zipPath);
      const importId = response.body.import.id;
      await CollectionImportMongoose.updateOne({ _id: importId }, { $set: { status: 'processing', attempts: 3 } });

      await resume();

      const finished = (await getImport(user.token, importId)).body;
      expect(finished.status).toBe('failed');
      expect(finished.error).toMatch(/interrupted too many times/);
      const collection = await request(app)
        .get(`${BASE_PATH}/collections/${organizationId}/${response.body.collection.slug}`)
        .set('Authorization', `Bearer ${user.token}`);
      expect(collection.body.importing).toBeUndefined();
    });
  });
});
