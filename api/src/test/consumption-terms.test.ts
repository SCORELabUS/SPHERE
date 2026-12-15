import archiver from 'archiver';
import { createMembership } from './utils/organizations';
import OrbitPlanService from '../main/services/orbit/OrbitPlanService';
import { runTermChange, readTerms } from '../main/services/orbit/orbitArtifacts';
import request from 'supertest';
import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { shutdownApp, TestApp } from './utils/testApp';
import { createAndLoginUser } from './utils/users/userTestUtils';
import testContainer from './utils/config/testContainer';
import { BASE_PATH } from './utils/config/variables';
import { up } from '../main/migrations/mongo/20261215120000-create-artifacts';
import mongoose from 'mongoose';
describe('Consumption terms', () => {
  let app: TestApp;
  beforeAll(async () => {
    app = testContainer.resolve('app');
    await up(mongoose.connection);
  });
  afterAll(shutdownApp);
  const base = BASE_PATH + '/consumption-terms';
  it('gates beta, publishes and merges once, resolves anonymous links and revokes them', async () => {
    const { user, organizationId } = await createAndLoginUser('USER');
    const auth = { Authorization: 'Bearer ' + user.token };
    await request(app).get(base).set(auth).expect(403);
    await request(app)
      .put(BASE_PATH + '/users/me/settings/beta-features')
      .set(auth)
      .send({ enabled: true })
      .expect(200);
    const badgesPath = BASE_PATH + '/orgs/' + organizationId + '/term-badges';
    const catalog = await request(app)
      .post(badgesPath)
      .set(auth)
      .send({ revision: 0, badges: [{ name: 'Policy', color: '#ccddff' }] })
      .expect(200);
    await request(app).post(badgesPath).set(auth).send({ revision: 0, badges: [] }).expect(409);
    const made = await request(app)
      .post(base)
      .set(auth)
      .send({
        action: 'create',
        organizationId,
        name: 'Fair use',
        version: '1',
        content: '# Test',
        badges: ['Policy'],
      })
      .expect(201);
    const path = base + '/' + made.body.id;
    const read = async () => (await request(app).get(path).set(auth).expect(200)).body;
    const act = (revision: number, action: string, data = {}) =>
      request(app)
        .post(path)
        .set(auth)
        .send({ action, revision, ...data });
    const first = await read();
    expect(first.rights.publish).toBe(true);
    expect(first.badgeIds).toEqual([catalog.body.badges[0].id]);
    await request(app)
      .post(badgesPath)
      .set(auth)
      .send({ revision: 1, badges: [{ ...catalog.body.badges[0], name: 'Rules' }] })
      .expect(200);
    expect((await read()).badges).toEqual(['Rules']);
    await act(1, 'propose', {
      title: 'Clarify',
      baseId: first.versions[0].id,
      content: '# Updated',
    }).expect(200);
    const merged = await Promise.all([
      act(2, 'merge', { number: 1, version: '2' }),
      act(2, 'merge', { number: 1, version: '2' }),
    ]);
    expect(merged.map(r => r.status).sort()).toEqual([200, 409]);
    await act(3, 'share').expect(200);
    const token = (await read()).links[0].token;
    const url = BASE_PATH + '/anonymous-terms/' + token;
    const shared = await request(app).get(url).expect(200);
    expect(shared.body.versions.map((v: { content: string }) => v.content)).toEqual([
      '# Updated',
      '# Test',
    ]);
    await act(4, 'revoke', { token }).expect(200);
    await request(app).get(url).expect(404);
  });

  async function owner() {
    const { user, organizationId } = await createAndLoginUser('USER');
    const auth = { Authorization: 'Bearer ' + user.token };
    await request(app)
      .put(BASE_PATH + '/users/me/settings/beta-features')
      .set(auth)
      .send({ enabled: true })
      .expect(200);
    return { user, organizationId, auth };
  }
  it('exposes direct grants only in the organization admin listing', async () => {
    const { auth, organizationId } = await owner();
    const member = await owner();
    await createMembership(member.user.id, organizationId, 'MEMBER');
    const listing = BASE_PATH + '/orgs/' + organizationId + '/term-permissions';
    const made = await request(app).post(base).set(auth)
      .send({ action: 'create', organizationId, name: 'Rules', version: '1', content: 'Terms' })
      .expect(201);
    const path = base + '/' + made.body.id;
    await request(app).get(listing).set(member.auth).expect(403);
    await request(app).post(path).set(auth)
      .send({ action: 'grant', revision: 1, userId: member.user.id, permissions: ['GET'] })
      .expect(200);
    const {body} = await request(app).get(listing).set(auth).expect(200);
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ _id: made.body.id, revision: 2, name: 'Rules' });
    expect(body[0].grants[member.user.id]).toEqual({ GET: true, CREATE: false, PUT: false, DELETE: false });
    expect(body[0]).not.toHaveProperty('versions');
    expect((await request(app).get(path).set(auth)).body).not.toHaveProperty('grants');
  });

  it('resolves only visible versions in Services and preserves links through moves', async () => {
    const { auth, organizationId } = await owner();
    const member = await owner();
    await createMembership(member.user.id, organizationId, 'MEMBER');
    const {
      body: { id },
    } = await request(app)
      .post(base)
      .set(auth)
      .send({ action: 'create', organizationId, name: 'Usage', version: '1', content: 'Public' })
      .expect(201);
    const path = base + '/' + id;
    const listing = base + '?organizationId=' + organizationId;
    const ownerCards = await request(app).get(listing).set(auth).expect(200);
    expect(ownerCards.body[0]).toMatchObject({ id, canEdit: true, canMove: true, revision: 1 });
    const memberCards = await request(app).get(listing).set(member.auth).expect(200);
    expect(memberCards.body[0]).toMatchObject({ id, canEdit: false, canMove: false });
    expect(memberCards.body[0]).not.toHaveProperty('revision');
    const tree = BASE_PATH + '/orgs/' + organizationId + '/services';
    await request(app)
      .put(tree)
      .set(auth)
      .send({
        revision: 0,
        nodes: [
          {
            name: 'API',
            id: 'api',
            pricingIds: [],
            consumptionTerms: [{ type: 'ARTIFACT', documentId: id }],
          },
        ],
      })
      .expect(200);
    await request(app)
      .post(path)
      .set(auth)
      .send({ action: 'publish', version: '2', private: true, content: 'Hidden', revision: 1 })
      .expect(200);
    const listed = await request(app).get(tree).set(member.auth).expect(200);
    expect(listed.body.nodes[0].consumptionTerms[0].fileName).toBe('1');
    const info = await request(app).get(path).set(member.auth).expect(200);
    expect(info.body.versions).toHaveLength(1);
    await request(app)
      .post(path)
      .set(member.auth)
      .send({ action: 'publish', revision: 2, version: '3', content: 'No' })
      .expect(403);
    await request(app)
      .post(path)
      .set(auth)
      .send({ action: 'settings', revision: 2, name: 'Renamed', unlisted: true })
      .expect(200);
    expect((await request(app).get(tree).set(member.auth)).body.nodes[0].consumptionTerms).toEqual(
      []
    );
    const collection = await request(app)
      .post(BASE_PATH + '/collections/' + organizationId)
      .set(auth)
      .send({ name: 'Offer', private: false, pricings: [], consumptionTermIds: [id] })
      .expect(201);
    expect((await request(app).get(path).set(auth)).body.collectionId).toBe(collection.body.id);
    expect((await request(app).get(tree).set(auth)).body.nodes[0].consumptionTerms[0].title).toBe(
      'Renamed'
    );
    const current = await request(app).get(path).set(auth);
    await request(app)
      .post(path)
      .set(auth)
      .send({ action: 'delete', revision: current.body.revision })
      .expect(200);
    const after = await request(app).get(tree).set(auth);
    expect(after.body.nodes[0].consumptionTerms).toEqual([]);
    expect(after.body.revision).toBe(2);
  });
  it('keeps collection totals scoped to the reader and preserves history on removal', async () => {
    const { auth, organizationId } = await owner();
    const member = await owner();
    await createMembership(member.user.id, organizationId, 'MEMBER');
    const { body: collection } = await request(app)
      .post(BASE_PATH + '/collections/' + organizationId)
      .set(auth)
      .send({ name: 'Documents', private: false, pricings: [] })
      .expect(201);
    const { body: term } = await request(app).post(base).set(auth)
      .send({ action: 'create', organizationId, name: 'Account rules', version: '1', content: 'First' })
      .expect(201);
    const path = base + '/' + term.id;
    const move = (revision: number, collectionId: string | null, headers = auth) =>
      request(app).post(path).set(headers).send({ action: 'move', revision, collectionId });
    const cards = async (as?: string) => {
      const response = await request(app).get(base).set(auth).query({ organizationId, as }).expect(200);
      return response.body.filter((item: {collectionId:string}) => item.collectionId === collection.id);
    };
    await move(1, collection.id, member.auth).expect(403);
    await move(1, collection.id).expect(200);
    await request(app).post(path).set(auth)
      .send({ action:'publish', revision:2, version:'2', content:'Second' }).expect(200);
    expect(await cards()).toHaveLength(1);
    expect(await cards('any')).toHaveLength(1);
    await request(app).post(path).set(auth)
      .send({action:'visibility', revision:3, allVersions:true, private:true}).expect(200);
    expect(await cards()).toHaveLength(1);
    expect(await cards('visitor')).toHaveLength(0);
    expect(await cards('any')).toHaveLength(0);
    expect(await cards(member.user.id)).toHaveLength(0);
    await move(3, null).expect(409);
    await move(4, null).expect(200);
    expect(await cards()).toHaveLength(0);
    expect((await request(app).get(path).set(auth).expect(200)).body.versions).toHaveLength(2);
  });

  it('imports Markdown histories from a ZIP and exports them', async () => {
    const { auth, organizationId } = await owner();
    const archive = archiver('zip');
    const chunks: Buffer[] = [];
    archive.on('data', b => chunks.push(b));
    archive.append('First', { name: 'consumption-terms/Quota/1.md' });
    archive.append('Next', { name: 'consumption-terms/Quota/2.md' });
    await archive.finalize();
    const path = BASE_PATH + '/collections/' + organizationId;
    const result = await request(app)
      .post(path + '/bulk')
      .set(auth)
      .field('name', 'Agreements')
      .field('private', 'false')
      .attach('zip', Buffer.concat(chunks), 'terms.zip')
      .expect(201);
    expect(result.body.pricingsWithErrors).toEqual([]);
    const list = await request(app).get(base).query({ organizationId }).set(auth).expect(200);
    expect(list.body[0].version).toBe('2');
    await request(app)
      .get(path + '/agreements/download')
      .set(auth)
      .expect(200);
    await request(app)
      .delete(path + '/agreements?cascade=true&includeTerms=true')
      .set(auth)
      .expect(200);
    await request(app)
      .get(base + '/' + list.body[0].id)
      .set(auth)
      .expect(404);
  });
  it('validates ORBIT without writing, rechecks on execution, and restricts scoped keys', async () => {
    const { user, organizationId } = await owner();
    const actor = { id: user.id, username: user.username, role: user.role };
    const input = {
      action: 'create',
      organizationId,
      name: 'Policy',
      version: 'v1',
      content: 'Hello',
    };
    const plan = await new OrbitPlanService().build(actor, {
      summary: 'Create',
      consumptionTerm: input,
    });
    expect(plan.ok).toBe(true);
    expect(await readTerms(actor, { organizationId })).toEqual([]);
    const { id } = await runTermChange(actor, input);
    expect(((await readTerms(actor, { organizationId, id })) as any).name).toBe('Policy');
    const viewer = { ...actor, apiKey: { scopes: [{ organizationId, scope: 'VIEW' }] } } as any;
    await expect(
      runTermChange(viewer, { id, organizationId, action: 'delete', revision: 1 })
    ).rejects.toThrow(/PERMISSION/);
  });
  it('follows, lists and unfollows with visible versions only', async () => {
    const { auth, organizationId } = await owner();
    const reader = await owner();
    const {
      body: { id },
    } = await request(app)
      .post(base)
      .set(auth)
      .send({ action: 'create', organizationId, name: 'Limits', version: '1', content: 'Initial' })
      .expect(201);
    const path = base + '/' + id;
    await request(app)
      .post(path)
      .set(reader.auth)
      .send({ action: 'follow', revision: 1 })
      .expect(200);
    await request(app)
      .post(path)
      .set(auth)
      .send({ action: 'publish', version: '2', revision: 2, content: 'More' })
      .expect(200);
    const followed = await request(app)
      .get(base + '?following=true')
      .set(reader.auth)
      .expect(200);
    expect(followed.body.map((t: { version: string }) => t.version)).toEqual(['2']);
    expect(
      await mongoose.connection
        .collection('notifications')
        .countDocuments({ 'data.artifactId': id })
    ).toBe(1);
    await request(app)
      .post(path)
      .set(reader.auth)
      .send({ action: 'unfollow', revision: 3 })
      .expect(200);
    expect(
      (
        await request(app)
          .get(base + '?following=true')
          .set(reader.auth)
      ).body
    ).toEqual([]);
  });
  it('forks and returns changes through a proposal without publishing early', async () => {
    const { auth, organizationId } = await owner();
    const create = async (input: object) =>
      (
        await request(app)
          .post(base)
          .set(auth)
          .send({ ...input, organizationId })
          .expect(201)
      ).body.id;
    const id = await create({ action: 'create', name: 'Parent', version: '1', content: 'Initial' });
    const read = async (key: string) =>
      (
        await request(app)
          .get(base + '/' + key)
          .set(auth)
          .expect(200)
      ).body;
    const baseId = (await read(id)).versions[0].id;
    const fork = await create({ action: 'fork', name: 'Child', sourceId: id, versionId: baseId });
    await request(app)
      .post(base + '/' + fork)
      .set(auth)
      .send({ action: 'publish', version: '2', revision: 1, content: 'New' })
      .expect(200);
    await request(app)
      .post(base + '/' + id)
      .set(auth)
      .send({
        action: 'propose',
        revision: 1,
        title: 'Return',
        baseId,
        sourceId: fork,
        versionId: (await read(fork)).versions[0].id,
      })
      .expect(200);
    const current = await read(id);
    expect(current.versions[0].content).toBe('Initial');
    expect(current.proposals[0].content).toBe('New');
  });
});
