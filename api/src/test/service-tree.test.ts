import dotenv from 'dotenv';
import { promises as fs } from 'fs';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { shutdownApp, TestApp } from './utils/testApp';
import { createAndLoginUser, deleteTestUser } from './utils/users/userTestUtils';
import { BASE_PATH } from './utils/config/variables';
import testContainer from './utils/config/testContainer';
import { createPricingForOrganization } from './utils/pricings/pricingTestUtils';
import { createMembership } from './utils/organizations';
import PricingMongoose from '../main/repositories/mongoose/models/PricingMongoose';
import OrganizationMembershipMongoose from '../main/repositories/mongoose/models/OrganizationMembershipMongoose';
import ServiceTreeMongoose from '../main/repositories/mongoose/models/ServiceTreeMongoose';
import MarkdownDocumentMongoose from '../main/repositories/mongoose/models/MarkdownDocumentMongoose';
import { SERVICE_TREE_LIMITS } from '../main/services/ServiceTreeService';
import ServiceTreeRepository from '../main/repositories/mongoose/ServiceTreeRepository';

dotenv.config();

describe('Service tree (beta) API integration', () => {
  let app: TestApp;
  const usersToDelete: Set<string> = testContainer.resolve('usersToDelete');
  const pricingsToDelete: Set<string> = testContainer.resolve('pricingsToDelete');
  const generatedFilesToDelete: Set<string> = testContainer.resolve('generatedFilesToDelete');
  const membershipsToDelete: Set<string> = testContainer.resolve('membershipsToDelete');
  const treesToDelete = new Set<string>();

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
    for (const organizationId of treesToDelete) await ServiceTreeMongoose.deleteOne({ _organizationId: organizationId });
    treesToDelete.clear();
  });

  afterAll(async () => {
    await shutdownApp();
  });

  const servicesPath = (organizationId: string) => `${BASE_PATH}/orgs/${organizationId}/services`;

  const enableBeta = (token: string) =>
    request(app).put(`${BASE_PATH}/users/me/settings/beta-features`).set('Authorization', `Bearer ${token}`).send({ enabled: true });

  /** An organization whose owner turned beta features on. */
  async function betaOwner() {
    const { user, organizationId } = await createAndLoginUser('USER');
    await enableBeta(user.token);
    treesToDelete.add(organizationId);
    return { token: user.token, organizationId };
  }

  /** The pricing identity (pricingId) of a new pricing of the organization. */
  async function pricingOf(organizationId: string, isPrivate = false) {
    const created = await createPricingForOrganization({ organizationId, isPrivate });
    const version: any = await PricingMongoose.findById(created.id).lean();
    return { pricingId: String(version.pricingId), name: created.serviceName };
  }

  const save = (token: string, organizationId: string, body: object) =>
    request(app).put(servicesPath(organizationId)).set('Authorization', `Bearer ${token}`).send(body);

  const node = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    parentId: null,
    name: `Service ${id}`,
    kind: 'AUTONOMOUS',
    pricingIds: [],
    ...overrides,
  });

  it('Answers 403 to a member who has not turned beta features on.', async () => {
    const { user, organizationId } = await createAndLoginUser('USER');

    const response = await request(app).get(servicesPath(organizationId)).set('Authorization', `Bearer ${user.token}`);

    expect(response.status).toBe(403);
  });

  it('Returns an empty tree that the owner can edit before anything was saved.', async () => {
    const { token, organizationId } = await betaOwner();

    const response = await request(app).get(servicesPath(organizationId)).set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ nodes: [], revision: 0, pricings: {}, canEdit: true });
  });

  it('Saves a tree with linked pricings and returns them with their names.', async () => {
    const { token, organizationId } = await betaOwner();
    const pricing = await pricingOf(organizationId);

    const saved = await save(token, organizationId, {
      revision: 0,
      nodes: [
        node('github', { pricingIds: [pricing.pricingId], description: 'Code hosting' }),
        node('actions', { parentId: 'github', kind: 'DEPENDENT', dependency: 'FUNCTIONAL' }),
      ],
    });

    expect(saved.status).toBe(200);
    expect(saved.body.revision).toBe(1);
    expect(saved.body.nodes).toHaveLength(2);
    expect(saved.body.nodes[1]).toMatchObject({ id: 'actions', parentId: 'github', kind: 'DEPENDENT', dependency: 'FUNCTIONAL' });
    expect(saved.body.pricings[pricing.pricingId]).toMatchObject({ pricingId: pricing.pricingId, name: pricing.name });

    const read = await request(app).get(servicesPath(organizationId)).set('Authorization', `Bearer ${token}`);
    expect(read.body.nodes.map((n: any) => n.id)).toEqual(['github', 'actions']);
    expect(read.body.nodes[0].description).toBe('Code hosting');
  });

  it('Refuses with 409 a save based on an old revision.', async () => {
    const { token, organizationId } = await betaOwner();
    await save(token, organizationId, { revision: 0, nodes: [node('a')] });

    const stale = await save(token, organizationId, { revision: 0, nodes: [node('b')] });

    expect(stale.status).toBe(409);
    const read = await request(app).get(servicesPath(organizationId)).set('Authorization', `Bearer ${token}`);
    expect(read.body.nodes.map((n: any) => n.id)).toEqual(['a']);
  });

  it('Refuses invalid trees with 422.', async () => {
    const { token, organizationId } = await betaOwner();
    const { organizationId: otherOrganizationId } = await createAndLoginUser('USER');
    const foreign = await pricingOf(otherOrganizationId);

    const invalidTrees = [
      [node('a', { parentId: 'b' }), node('b', { parentId: 'a' })],
      [node('a', { parentId: 'missing' })],
      [node('a'), node('a')],
      [node('a', { name: '   ' })],
      [node('a', { kind: 42 })],
      [node('a', { kind: 'x'.repeat(41) })],
      [node('a', { dependency: ['FUNCTIONAL'] })],
      [node('a', { pricingIds: [foreign.pricingId] })],
      [node('bad id!')],
    ];
    for (const nodes of invalidTrees) {
      const response = await save(token, organizationId, { revision: 0, nodes });
      expect(response.status, JSON.stringify(nodes)).toBe(422);
    }
  });

  it('Keeps kinds and dependencies the organization makes up, and writes the known ones the same way.', async () => {
    const { token, organizationId } = await betaOwner();

    const saved = await save(token, organizationId, {
      revision: 0,
      nodes: [
        node('core', { kind: 'autonomous' }),
        node('addon', { parentId: 'core', kind: 'Add-on', dependency: 'functional' }),
        node('bundle', { kind: 'Bundle', dependency: 'Needs a contract' }),
        node('draft', { kind: null }),
        node('blank', { kind: '  ' }),
      ],
    });

    expect(saved.status).toBe(200);
    expect(saved.body.nodes.map((n: any) => [n.kind, n.dependency])).toEqual([
      ['AUTONOMOUS', null],
      ['Add-on', 'FUNCTIONAL'],
      ['Bundle', 'Needs a contract'],
      [null, null],
      [null, null],
    ]);
  });

  it('Keeps the interfaces of a service, with known channels in capitals and their free fields.', async () => {
    const { token, organizationId } = await betaOwner();
    const interfaces = [
      {
        name: 'GitHub web app',
        channel: 'interactive',
        description: 'Web application at github.com',
        mechanisms: ['github.com web client'],
        quote: 'We design GitHub with the latest web browsers in mind.',
        source: 'https://docs.github.com/en/get-started/using-github/supported-browsers',
      },
      { name: 'REST API', channel: 'Programmatic', pending: true },
      { name: 'Copilot in the CLI', channel: 'Agentic surface' },
      { name: 'Not classified yet' },
    ];

    const saved = await save(token, organizationId, { revision: 0, nodes: [node('a', { interfaces })] });

    expect(saved.status).toBe(200);
    expect(saved.body.nodes[0].interfaces).toEqual([
      {
        name: 'GitHub web app',
        channel: 'INTERACTIVE',
        pending: false,
        description: 'Web application at github.com',
        mechanisms: ['github.com web client'],
        quote: 'We design GitHub with the latest web browsers in mind.',
        source: 'https://docs.github.com/en/get-started/using-github/supported-browsers',
      },
      { name: 'REST API', channel: 'PROGRAMMATIC', pending: true, description: '', mechanisms: [] },
      { name: 'Copilot in the CLI', channel: 'Agentic surface', pending: false, description: '', mechanisms: [] },
      { name: 'Not classified yet', channel: null, pending: false, description: '', mechanisms: [] },
    ]);
  });

  it('Refuses interfaces without a name, with bad fields or too large.', async () => {
    const { token, organizationId } = await betaOwner();

    const invalid = [
      { not: 'a list' },
      ['text'],
      [{ channel: 'interactive' }],
      [{ name: 'A', pending: 'yes' }],
      [{ name: 'A', mechanisms: 'cli' }],
      [{ name: 'A', mechanisms: [''] }],
      [{ name: 'A', '1st': true }],
      [{ name: 'A', extra: { $set: 1 } }],
      [{ name: 'A', quote: 'x'.repeat(5000) }],
    ];
    for (const interfaces of invalid) {
      const response = await save(token, organizationId, { revision: 0, nodes: [node('a', { interfaces })] });
      expect(response.status, JSON.stringify(interfaces)).toBe(422);
    }
  });

  it('Keeps the links of a service to pages about its terms, with their free fields.', async () => {
    const { token, organizationId } = await betaOwner();
    const links = [
      {
        url: ' https://docs.github.com/en/billing/managing-your-billing/about-billing-on-github ',
        title: 'About billing on GitHub',
        topic: 'Billing',
        description: 'When am I charged, and what happens if a payment fails?',
        answered: '2026-10-22',
      },
      { url: 'http://example.com/terms' },
    ];

    const saved = await save(token, organizationId, { revision: 0, nodes: [node('a', { links })] });

    expect(saved.status).toBe(200);
    expect(saved.body.nodes[0].links).toEqual([
      {
        url: 'https://docs.github.com/en/billing/managing-your-billing/about-billing-on-github',
        title: 'About billing on GitHub',
        topic: 'Billing',
        description: 'When am I charged, and what happens if a payment fails?',
        answered: '2026-10-22',
      },
      { url: 'http://example.com/terms', title: '', topic: null, description: '' },
    ]);
    expect(saved.body.nodes[0].interfaces).toEqual([]);
  });

  it('Refuses links that are not http(s) addresses or have bad fields.', async () => {
    const { token, organizationId } = await betaOwner();

    const invalid = [
      { url: 'https://a.com' },
      [{ title: 'No address' }],
      [{ url: 'javascript:alert(1)' }],
      [{ url: 'data:text/html,hi' }],
      [{ url: 'ftp://files.example.com/terms' }],
      [{ url: 'not a url' }],
      [{ url: '/relative/terms' }],
      [{ url: 'https://a.com', title: 42 }],
      [{ url: 'https://a.com', topic: 'x'.repeat(41) }],
      [{ url: 'https://a.com', '1st': true }],
      [{ url: 'https://a.com', extra: { 'a.b': 1 } }],
    ];
    for (const links of invalid) {
      const response = await save(token, organizationId, { revision: 0, nodes: [node('a', { links })] });
      expect(response.status, JSON.stringify(links)).toBe(422);
    }
  });

  it('Keeps the free attributes of a service as they were given.', async () => {
    const { token, organizationId } = await betaOwner();
    const attributes = { customers: ['Acme', 'Globex'], tier: 'enterprise', limits: { seats: 50, sso: true } };

    const saved = await save(token, organizationId, { revision: 0, nodes: [node('a', { attributes }), node('b')] });

    expect(saved.status).toBe(200);
    expect(saved.body.nodes[0].attributes).toEqual(attributes);
    expect(saved.body.nodes[1].attributes).toEqual({});
    const read = await request(app).get(servicesPath(organizationId)).set('Authorization', `Bearer ${token}`);
    expect(read.body.nodes[0].attributes).toEqual(attributes);
  });

  it('Refuses attributes that are not an object, use a reserved or invalid name, or are too large.', async () => {
    const { token, organizationId } = await betaOwner();

    const invalid = [
      ['Acme'],
      { name: 'clash' },
      { pricings: [] },
      { '1st': true },
      { nested: { $where: 'x' } },
      { nested: { 'a.b': 1 } },
      { big: 'x'.repeat(5000) },
      { deep: { a: { b: { c: { d: { e: 1 } } } } } },
    ];
    for (const attributes of invalid) {
      const response = await save(token, organizationId, { revision: 0, nodes: [node('a', { attributes })] });
      expect(response.status, JSON.stringify(attributes)).toBe(422);
    }
  });

  it('Lets members read the tree but not change it.', async () => {
    const { token, organizationId } = await betaOwner();
    await save(token, organizationId, { revision: 0, nodes: [node('a')] });
    const { user: member } = await createAndLoginUser('USER');
    await createMembership(member.id, organizationId, 'MEMBER');
    await enableBeta(member.token);

    const read = await request(app).get(servicesPath(organizationId)).set('Authorization', `Bearer ${member.token}`);
    const write = await save(member.token, organizationId, { revision: 1, nodes: [] });

    expect(read.status).toBe(200);
    expect(read.body.canEdit).toBe(false);
    expect(read.body.nodes).toHaveLength(1);
    expect(write.status).toBe(403);
  });

  it('Leaves out of the response the linked pricings a member may not see.', async () => {
    const { token, organizationId } = await betaOwner();
    const hidden = await pricingOf(organizationId, true);
    const visible = await pricingOf(organizationId, false);
    await save(token, organizationId, {
      revision: 0,
      nodes: [node('a', { pricingIds: [hidden.pricingId, visible.pricingId] })],
    });
    const { user: member } = await createAndLoginUser('USER');
    await createMembership(member.id, organizationId, 'MEMBER');
    await enableBeta(member.token);

    const asMember = await request(app).get(servicesPath(organizationId)).set('Authorization', `Bearer ${member.token}`);
    const asOwner = await request(app).get(servicesPath(organizationId)).set('Authorization', `Bearer ${token}`);

    expect(Object.keys(asMember.body.pricings)).toEqual([visible.pricingId]);
    expect(JSON.stringify(asMember.body)).not.toContain(hidden.name);
    expect(Object.keys(asOwner.body.pricings).sort()).toEqual([hidden.pricingId, visible.pricingId].sort());
  });

  it('Hides an unlisted linked pricing from a member who may not read it, and names it to the owner.', async () => {
    const { token, organizationId } = await betaOwner();
    const unlisted = await pricingOf(organizationId, false);
    const listed = await pricingOf(organizationId, false);
    const stored: any = await PricingMongoose.findOne({ pricingId: unlisted.pricingId }).lean();
    await request(app).put(`${BASE_PATH}/pricings/${organizationId}/${stored.slug}`)
      .set('Authorization', `Bearer ${token}`).send({ unlisted: true }).expect(200);
    await save(token, organizationId, {
      revision: 0,
      nodes: [node('a', { pricingIds: [unlisted.pricingId, listed.pricingId] })],
    });
    const { user: member } = await createAndLoginUser('USER');
    await createMembership(member.id, organizationId, 'MEMBER');
    await enableBeta(member.token);

    const asMember = await request(app).get(servicesPath(organizationId)).set('Authorization', `Bearer ${member.token}`);
    const asOwner = await request(app).get(servicesPath(organizationId)).set('Authorization', `Bearer ${token}`);

    expect(Object.keys(asMember.body.pricings)).toEqual([listed.pricingId]);
    expect(JSON.stringify(asMember.body)).not.toContain(unlisted.name);
    expect(Object.keys(asOwner.body.pricings).sort()).toEqual([unlisted.pricingId, listed.pricingId].sort());
  });

  it('Answers 403 to a user outside the organization.', async () => {
    const { organizationId } = await betaOwner();
    const { user: outsider } = await createAndLoginUser('USER');
    await enableBeta(outsider.token);

    const response = await request(app).get(servicesPath(organizationId)).set('Authorization', `Bearer ${outsider.token}`);

    expect(response.status).toBe(403);
  });

  it('Shows a published tree to visitors and keeps the beta and organization gates for other reads.', async () => {
    const { token, organizationId } = await betaOwner();
    const { user: outsider } = await createAndLoginUser('USER');
    const changed = await request(app).put(`${BASE_PATH}/orgs/${organizationId}`)
      .set('Authorization', `Bearer ${token}`).send({ servicesPublic: true });
    expect(changed.status).toBe(200);
    const visitor = await request(app).get(servicesPath(organizationId)).expect(200);
    expect(visitor.body.canEdit).toBe(false);
    expect((await request(app).get(servicesPath(organizationId)).set('Authorization', `Bearer ${outsider.token}`)).status).toBe(403);
    await enableBeta(outsider.token);
    const published = await request(app).get(servicesPath(organizationId)).set('Authorization', `Bearer ${outsider.token}`);
    expect(published.status).toBe(200);
    expect(published.body.canEdit).toBe(false);
    const settings = `${BASE_PATH}/orgs/${organizationId}`;
    await request(app).put(settings)
      .set('Authorization', `Bearer ${token}`).send({ visibility: 'private' }).expect(200);
    await request(app).get(servicesPath(organizationId)).expect(404);
    await request(app).put(settings)
      .set('Authorization', `Bearer ${token}`).send({ visibility: 'public' }).expect(200);
    await request(app).put(`${BASE_PATH}/orgs/${organizationId}`)
      .set('Authorization', `Bearer ${token}`).send({ servicesPublic: false });
    expect((await request(app).get(servicesPath(organizationId)).set('Authorization', `Bearer ${outsider.token}`)).status).toBe(403);
  });

  describe('Consumption terms', () => {
    const MARKDOWN = '# Fair use\n\nAt most **100** requests per minute.\n';
    const documentsPath = (organizationId: string) => `${servicesPath(organizationId)}/documents`;
    const uploadFile = (token: string, organizationId: string, body: object) =>
      request(app).post(documentsPath(organizationId)).set('Authorization', `Bearer ${token}`).send(body);
    const readFile = (token: string, organizationId: string, documentId: string) =>
      request(app).get(`${documentsPath(organizationId)}/${documentId}`).set('Authorization', `Bearer ${token}`);
    const term = (documentId: string, overrides: Record<string, unknown> = {}) => ({
      type: 'markdown',
      title: 'Fair use',
      documentId,
      ...overrides,
    });

    afterEach(async () => {
      await MarkdownDocumentMongoose.deleteMany({ purpose: 'service-term', fileName: /^test-/ });
    });

    async function legacyFile(organizationId:string,fileName:string) {
      const file=await MarkdownDocumentMongoose.create({_organizationId:organizationId,purpose:'service-term',attached:true,fileName,content:MARKDOWN,size:Buffer.byteLength(MARKDOWN)});
      return String(file._id);
    }

    async function legacyTree(){
      const owner=await betaOwner();
      // Saving an empty tree detaches unreferenced files. Seed the legacy attachment afterwards.
      const saved = await save(owner.token, owner.organizationId, { revision: 0, nodes: [node('a')] }).expect(200);
      const id = await legacyFile(owner.organizationId, 'test-named.md');
      const original={...term(id),type:'MARKDOWN',fileName:'test-named.md',size:Buffer.byteLength(MARKDOWN),description:''};
      await ServiceTreeMongoose.updateOne({_organizationId:owner.organizationId},{$set:{'nodes.0.consumptionTerms':[original]}});
      return {...owner,id,original,revision:saved.body.revision};
    }

    it('refuses service uploads, new Markdown references and unknown artifacts',async()=>{
      const {token,organizationId}=await betaOwner();
      const id=await legacyFile(organizationId,'test-draft.md');
      expect((await uploadFile(token,organizationId,{fileName:'test-upload.md',content:MARKDOWN})).status).toBeGreaterThanOrEqual(400);
      for(const consumptionTerms of [[term(id)],[term(id,{type:'ARTIFACT'})],[{documentId:id,content:MARKDOWN}],[term(id,{type:'LINK'})]]){
        await save(token,organizationId,{revision:0,nodes:[node('a',{consumptionTerms})]}).expect(422);
      }
    });

    it('preserves existing files on their original node without accepting edits',async()=>{
      const {token,organizationId,id,original,revision}=await legacyTree();
      await save(token,organizationId,{revision,nodes:[node('b',{consumptionTerms:[term(id)]})]}).expect(422);
      const saved=await save(token,organizationId,{revision,nodes:[node('a',{consumptionTerms:[term(id,{title:'changed'})]})]}).expect(200);
      expect(saved.body.nodes[0].consumptionTerms).toEqual([original]);
    });

    it('lets members read only files already linked to the service',async()=>{
      const {token,organizationId,id}=await legacyTree();
      const draft=await legacyFile(organizationId,'test-draft.md');
      const { user: member } = await createAndLoginUser('USER');
      await createMembership(member.id, organizationId, 'MEMBER');
      await enableBeta(member.token);
      const { user: outsider } = await createAndLoginUser('USER');
      await enableBeta(outsider.token);

      expect((await readFile(member.token, organizationId, id)).body.content).toBe(MARKDOWN);
      expect((await readFile(member.token, organizationId, draft)).status).toBe(404);
      expect((await readFile(token, organizationId, draft)).status).toBe(200);
      expect((await readFile(outsider.token, organizationId, id)).status).toBe(403);
      await request(app).put(`${BASE_PATH}/orgs/${organizationId}`)
        .set('Authorization', `Bearer ${token}`).send({ servicesPublic: true }).expect(200);
      const publicDocument = (id: string) => request(app).get(`${documentsPath(organizationId)}/${id}`);
      expect((await publicDocument(id).expect(200)).body.content).toBe(MARKDOWN);
      await publicDocument(draft).expect(404);
    });

    it('Keeps a file the tree stops naming for a day, then deletes it on a later save.', async () => {
      const {token,organizationId,id}=await legacyTree();
      expect(await MarkdownDocumentMongoose.findById(id).lean()).toMatchObject({ attached: true, detachedAt: null });

      await save(token, organizationId, { revision: 1, nodes: [node('a')] }).expect(200);
      expect(await MarkdownDocumentMongoose.findById(id).lean()).toMatchObject({ attached: false });

      await MarkdownDocumentMongoose.updateOne(
        { _id: id },
        { $set: { detachedAt: new Date(Date.now() - SERVICE_TREE_LIMITS.detachedGraceMs - 1000) } }
      );
      await save(token, organizationId, { revision: 2, nodes: [node('a', { name: 'Renamed' })] }).expect(200);
      expect(await MarkdownDocumentMongoose.findById(id).lean()).toBeNull();
    });

    it('Deletes the files of the consumption terms with the tree of the organization.', async () => {
      const {token,organizationId,id}=await legacyTree();

      await new ServiceTreeRepository().deleteByOrganizationId(organizationId);

      expect(await MarkdownDocumentMongoose.findById(id).lean()).toBeNull();
    });
  });
});
