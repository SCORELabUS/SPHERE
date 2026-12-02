import dotenv from 'dotenv';
import os from 'os';
import path from 'path';
import { promises as fs } from 'fs';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { shutdownApp, TestApp } from './utils/testApp';
import { createAndLoginUser, deleteTestUser } from './utils/users/userTestUtils';
import { BASE_PATH } from './utils/config/variables';
import testContainer from './utils/config/testContainer';
import { createMembership } from './utils/organizations';
import { createPricingForOrganization } from './utils/pricings/pricingTestUtils';
import { grantPricingPermission } from './utils/permissions/permissionTestUtils';
import { randomSuffix } from './utils/helpers';
import PricingMongoose from '../main/repositories/mongoose/models/PricingMongoose';
import OrganizationMembershipMongoose from '../main/repositories/mongoose/models/OrganizationMembershipMongoose';
import EntityPermissionMongoose from '../main/repositories/mongoose/models/EntityPermissionMongoose';
import MarkdownDocumentMongoose from '../main/repositories/mongoose/models/MarkdownDocumentMongoose';
import { MARKDOWN_LIMITS } from '../main/utils/markdown-document';
import { customOf } from '../main/utils/pricing-custom';
import { resolvePricingFile } from '../main/utils/pricing-files';

dotenv.config();

const DATASHEET = '# Capacity\n\n| Users | p95 latency |\n| --- | --- |\n| 100 | 120 ms |\n';

