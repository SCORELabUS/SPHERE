/**
 * Pricing files stored compressed (`<file>.yml.gz`, `utils/pricing-files.ts`):
 * new versions are stored compressed under `uploaded/` and the collections
 * folder, every reader (static files, configuration space, permanent links,
 * collection ZIPs, forks, renames) gives the same text as before, files stored
 * plain keep working, and the conversion script compresses and restores them.
 *
 * Run only against the isolated scratch database (DATABASE_NAME=sphere_scratch,
 * Mongo 27018, Redis 6378): the harness drops the database it is given.
 */
import dotenv from 'dotenv';
import { createWriteStream, existsSync, promises as fs } from 'fs';
import http, { IncomingHttpHeaders, Server } from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import archiver from 'archiver';
import request from 'supertest';
import unzipper from 'unzipper';
import yaml from 'js-yaml';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { shutdownApp, TestApp } from './utils/testApp';
import testContainer from './utils/config/testContainer';
import { BASE_PATH } from './utils/config/variables';
import { createAndLoginUser, deleteTestUser } from './utils/users/userTestUtils';
import { createPricingForOrganization, createValidPricingYaml, forkPricingIntoOrganization } from './utils/pricings/pricingTestUtils';
import { createTestCollectionWithPricings } from './utils/collections/collectionTestUtils';
import { LeanUser } from '../main/types/models/User';
import PricingMongoose from '../main/repositories/mongoose/models/PricingMongoose';
import PricingCollectionMongoose from '../main/repositories/mongoose/models/PricingCollectionMongoose';
import { readPricingText, resolvePricingFile, restorePricingFile } from '../main/utils/pricing-files';
import {
  applyCompression,
  applyRestore,
  describeCompressionPlan,
  planCompression,
  planRestore,
} from '../main/utils/pricing-file-conversion';
import { randomSuffix } from './utils/helpers';

dotenv.config();