describe('Pricing datasheet (beta) API integration', () => {
  let app: TestApp;
  const usersToDelete: Set<string> = testContainer.resolve('usersToDelete');
  const pricingsToDelete: Set<string> = testContainer.resolve('pricingsToDelete');
  const generatedFilesToDelete: Set<string> = testContainer.resolve('generatedFilesToDelete');
  const membershipsToDelete: Set<string> = testContainer.resolve('membershipsToDelete');
  const organizations = new Set<string>();

  beforeAll(async () => {
    app = testContainer.resolve('app');
  });

  afterEach(async () => {
    for (const username of usersToDelete) await deleteTestUser(username);
    usersToDelete.clear();
    for (const pricingId of pricingsToDelete) await PricingMongoose.deleteOne({ _id: pricingId });
    pricingsToDelete.clear();
    for (const filePath of generatedFilesToDelete) await fs.rm(filePath, { force: true });
    generatedFilesToDelete.clear();
    for (const membershipId of membershipsToDelete) await OrganizationMembershipMongoose.deleteOne({ _id: membershipId });
    membershipsToDelete.clear();
    for (const organizationId of organizations) {
      await MarkdownDocumentMongoose.deleteMany({ _organizationId: organizationId });
      await EntityPermissionMongoose.deleteMany({ _organizationId: organizationId });
    }
    organizations.clear();
  });

  afterAll(async () => {
    await shutdownApp();
  });

  const datasheetPath = (organizationId: string, slug: string) => `${BASE_PATH}/pricing-datasheets/${organizationId}/${slug}`;

  const enableBeta = (token: string) =>
    request(app).put(`${BASE_PATH}/users/me/settings/beta-features`).set('Authorization', `Bearer ${token}`).send({ enabled: true });

  async function betaOwner() {
    const { user, organizationId } = await createAndLoginUser('USER');
    await enableBeta(user.token);
    organizations.add(organizationId);
    return { token: user.token, id: user.id, organizationId };
  }

  async function betaMember(organizationId: string) {
    const { user } = await createAndLoginUser('USER');
    await createMembership(user.id, organizationId, 'MEMBER');
    await enableBeta(user.token);
    return { token: user.token, id: user.id };
  }

  /**
   * A pricing of the organization from the PetClinic template; with `apiProduct`,
   * its YAML declares `custom.type: api-product`.
   */
  async function pricingOf(organizationId: string, options: { apiProduct?: boolean; isPrivate?: boolean } = {}) {
    const template = await fs.readFile(path.resolve(process.cwd(), 'public', 'static', 'pricings', 'templates', 'petclinic.yml'), 'utf8');
    const saasName = `Datasheet_${randomSuffix()}`;
    const version = `${Date.now()}.0.0`;
    const content = template
      .replace(/^saasName:\s*.*$/m, `saasName: ${saasName}`)
      .replace(/^version:\s*.*$/m, `version: "${version}"`)
      .replace(/^createdAt:\s*.*$/m, `createdAt: "${new Date().toISOString().slice(0, 10)}"`) +
      (options.apiProduct ? '\ncustom:\n  type: api-product\n  course: FIS\n' : '');
    const filePath = path.join(os.tmpdir(), `datasheet_${randomSuffix()}.yml`);
    await fs.writeFile(filePath, content, 'utf8');
    generatedFilesToDelete.add(filePath);

    const response = await request(app)
      .post(`${BASE_PATH}/pricings/${organizationId}`)
      .set('Authorization', `Bearer ${testContainer.resolve('adminUser').token}`)
      .field('private', String(options.isPrivate ?? false))
      .field('saasName', saasName)
      .field('version', version)
      .attach('yaml', filePath);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    pricingsToDelete.add(response.body.id);
    const stored: any = await PricingMongoose.findById(response.body.id).lean();
    return { slug: stored.slug as string, pricingId: String(stored.pricingId), yaml: stored.yaml as string };
  }

  const upload = (token: string, organizationId: string, slug: string, body: object) =>
    request(app).put(datasheetPath(organizationId, slug)).set('Authorization', `Bearer ${token}`).send(body);

  it('Answers 403 to a user who has not turned beta features on.', async () => {
    const { user, organizationId } = await createAndLoginUser('USER');
    organizations.add(organizationId);
    const pricing = await pricingOf(organizationId, { apiProduct: true });

    const response = await request(app).get(datasheetPath(organizationId, pricing.slug)).set('Authorization', `Bearer ${user.token}`);

    expect(response.status).toBe(403);
  });

  it('Lets the owner upload a datasheet, read it back and replace it.', async () => {
    const owner = await betaOwner();
    const pricing = await pricingOf(owner.organizationId, { apiProduct: true });

    const empty = await request(app).get(datasheetPath(owner.organizationId, pricing.slug)).set('Authorization', `Bearer ${owner.token}`);
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({ pricingId: pricing.pricingId, datasheet: null, canEdit: true });

    const saved = await upload(owner.token, owner.organizationId, pricing.slug, { fileName: 'capacity.md', content: DATASHEET });
    expect(saved.status).toBe(200);
    expect(saved.body.datasheet).toMatchObject({ fileName: 'capacity.md', content: DATASHEET, size: Buffer.byteLength(DATASHEET) });

    const replaced = await upload(owner.token, owner.organizationId, pricing.slug, { fileName: 'v2.markdown', content: '# v2' });
    expect(replaced.status).toBe(200);
    const read = await request(app).get(datasheetPath(owner.organizationId, pricing.slug)).set('Authorization', `Bearer ${owner.token}`);
    expect(read.body.datasheet).toMatchObject({ fileName: 'v2.markdown', content: '# v2', size: 4 });
    expect(await MarkdownDocumentMongoose.countDocuments({ _pricingId: pricing.pricingId })).toBe(1);
  });

  it('Keeps custom in the stored file when an older syntax is brought up to date on upload.', async () => {
    const owner = await betaOwner();
    // The PetClinic template is written in syntax 3.0, which pricing4ts rewrites as the latest.
    const pricing = await pricingOf(owner.organizationId, { apiProduct: true });

    const stored = await fs.readFile(resolvePricingFile(pricing.yaml)!, 'utf8');

    expect(stored).toMatch(/^syntaxVersion: ['"]?3\.1/m);
    expect(customOf(stored)).toEqual({ type: 'api-product', course: 'FIS' });
  });

  it('Refuses a datasheet for a pricing whose YAML is not an api-product.', async () => {
    const owner = await betaOwner();
    const pricing = await pricingOf(owner.organizationId);

    const response = await upload(owner.token, owner.organizationId, pricing.slug, { fileName: 'capacity.md', content: DATASHEET });

    expect(response.status).toBe(422);
    expect(response.body.error).toContain('api-product');
  });

  it('Refuses files that are not Markdown text or are too large.', async () => {
    const owner = await betaOwner();
    const pricing = await pricingOf(owner.organizationId, { apiProduct: true });

    const invalid = [
      { fileName: 'capacity.txt', content: DATASHEET },
      { fileName: '../capacity.md', content: DATASHEET },
      { fileName: 'capacity.md', content: 42 },
      { fileName: 'capacity.md', content: '   ' },
      { fileName: 'capacity.md', content: 'binary\u0000file' },
      { fileName: 'capacity.md', content: 'x'.repeat(MARKDOWN_LIMITS.bytes + 1) },
      { content: DATASHEET },
    ];
    for (const body of invalid) {
      const response = await upload(owner.token, owner.organizationId, pricing.slug, body);
      expect(response.status, JSON.stringify(body).slice(0, 80)).toBe(422);
    }
  });

  it('Lets members read the datasheet of a public pricing, and only who may edit the pricing change it.', async () => {
    const owner = await betaOwner();
    const pricing = await pricingOf(owner.organizationId, { apiProduct: true });
    await upload(owner.token, owner.organizationId, pricing.slug, { fileName: 'capacity.md', content: DATASHEET }).expect(200);
    const member = await betaMember(owner.organizationId);
    const editor = await betaMember(owner.organizationId);
    await grantPricingPermission(editor.id, owner.organizationId, pricing.slug, { GET: true, PUT: true, DELETE: false, CREATE: false });

    const read = await request(app).get(datasheetPath(owner.organizationId, pricing.slug)).set('Authorization', `Bearer ${member.token}`);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ datasheet: { content: DATASHEET }, canEdit: false });
    expect((await upload(member.token, owner.organizationId, pricing.slug, { fileName: 'x.md', content: '# x' })).status).toBe(403);
    expect((await request(app).delete(datasheetPath(owner.organizationId, pricing.slug)).set('Authorization', `Bearer ${member.token}`)).status).toBe(403);

    const asEditor = await request(app).get(datasheetPath(owner.organizationId, pricing.slug)).set('Authorization', `Bearer ${editor.token}`);
    expect(asEditor.body.canEdit).toBe(true);
    expect((await upload(editor.token, owner.organizationId, pricing.slug, { fileName: 'by-editor.md', content: '# Editor' })).status).toBe(200);
  });

  it('Hides the datasheet of a pricing whose versions are all private from who may not read them.', async () => {
    const owner = await betaOwner();
    const pricing = await pricingOf(owner.organizationId, { apiProduct: true, isPrivate: true });
    await upload(owner.token, owner.organizationId, pricing.slug, { fileName: 'capacity.md', content: DATASHEET }).expect(200);
    const member = await betaMember(owner.organizationId);
    const reader = await betaMember(owner.organizationId);
    await grantPricingPermission(reader.id, owner.organizationId, pricing.slug, { GET: true, PUT: false, DELETE: false, CREATE: false });
    const { user: outsider } = await createAndLoginUser('USER');
    await enableBeta(outsider.token);

    const asMember = await request(app).get(datasheetPath(owner.organizationId, pricing.slug)).set('Authorization', `Bearer ${member.token}`);
    const asOutsider = await request(app).get(datasheetPath(owner.organizationId, pricing.slug)).set('Authorization', `Bearer ${outsider.token}`);
    const asReader = await request(app).get(datasheetPath(owner.organizationId, pricing.slug)).set('Authorization', `Bearer ${reader.token}`);

    expect(asMember.status).toBe(404);
    expect(JSON.stringify(asMember.body)).not.toContain('Capacity');
    expect(asOutsider.status).toBe(404);
    expect(asReader.status).toBe(200);
    expect(asReader.body).toMatchObject({ datasheet: { content: DATASHEET }, canEdit: false });
  });

  it('Removes the datasheet on DELETE, and with the pricing when its last version goes.', async () => {
    const owner = await betaOwner();
    const pricing = await pricingOf(owner.organizationId, { apiProduct: true });
    await upload(owner.token, owner.organizationId, pricing.slug, { fileName: 'capacity.md', content: DATASHEET }).expect(200);

    const removed = await request(app).delete(datasheetPath(owner.organizationId, pricing.slug)).set('Authorization', `Bearer ${owner.token}`);
    expect(removed.status).toBe(204);
    const read = await request(app).get(datasheetPath(owner.organizationId, pricing.slug)).set('Authorization', `Bearer ${owner.token}`);
    expect(read.body.datasheet).toBeNull();

    await upload(owner.token, owner.organizationId, pricing.slug, { fileName: 'capacity.md', content: DATASHEET }).expect(200);
    const deleted = await request(app).delete(`${BASE_PATH}/pricings/${owner.organizationId}/${pricing.slug}`).set('Authorization', `Bearer ${owner.token}`);
    expect(deleted.status).toBeLessThan(300);
    expect(await MarkdownDocumentMongoose.countDocuments({ _pricingId: new mongoose.Types.ObjectId(pricing.pricingId) })).toBe(0);
  });
});