describe('Compressed pricing files', { timeout: 60000 }, () => {
  let app: TestApp;
  const adminUser: LeanUser = testContainer.resolve('adminUser');
  const usersToDelete: Set<string> = testContainer.resolve('usersToDelete');
  const pricingsToDelete: Set<string> = testContainer.resolve('pricingsToDelete');
  const generatedFilesToDelete: Set<string> = testContainer.resolve('generatedFilesToDelete');
  const collectionsToDelete = new Set<string>();
  const previousCompression = process.env.PRICING_FILE_COMPRESSION;

  beforeAll(async () => {
    app = testContainer.resolve('app');
  });

  afterEach(async () => {
    if (previousCompression === undefined) delete process.env.PRICING_FILE_COMPRESSION;
    else process.env.PRICING_FILE_COMPRESSION = previousCompression;
    for (const username of usersToDelete) await deleteTestUser(username);
    usersToDelete.clear();
    for (const pricingId of pricingsToDelete) await PricingMongoose.deleteOne({ _id: pricingId });
    pricingsToDelete.clear();
    for (const collectionId of collectionsToDelete) {
      await PricingMongoose.deleteMany({ _collectionId: collectionId });
      await PricingCollectionMongoose.deleteOne({ _id: collectionId });
    }
    collectionsToDelete.clear();
    for (const filePath of generatedFilesToDelete) await fs.rm(filePath, { force: true, recursive: true });
    generatedFilesToDelete.clear();
  });

  afterAll(async () => {
    await shutdownApp();
  });

  const docOf = async (id: string) => (await PricingMongoose.findById(id).lean())!;

  /** Which forms of a stored file are on disk, and clean both up after the test. */
  const formsOf = (stored: string) => {
    const absolute = resolvePricingFile(stored)!;
    generatedFilesToDelete.add(absolute);
    generatedFilesToDelete.add(`${absolute}.gz`);
    return { plain: existsSync(absolute), compressed: existsSync(`${absolute}.gz`) };
  };

  const urlOf = (stored: string) => '/' + stored.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');

  /** Exactly these headers, and the bytes as sent (supertest asks for gzip and decodes it). */
  const rawGet = (rawPath: string, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
      const { port } = (app as unknown as Server).address() as AddressInfo;
      const req = http.request({ host: '127.0.0.1', port, path: rawPath, method: 'GET', headers }, res => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      req.on('error', reject);
      req.end();
    });

  const binary = (req: request.Test) => req.buffer(true).parse((stream, done) => {
    const chunks: Buffer[] = [];
    stream.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    stream.on('end', () => done(null, Buffer.concat(chunks)));
  });

  const newVersion = async (organizationId: string, isPrivate = false) => {
    const created = await createPricingForOrganization({ organizationId, isPrivate });
    const doc = await docOf(created.id);
    return { ...created, doc, stored: doc.yaml as string };
  };

  describe('storing and serving', () => {
    it('stores an uploaded version compressed and serves the same text under its own path to every client', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { stored, serviceName } = await newVersion(organizationId);

      expect(formsOf(stored)).toEqual({ plain: false, compressed: true });
      const text = await readPricingText(stored);
      expect(text).toContain(`saasName: ${serviceName}`);

      const gzip = await rawGet(urlOf(stored), { 'Accept-Encoding': 'gzip, deflate' });
      expect(gzip.status).toBe(200);
      expect(gzip.headers['content-encoding']).toBe('gzip');
      expect(gzip.headers['cache-control']).toBe('private, no-store');
      expect(zlib.gunzipSync(gzip.body).toString('utf8')).toBe(text);

      const identity = await rawGet(urlOf(stored));
      expect(identity.status).toBe(200);
      expect(identity.headers['content-encoding']).toBeUndefined();
      expect(identity.body.toString('utf8')).toBe(text);

      // What a browser or supertest does: ask for gzip and read the text.
      const decoded = await request(app).get(urlOf(stored));
      expect(decoded.status).toBe(200);
      expect(decoded.text).toBe(text);

      // The compressed copy is never served by its own name.
      const missing = await rawGet('/static/pricings/uploaded/does-not-exist.yml');
      expect((await rawGet(`${urlOf(stored)}.gz`)).status).toBe(missing.status);
    });

    it('hides the compressed file of a private version, under either name, from who may not read it', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { stored } = await newVersion(organizationId, true);
      const text = await readPricingText(stored);
      const missing = await rawGet('/static/pricings/uploaded/does-not-exist.yml');

      const variants: Array<Record<string, string>> = [{}, { 'Accept-Encoding': 'gzip' }];
      for (const headers of variants) {
        const anonymous = await rawGet(urlOf(stored), headers);
        expect(anonymous.status).toBe(missing.status);
        expect(anonymous.body.toString('utf8')).not.toContain('saasName');
      }
      expect((await rawGet(`${urlOf(stored)}.gz`, { Authorization: `Bearer ${adminUser.token}` })).status).toBe(missing.status);

      const allowed = await rawGet(urlOf(stored), { Authorization: `Bearer ${adminUser.token}` });
      expect(allowed.status).toBe(200);
      expect(allowed.body.toString('utf8')).toBe(text);
    });

    it('stores new versions plain when PRICING_FILE_COMPRESSION is off', async () => {
      process.env.PRICING_FILE_COMPRESSION = 'off';
      const { organizationId } = await createAndLoginUser('USER');
      const { stored, serviceName } = await newVersion(organizationId);

      expect(formsOf(stored)).toEqual({ plain: true, compressed: false });
      const response = await rawGet(urlOf(stored), { 'Accept-Encoding': 'gzip' });
      expect(response.status).toBe(200);
      expect(response.headers['content-encoding']).toBeUndefined();
      expect(response.body.toString('utf8')).toContain(`saasName: ${serviceName}`);
    });

    it('names an upload .yml whatever its extension, so it never takes the name of a compressed copy', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');
      const fixture = await createValidPricingYaml(`ext_${randomSuffix()}`, '1.0.yml');
      const response = await request(app)
        .post(`${BASE_PATH}/pricings/${organizationId}`)
        .set('Authorization', `Bearer ${user.token}`)
        .field('private', 'false')
        .field('saasName', fixture.saasName)
        .field('version', fixture.version)
        .attach('yaml', fixture.filePath, 'pricing.gz');
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      pricingsToDelete.add(response.body.id);

      const stored = (await docOf(response.body.id)).yaml as string;
      expect(stored).toMatch(/\/1\.0\.yml\.yml$/);
      expect(formsOf(stored)).toEqual({ plain: false, compressed: true });
    });
  });

  describe('readers', () => {
    it('reads compressed files for the configuration space, permanent links and collection ZIPs', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');
      const { stored, serviceName, version, doc } = await newVersion(organizationId);
      const text = await readPricingText(stored);
      expect(formsOf(stored).compressed).toBe(true);

      const space = await request(app).get(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${version}`);
      expect(space.status).toBe(200);
      expect(space.body.configurationSpaceSize).toBeGreaterThan(0);

      const manifest = await request(app).get(`${BASE_PATH}/public/pricings/${doc.pricingId}`);
      expect(manifest.status).toBe(200);
      expect(manifest.body.versions[0].contentHash).toMatch(/^[0-9a-f]{64}$/);
      const download = await request(app).get(`${BASE_PATH}/public/pricings/${doc.pricingId}/versions/${doc._id}/yaml`);
      expect(download.status).toBe(200);
      expect(download.text).toBe(text);

      const archive = await binary(request(app).get(`${BASE_PATH}/public/pricings/${doc.pricingId}/download`));
      expect(archive.status).toBe(200);
      const versions = await unzipper.Open.buffer(archive.body as Buffer);
      expect((await versions.files[0].buffer()).toString('utf8')).toBe(text);

      const collection = await createTestCollectionWithPricings({ _organizationId: organizationId }, [serviceName]);
      collectionsToDelete.add(collection.id ?? (collection as any)._id);
      const zip = await binary(request(app)
        .get(`${BASE_PATH}/collections/${organizationId}/${encodeURIComponent(collection.slug)}/download`)
        .set('Authorization', `Bearer ${user.token}`));
      expect(zip.status).toBe(200);
      const entries = await unzipper.Open.buffer(zip.body as Buffer);
      const entry = entries.files.find(file => file.path === `${serviceName}/${version}.yml`);
      expect(entry).toBeDefined();
      expect((await entry!.buffer()).toString('utf8')).toBe(text);
    });

    it('forks a compressed version without touching its file, and stores the fork compressed', async () => {
      const { organizationId: sourceOrganizationId } = await createAndLoginUser('USER');
      const { user: forker, organizationId: targetOrganizationId } = await createAndLoginUser('USER');
      const { stored, serviceName, version } = await newVersion(sourceOrganizationId);
      const before = await fs.readFile(`${resolvePricingFile(stored)}.gz`);

      const fork = await forkPricingIntoOrganization({
        token: forker.token,
        sourceOrganizationId,
        sourceSlug: serviceName,
        sourceVersion: version,
        targetOrganizationId,
      });

      expect((await fs.readFile(`${resolvePricingFile(stored)}.gz`)).equals(before)).toBe(true);
      expect(formsOf(stored)).toEqual({ plain: false, compressed: true });
      const forked = (await docOf(fork.id)).yaml as string;
      expect(formsOf(forked)).toEqual({ plain: false, compressed: true });
      const forkedText = await readPricingText(forked);
      expect((yaml.load(forkedText) as any).saasName).toBe(serviceName);
    });

    it('renames a pricing in its compressed files, which stay compressed', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');
      const { stored, serviceName } = await newVersion(organizationId);
      const newName = `Renamed_${randomSuffix()}`;

      const response = await request(app)
        .put(`${BASE_PATH}/pricings/${organizationId}/${serviceName}`)
        .set('Authorization', `Bearer ${user.token}`)
        .send({ name: newName });

      expect(response.status).toBe(200);
      expect(formsOf(stored)).toEqual({ plain: false, compressed: true });
      expect((yaml.load(await readPricingText(stored)) as any).saasName).toBe(newName);
    });

    it('keeps reading files stored plain, before compression, everywhere', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { stored, serviceName, version, doc } = await newVersion(organizationId);
      const text = await readPricingText(stored);
      expect(await restorePricingFile(resolvePricingFile(stored)!)).toMatchObject({ status: 'restored' });
      expect(formsOf(stored)).toEqual({ plain: true, compressed: false });

      const served = await rawGet(urlOf(stored), { 'Accept-Encoding': 'gzip' });
      expect(served.status).toBe(200);
      expect(served.headers['content-encoding']).toBeUndefined();
      expect(served.body.toString('utf8')).toBe(text);
      expect((await request(app).get(`${BASE_PATH}/pricings/${organizationId}/${serviceName}/${version}`)).status).toBe(200);
      expect((await request(app).get(`${BASE_PATH}/public/pricings/${doc.pricingId}/versions/${doc._id}/yaml`)).text).toBe(text);
    });
  });

  describe('collection ZIP uploads', () => {
    it('stores the pricings of a ZIP compressed and drops compressed copies smuggled in it', async () => {
      const { user, organizationId } = await createAndLoginUser('USER');
      const fixture = await createValidPricingYaml(`Bulk${randomSuffix()}`, '2024');
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bulk-gz-'));
      generatedFilesToDelete.add(root);
      await fs.mkdir(path.join(root, 'valid'));
      await fs.copyFile(fixture.filePath, path.join(root, 'valid', 'valid.yml'));
      // Would be read in place of valid.yml if it were kept.
      await fs.writeFile(path.join(root, 'valid', 'valid.yml.gz'), zlib.gzipSync('saasName: smuggled\n'));
      const zipPath = path.join(os.tmpdir(), `bulk-${randomSuffix()}.zip`);
      generatedFilesToDelete.add(zipPath);
      await new Promise<void>((resolve, reject) => {
        const output = createWriteStream(zipPath);
        const zip = archiver('zip');
        output.on('close', () => resolve());
        zip.on('error', reject);
        zip.pipe(output);
        zip.directory(root, false);
        zip.finalize();
      });

      const name = `BulkGz_${randomSuffix()}`;
      const upload = () => request(app)
        .post(`${BASE_PATH}/collections/${organizationId}/bulk`)
        .set('Authorization', `Bearer ${user.token}`)
        .field('name', name)
        .field('description', 'Compressed bulk upload')
        .field('private', 'false')
        .attach('zip', zipPath);
      const response = await upload();
      expect(response.status).toBe(201);
      const collection = await PricingCollectionMongoose.findOne({ _organizationId: organizationId }).sort({ _id: -1 }).lean();
      collectionsToDelete.add(String(collection!._id));

      const versions = await PricingMongoose.find({ _collectionId: collection!._id }).lean();
      expect(versions, JSON.stringify(response.body)).toHaveLength(1);
      const stored = versions[0].yaml as string;
      generatedFilesToDelete.add(path.dirname(resolvePricingFile(stored)!));
      expect(formsOf(stored)).toEqual({ plain: false, compressed: true });
      const text = await readPricingText(stored);
      expect(text).not.toContain('smuggled');
      expect((yaml.load(text) as any).saasName).toBe(fixture.saasName);
      const packed = await fs.readFile(`${resolvePricingFile(stored)}.gz`);

      // Some integration runs reach this route while Mongo is rebuilding indexes.
      await PricingCollectionMongoose.collection.dropIndexes();
      try {
        const duplicate = await upload();
        expect(duplicate.status, JSON.stringify(duplicate.body)).toBe(409);
        expect(duplicate.body.error).toMatch(/already exists/i);
        expect(await fs.readFile(`${resolvePricingFile(stored)}.gz`)).toEqual(packed);
        expect(await PricingCollectionMongoose.countDocuments({ _organizationId: organizationId })).toBe(1);
      } finally {
        await PricingCollectionMongoose.createIndexes();
      }
    });
  });

  describe('scripts/compress-pricing-files.ts', () => {
    it('compresses stored plain files, checking each one, runs again safely and restores them', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const first = await newVersion(organizationId);
      const second = await newVersion(organizationId);
      const mine = [first.stored, second.stored];
      const texts = await Promise.all(mine.map(stored => readPricingText(stored)));
      // As stored before SPHERE compressed: plain, and changed long ago.
      for (const stored of mine) {
        await restorePricingFile(resolvePricingFile(stored)!);
        const old = new Date(Date.now() - 60 * 60 * 1000);
        await fs.utimes(resolvePricingFile(stored)!, old, old);
      }

      const plan = await planCompression();
      const planned = plan.files.filter(file => mine.includes(file.stored));
      expect(planned.map(file => file.state)).toEqual(['plain', 'plain']);
      expect(planned.every(file => file.compressedBytes! < file.plainBytes!)).toBe(true);
      expect(describeCompressionPlan(plan)).toContain('To compress:');
      // The dry run changes nothing.
      for (const stored of mine) expect(formsOf(stored)).toEqual({ plain: true, compressed: false });

      const outcome = await applyCompression({ ...plan, files: planned, leftovers: [] }, { minAgeMs: 10 * 60 * 1000 });
      expect(outcome).toMatchObject({ compressed: 2, failed: [], skipped: [] });
      for (const [index, stored] of mine.entries()) {
        expect(formsOf(stored)).toEqual({ plain: false, compressed: true });
        expect(await readPricingText(stored)).toBe(texts[index]);
      }

      const again = (await planCompression()).files.filter(file => mine.includes(file.stored));
      expect(again.map(file => file.state)).toEqual(['compressed', 'compressed']);
      expect((await applyCompression({ versions: 0, files: again, leftovers: [] })).compressed).toBe(0);

      const restore = planRestore();
      const gzFiles = mine.map(stored => `${resolvePricingFile(stored)}.gz`);
      expect(restore.files).toEqual(expect.arrayContaining(gzFiles));
      const restored = await applyRestore({ files: gzFiles, compressedBytes: 0, leftovers: [] });
      expect(restored).toMatchObject({ restored: 2, failed: [] });
      for (const [index, stored] of mine.entries()) {
        expect(formsOf(stored)).toEqual({ plain: true, compressed: false });
        expect(await fs.readFile(resolvePricingFile(stored)!, 'utf8')).toBe(texts[index]);
      }
    });

    it('leaves a recently changed plain file for a later run', async () => {
      const { organizationId } = await createAndLoginUser('USER');
      const { stored } = await newVersion(organizationId);
      await restorePricingFile(resolvePricingFile(stored)!);

      const planned = (await planCompression()).files.filter(file => file.stored === stored);
      const outcome = await applyCompression({ versions: 1, files: planned, leftovers: [] });
      expect(outcome.skipped).toEqual([{ stored, reason: 'changed recently' }]);
      expect(formsOf(stored)).toEqual({ plain: true, compressed: false });
    });
  });
});
