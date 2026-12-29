import dotenv from 'dotenv';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { shutdownApp, TestApp } from './utils/testApp';
import { createAndLoginUser, deleteTestUser } from './utils/users/userTestUtils';
import { BASE_PATH } from './utils/config/variables';
import testContainer from './utils/config/testContainer';
import container from '../main/config/container';
import { answer, cleanupOrbitData, installFakeLlm, parseSse, restoreLlm } from './utils/orbit/orbitTestUtils';
import { FakeProvider, callsTool, refuses, says } from './utils/ai-models/fakeProvider';
import UserAiModelsMongoose from '../main/repositories/mongoose/models/UserAiModelsMongoose';
import { MAX_PICKED_MODELS, MAX_PROVIDERS } from '../main/services/ai-providers/AiProviderService';
import { ORBIT_MESSAGES_PER_HOUR } from '../main/types/models/Orbit';
import { setResolverForTests } from '../main/services/ai-providers/safe-endpoint';
import { aiSessions } from '../main/config/aiProviders';

dotenv.config();

/**
 * The AI providers users connect and the model each feature of SPHERE uses (beta feature
 * `ai-models`): the settings, the sessions and gateway HARVEY and A-MINT go through, and
 * ORBIT's chat and editor, against two fake OpenAI-compatible providers on this machine.
 */

const ORIGINAL_ENV = {
  LLM_PROVIDER_ENCRYPTION_KEY: process.env.LLM_PROVIDER_ENCRYPTION_KEY,
  LLM_PROVIDER_ALLOWED_HOSTS: process.env.LLM_PROVIDER_ALLOWED_HOSTS,
};
const SETTINGS = `${BASE_PATH}/users/me/settings/ai-models`;
const gateway = (feature: string) => `${BASE_PATH}/ai-gateway/${feature}/chat/completions`;
const ORBIT = 'sphere/orbit';
const HARVEY = 'sphere/harvey';
const AMINT = 'sphere/a-mint';
const CONVERSATIONS = `${BASE_PATH}/orbit/conversations`;
const EDITOR = `${BASE_PATH}/orbit/editor/messages`;
const KEY_A = 'sk-user-own-key-aaaa-1234';
const KEY_B = 'sk-user-own-key-bbbb-9876';

const YAML = `saasName: Demo
syntaxVersion: "3.1"
version: "1.0"
createdAt: "2026-01-01"
currency: EUR
features:
  export:
    valueType: BOOLEAN
    defaultValue: false
    type: DOMAIN
plans:
  BASIC:
    price: 5
    unit: user/month
    features:
      export:
        value: true
`;

describe('AI models of the user (beta)', () => {
  let app: TestApp;
  // Two providers at two origins (ports), to switch between and to see where a key goes.
  const providerA = new FakeProvider();
  const providerB = new FakeProvider();
  const usersToDelete: Set<string> = testContainer.resolve('usersToDelete');
  const userIds: string[] = [];

  beforeAll(async () => {
    process.env.LLM_PROVIDER_ENCRYPTION_KEY = 'integration-test-encryption-key-0123456789';
    app = testContainer.resolve('app');
    await providerA.start();
    await providerB.start();
    process.env.LLM_PROVIDER_ALLOWED_HOSTS = `${providerA.host},${providerB.host}`;
  });

  afterEach(async () => {
    providerA.reset();
    providerB.reset();
    restoreLlm();
    setResolverForTests();
    await cleanupOrbitData(userIds.splice(0));
    for (const username of usersToDelete) await deleteTestUser(username);
    usersToDelete.clear();
  });

  afterAll(async () => {
    await providerA.stop();
    await providerB.stop();
    for (const [name, value] of Object.entries(ORIGINAL_ENV)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await shutdownApp();
  });

  const enableBeta = (token: string, enabled = true) =>
    request(app).put(`${BASE_PATH}/users/me/settings/beta-features`).set('Authorization', `Bearer ${token}`).send({ enabled });

  async function betaUser() {
    const { user, organizationId } = await createAndLoginUser('USER');
    userIds.push(String(user.id));
    await enableBeta(user.token).expect(200);
    return { ...user, organizationId };
  }

  const as = (token: string) => {
    const send = (method: 'post' | 'put' | 'delete', path: string, body?: object) =>
      request(app)[method](SETTINGS + path).set('Authorization', `Bearer ${token}`).send(body);
    return {
      list: () => request(app).get(SETTINGS).set('Authorization', `Bearer ${token}`),
      add: (body: object) => send('post', '/providers', body),
      edit: (id: string, body: object) => send('put', `/providers/${id}`, body),
      remove: (id: string) => send('delete', `/providers/${id}`),
      check: (body: object) => send('post', '/providers/check', body),
      /** Without a provider, the feature goes back to SPHERE's model. */
      use: (feature: string, providerId: unknown = null, model?: unknown, reasoning?: unknown) =>
        send('put', '/assignments', { feature, providerId, model, reasoning }),
      test: (body: object) => send('post', '/assignments/test', body),
      open: (features: unknown) => send('post', '/sessions', { features }),
    };
  };

  const assignmentOf = (body: any, feature: string) => body.features.find((item: any) => item.id === feature).assignment;

  /** A user with two providers, Alpha used by ORBIT and HARVEY. */
  async function userWithTwoProviders() {
    const user = await betaUser();
    const api = as(user.token);
    await api.add({ name: 'Alpha', type: 'openai', baseUrl: providerA.url, apiKey: KEY_A }).expect(201);
    const saved = await api.add({ name: 'Beta', type: 'groq', baseUrl: providerB.url, apiKey: KEY_B }).expect(201);
    const [alpha, beta] = saved.body.providers;
    await api.use(ORBIT, alpha.id, 'alpha-1').expect(200);
    await api.use(HARVEY, alpha.id, 'alpha-1').expect(200);
    return { user, api, alpha, beta };
  }

  const sessionToken = async (token: string, feature = HARVEY): Promise<string> =>
    (await as(token).open([feature]).expect(200)).body.sessions[feature].token;

  /** What HARVEY and A-MINT send to the gateway: an OpenAI chat completion with the session token as its key. */
  const gatewayCall = (token: string, body: Record<string, unknown> = {}, feature = HARVEY) =>
    request(app)
      .post(gateway(feature))
      .set('Authorization', `Bearer ${token}`)
      .send({ model: 'sphere-user-provider', messages: [{ role: 'user', content: 'Question' }], reasoning_effort: 'high', ...body });

  describe('access', () => {
    it('needs a signed-in user with beta features on, in a web session', async () => {
      await request(app).get(SETTINGS).expect(401);

      const { user, organizationId } = await createAndLoginUser('USER');
      const api = as(user.token);
      await api.list().expect(403);
      await api.use(ORBIT).expect(403);
      await api.open([HARVEY]).expect(403);

      await enableBeta(user.token).expect(200);
      const key = await request(app)
        .post(`${BASE_PATH}/users/${user.username}/api-keys`)
        .auth(user.token, { type: 'bearer' })
        .send({ name: 'all', scopes: [{ organizationId, scope: 'ALL' }] })
        .expect(201);
      for (const call of [
        request(app).get(SETTINGS),
        request(app).post(`${SETTINGS}/providers`).send({}),
        request(app).put(`${SETTINGS}/assignments`).send({ feature: ORBIT, providerId: null }),
        request(app).post(`${SETTINGS}/sessions`).send({ features: [HARVEY] }),
      ]) {
        const response = await call.set('x-api-key', key.body.plainKey);
        expect(response.status).toBe(401);
        expect(response.body.code).toBe('WEB_SESSION_REQUIRED');
      }
    });

    it('starts with SPHERE’s model in every feature and no provider, never cached', async () => {
      const user = await betaUser();
      const response = await as(user.token).list().expect(200);
      expect(response.headers['cache-control']).toContain('no-store');
      expect(response.body).toMatchObject({ available: true, providers: [], maxProviders: MAX_PROVIDERS });
      expect(response.body.features).toMatchObject([
        { id: ORBIT, name: 'ORBIT', needs: ['tools', 'json'], limit: `${ORBIT_MESSAGES_PER_HOUR} messages an hour`, assignment: null },
        { id: HARVEY, name: 'HARVEY', needs: ['json'], limit: null, assignment: null },
        { id: AMINT, name: 'A-MINT', needs: ['json'], limit: null, assignment: null },
      ]);
      expect(response.body.features.every((feature: any) => feature.description.length > 20)).toBe(true);
    });

    it('stores nothing without an encryption key, and a model whose key is unreadable fails instead of falling back', async () => {
      const { user, api, alpha } = await userWithTwoProviders();
      const token = await sessionToken(user.token);
      const original = process.env.LLM_PROVIDER_ENCRYPTION_KEY;
      delete process.env.LLM_PROVIDER_ENCRYPTION_KEY;
      const sphere = installFakeLlm([answer('From SPHERE')]);
      try {
        const shown = await api.list().expect(200);
        expect(shown.body.available).toBe(false);
        expect(shown.body.providers[0].apiKey).toEqual({ last4: '1234', readable: false });
        await api.add({ baseUrl: providerA.url, apiKey: KEY_A }).expect(503);
        expect((await api.check({ providerId: alpha.id })).body).toMatchObject({ ok: false, reason: 'key_unreadable' });
        expect((await api.test({ feature: HARVEY, providerId: alpha.id })).body).toMatchObject({ ok: false, reason: 'key_unreadable' });

        const harvey = await gatewayCall(token);
        expect(harvey.status).toBe(424);
        expect(harvey.body.error).toMatchObject({ code: 'provider_key_unreadable' });

        const orbit = await request(app).get(`${BASE_PATH}/orbit/status`).set('Authorization', `Bearer ${user.token}`).expect(200);
        expect(orbit.body.available).toBe(true);
        const editor = await request(app).post(EDITOR).set('Authorization', `Bearer ${user.token}`).send({ yaml: YAML, message: 'Hi' });
        expect(editor.status).toBe(424);
        expect(editor.body).toMatchObject({ code: 'AI_MODEL_FAILED', reason: 'key_unreadable' });
        expect(editor.body.error).toContain('Alpha · alpha-1');
        expect(sphere.calls).toHaveLength(0);
        expect(providerA.hits).toHaveLength(0);

        // Going back to SPHERE's model is always possible.
        expect(assignmentOf((await api.use(ORBIT).expect(200)).body, ORBIT).own).toBe(false);
      } finally {
        process.env.LLM_PROVIDER_ENCRYPTION_KEY = original;
      }
    });
  });

  describe('providers', () => {
    it('keeps several, each with its own key, never shown nor stored in the clear', async () => {
      const { user, api } = await userWithTwoProviders();
      const shown = await api.list().expect(200);
      expect(shown.body.providers).toMatchObject([
        { name: 'Alpha', type: 'openai', baseUrl: providerA.url, apiKey: { last4: '1234', readable: true }, models: ['alpha-1'] },
        { name: 'Beta', type: 'groq', baseUrl: providerB.url, apiKey: { last4: '9876', readable: true }, models: [] },
      ]);

      const stored = JSON.stringify(await UserAiModelsMongoose.findOne({ _userId: user.id }).lean());
      for (const text of [JSON.stringify(shown.body), stored]) expect(text).not.toContain('user-own-key');
      expect(await UserAiModelsMongoose.countDocuments({ _userId: user.id })).toBe(1);
    });

    it('names one after its host when it has no name, and keeps the end of a short key to itself', async () => {
      const user = await betaUser();
      const saved = await as(user.token).add({ baseUrl: `${providerA.url}/`, apiKey: 'short' }).expect(201);
      expect(saved.body.providers).toMatchObject([
        { id: saved.body.providerId, name: '127.0.0.1', type: 'custom', baseUrl: providerA.url, apiKey: { last4: null, readable: true } },
      ]);
    });

    it('edits one and leaves the others and what each feature uses alone', async () => {
      const { api, alpha, beta } = await userWithTwoProviders();
      const edited = await api.edit(beta.id, { name: 'Beta 2' }).expect(200);
      expect(edited.body.providers[1]).toMatchObject({ id: beta.id, name: 'Beta 2', baseUrl: providerB.url, apiKey: { last4: '9876' } });
      expect(edited.body.providers[0]).toEqual({ ...alpha, models: ['alpha-1'], updatedAt: expect.any(String) });
      expect(assignmentOf(edited.body, ORBIT)).toEqual({ own: true, providerId: alpha.id, model: 'alpha-1', reasoning: 'default' });

      expect((await api.edit(beta.id, { apiKey: 'sk-another-key-5555' }).expect(200)).body.providers[1].apiKey.last4).toBe('5555');
      expect((await api.edit(beta.id, { apiKey: null }).expect(200)).body.providers[1].apiKey).toBeNull();

      const other = as((await betaUser()).token);
      for (const response of [
        await other.edit(alpha.id, { name: 'Mine' }),
        await other.remove(alpha.id),
        await other.use(ORBIT, alpha.id, 'alpha-1'),
        await other.check({ providerId: alpha.id }),
        await other.test({ feature: ORBIT, providerId: alpha.id, model: 'alpha-1' }),
      ]) {
        expect(response.status).toBe(404);
        expect(response.body.code).toBe('PROVIDER_NOT_FOUND');
      }
      expect(providerA.hits).toHaveLength(0);
    });

    it('never moves a stored key to another address', async () => {
      const { api, alpha } = await userWithTwoProviders();
      for (const response of [
        await api.edit(alpha.id, { baseUrl: providerB.url }),
        await api.check({ providerId: alpha.id, baseUrl: providerB.url }),
      ]) {
        expect(response.status).toBe(400);
        expect(response.body.code).toBe('API_KEY_REQUIRED');
      }
      expect(providerB.hits).toHaveLength(0);
      await api.edit(alpha.id, { baseUrl: providerB.url, apiKey: KEY_B }).expect(200);
    });

    it('sends the features that used it back to SPHERE’s model when it is removed, and leaves the rest', async () => {
      const { user, api, alpha, beta } = await userWithTwoProviders();
      await api.use(AMINT, beta.id, 'beta-1').expect(200);
      await api.use(AMINT).expect(200);
      const removed = await api.remove(alpha.id).expect(200);
      expect(removed.body.providers.map((provider: any) => provider.id)).toEqual([beta.id]);
      expect([ORBIT, HARVEY, AMINT].map(feature => assignmentOf(removed.body, feature)?.model ?? null)).toEqual([null, null, 'beta-1']);
      expect((await api.open([HARVEY]).expect(200)).body).toEqual({ sessions: { [HARVEY]: null } });
      await api.remove(alpha.id).expect(404);
      expect(JSON.stringify(await UserAiModelsMongoose.findOne({ _userId: user.id }).lean())).not.toContain('alpha');
    });

    it('takes a limited number, also when they are added at once', async () => {
      const user = await betaUser();
      const answers = await Promise.all(
        Array.from({ length: MAX_PROVIDERS + 2 }, (_, index) => as(user.token).add({ baseUrl: providerA.url, name: `P ${index}` }))
      );
      expect(answers.filter(response => response.status === 201)).toHaveLength(MAX_PROVIDERS);
      expect(answers.find(response => response.status !== 201)!.body.code).toBe('TOO_MANY_PROVIDERS');
      expect((await as(user.token).list()).body.providers).toHaveLength(MAX_PROVIDERS);
    });

    it('validates what it is given', async () => {
      const { api, alpha } = await userWithTwoProviders();
      for (const [change, code] of [
        [{ name: 'x'.repeat(61) }, 'INVALID_NAME'],
        [{ type: 'Not An Id' }, 'INVALID_TYPE'],
        [{ apiKey: 'has spaces' }, 'INVALID_API_KEY'],
      ] as const) {
        const response = await api.add({ baseUrl: providerA.url, ...change });
        expect(response.status).toBe(400);
        expect(response.body.code).toBe(code);
      }
      expect((await api.edit(alpha.id, { models: 'alpha-1' })).body.code).toBe('INVALID_MODELS');
      expect((await api.edit(alpha.id, { models: [''] })).body.code).toBe('INVALID_MODEL');
    });

    it.each([
      ['http://169.254.169.254/latest/meta-data', 'BLOCKED_ADDRESS'],
      ['https://localhost/v1', 'BLOCKED_ADDRESS'],
      ['https://[::1]:8080/v1', 'BLOCKED_ADDRESS'],
      ['https://metadata.google.internal/v1', 'BLOCKED_ADDRESS'],
      ['https://user:password@api.example.com/v1', 'CREDENTIALS_IN_URL'],
      ['ftp://api.example.com/v1', 'INVALID_URL'],
    ])('refuses %s to save, edit and check', async (baseUrl, code) => {
      const { api, alpha } = await userWithTwoProviders();
      for (const response of [await api.add({ baseUrl }), await api.edit(alpha.id, { baseUrl, apiKey: null })]) {
        expect(response.status).toBe(400);
        expect(response.body.code).toBe(code);
      }
      expect((await api.check({ baseUrl })).body).toMatchObject({ ok: false, reason: code.toLowerCase() });
      expect((await api.list()).body.providers).toHaveLength(2);
    });

    it('refuses a host whose DNS points to a private address, or that does not resolve', async () => {
      const user = await betaUser();
      setResolverForTests(async () => ['104.18.32.47', '192.168.1.20']);
      expect((await as(user.token).add({ baseUrl: 'https://llm.example.com/v1' })).body.code).toBe('BLOCKED_ADDRESS');
      setResolverForTests(async () => {
        throw new Error('ENOTFOUND');
      });
      expect((await as(user.token).add({ baseUrl: 'https://nowhere.example.com/v1' })).body.code).toBe('UNRESOLVABLE_HOST');
    });

    it('goes with the user', async () => {
      const { user } = await userWithTwoProviders();
      await request(app).delete(`${BASE_PATH}/users/${user.username}`).set('Authorization', `Bearer ${user.token}`).expect(200);
      expect(await UserAiModelsMongoose.countDocuments({ _userId: user.id })).toBe(0);
    });

    it('checks a connection with its own key: the models that chat, newest first', async () => {
      const { api, alpha } = await userWithTwoProviders();
      providerA.reply = () => ({
        status: 200,
        payload: {
          object: 'list',
          data: [
            { id: 'old-chat', created: 10 },
            { id: 'text-embedding-4', created: 40 },
            { id: 'new-chat', created: 30, supported_parameters: ['tools', 'reasoning'], reasoning: { supported_efforts: ['high', 'low'], mandatory: true } },
            { id: 'mid-chat', created: 20, supported_parameters: ['temperature'] },
          ],
        },
      });
      const response = await api.check({ providerId: alpha.id }).expect(200);
      expect(response.body).toEqual({
        ok: true,
        latencyMs: expect.any(Number),
        models: [{ id: 'new-chat', tools: true, reasoning: ['low', 'high'] }, { id: 'mid-chat', tools: false, reasoning: [] }, { id: 'old-chat' }],
      });
      expect(providerA.hits).toMatchObject([{ method: 'GET', url: '/v1/models', authorization: `Bearer ${KEY_A}` }]);
      // A draft is checked with the key typed.
      await api.check({ baseUrl: providerA.url, apiKey: KEY_B }).expect(200);
      expect(providerA.hits[1].authorization).toBe(`Bearer ${KEY_B}`);
    });

    it('says when there is no list, or the key is wrong', async () => {
      const api = as((await betaUser()).token);
      providerA.reply = () => ({ status: 404, payload: {} });
      expect((await api.check({ baseUrl: providerA.url })).body).toMatchObject({ ok: false, reason: 'no_model_list', message: expect.stringContaining('base URL') });
      providerA.reply = () => refuses(401, { message: 'bad key' });
      expect((await api.check({ baseUrl: providerA.url })).body).toEqual({ ok: false, reason: 'unauthorized', message: 'The provider rejected the API key.' });
    });
  });

  describe('the model of each feature', () => {
    it('gives each one its own provider, model and reasoning, and remembers them when it goes back to SPHERE’s', async () => {
      const { api, alpha, beta } = await userWithTwoProviders();
      await api.use(AMINT, alpha.id, 'openai/alpha-big', 'high').expect(200);
      const chosen = await api.use(ORBIT, beta.id, '$beta.1', 'low').expect(200);
      expect(chosen.body.features.map((feature: any) => feature.assignment)).toEqual([
        { own: true, providerId: beta.id, model: '$beta.1', reasoning: 'low' },
        { own: true, providerId: alpha.id, model: 'alpha-1', reasoning: 'default' },
        { own: true, providerId: alpha.id, model: 'openai/alpha-big', reasoning: 'high' },
      ]);
      // Each provider keeps at hand the models picked of it, the latest first.
      expect(chosen.body.providers.map((provider: any) => provider.models)).toEqual([['openai/alpha-big', 'alpha-1'], ['$beta.1']]);

      const back = await api.use(ORBIT).expect(200);
      expect(assignmentOf(back.body, ORBIT)).toEqual({ own: false, providerId: beta.id, model: '$beta.1', reasoning: 'low' });
      // Turned on again: the same provider brings its model and reasoning back.
      const again = await api.use(ORBIT, beta.id).expect(200);
      expect(assignmentOf(again.body, ORBIT)).toEqual({ own: true, providerId: beta.id, model: '$beta.1', reasoning: 'low' });
      // Another model of the user's keeps the reasoning they set for the feature.
      expect(assignmentOf((await api.use(ORBIT, alpha.id, 'alpha-1').expect(200)).body, ORBIT).reasoning).toBe('low');
    });

    it('keeps a few models of each provider at hand, always the ones in use', async () => {
      const { api, alpha } = await userWithTwoProviders();
      for (let index = 0; index < MAX_PICKED_MODELS; index++) await api.use(ORBIT, alpha.id, `m-${index}`).expect(200);
      const full = await api.list();
      expect(full.body.providers[0].models).toHaveLength(MAX_PICKED_MODELS);
      expect(full.body.providers[0].models[0]).toBe(`m-${MAX_PICKED_MODELS - 1}`);
      const cleared = await api.edit(alpha.id, { models: ['m-3'] }).expect(200);
      expect(cleared.body.providers[0].models).toEqual(['m-3', 'alpha-1', `m-${MAX_PICKED_MODELS - 1}`]);
    });

    it('validates what it is given', async () => {
      const { api, alpha } = await userWithTwoProviders();
      for (const [body, status, code] of [
        [{ feature: 'sphere/other', providerId: null }, 400, 'UNKNOWN_FEATURE'],
        [{ feature: ORBIT, providerId: 'nope', model: 'm' }, 404, 'PROVIDER_NOT_FOUND'],
        [{ feature: ORBIT, model: 'm' }, 404, 'PROVIDER_NOT_FOUND'],
        [{ feature: AMINT, providerId: alpha.id }, 400, 'INVALID_MODEL'],
        [{ feature: ORBIT, providerId: alpha.id, model: 'x'.repeat(201) }, 400, 'INVALID_MODEL'],
        [{ feature: ORBIT, providerId: alpha.id, model: 'm', reasoning: 'a lot' }, 400, 'INVALID_REASONING'],
      ] as const) {
        const { feature, providerId, model, reasoning } = body as { feature: string; providerId?: string; model?: string; reasoning?: string };
        const answered = await api.use(feature, providerId ?? (providerId === null ? null : 0), model, reasoning);
        expect(answered.status, code).toBe(status);
        expect(answered.body.code).toBe(code);
      }
      setResolverForTests(async () => ['160.79.104.10']);
      const claude = (await api.add({ name: 'Claude', baseUrl: 'https://api.anthropic.com/v1' }).expect(201)).body;
      expect(claude.providers[2].reasoning).toEqual(['none']);
      expect((await api.use(ORBIT, claude.providerId, 'claude', 'high')).body.code).toBe('INVALID_REASONING');
      // One kept from another provider that this one does not have is left out.
      await api.use(HARVEY, alpha.id, 'alpha-1', 'high').expect(200);
      expect(assignmentOf((await api.use(HARVEY, claude.providerId, 'claude').expect(200)).body, HARVEY).reasoning).toBe('default');
    });

    /** Answers as a model that does what it is asked. */
    const capable = (body: any) =>
      body.tools ? callsTool('report_status', { status: 'ok' }) : says(body.response_format ? '{"status":"ok"}' : 'OK');

    it('tries a model for a feature before it is used: what the feature needs, with the reasoning picked', async () => {
      const { api, alpha } = await userWithTwoProviders();
      providerA.reply = capable;
      const orbit = await api.test({ feature: ORBIT, providerId: alpha.id, model: 'draft', reasoning: 'high' }).expect(200);
      expect(orbit.body).toEqual({ ok: true, latencyMs: expect.any(Number), tools: true, json: true, reasoning: 'used' });
      expect(providerA.chats).toHaveLength(3);
      expect(providerA.chats.every(hit => hit.authorization === `Bearer ${KEY_A}` && hit.body.model === 'draft' && hit.body.reasoning_effort === 'high')).toBe(true);

      const harvey = await api.test({ feature: HARVEY, providerId: alpha.id, model: 'draft' }).expect(200);
      expect(harvey.body).toEqual({ ok: true, latencyMs: expect.any(Number), json: true });
      expect(assignmentOf((await api.list()).body, HARVEY).model).toBe('alpha-1');
    });

    it('tells what a model does not do, and works around what it can', async () => {
      const { api, alpha } = await userWithTwoProviders();
      const test = async (reasoning?: string) => (await api.test({ feature: ORBIT, providerId: alpha.id, model: 'draft', reasoning }).expect(200)).body;

      providerA.reply = body => (body.tools ? refuses(400, { message: '"gemma:2b" does not support tools' }) : capable(body));
      expect(await test()).toMatchObject({ ok: true, tools: false, json: true });
      providerA.reply = body => says(body.tools ? 'I would call report_status' : 'Sure! No JSON here');
      expect(await test()).toMatchObject({ ok: true, tools: false, json: false });

      // Without JSON mode, the prompt asks for JSON.
      providerA.reply = body => {
        if (body.response_format) return refuses(400, { message: "response_format: only 'json_schema' is supported" });
        return body.tools ? capable(body) : says('```json\n{"status": "ok"}\n```');
      };
      expect(await test()).toMatchObject({ ok: true, json: true });

      // A level the model does not take, and one it only takes without tools.
      providerA.reply = body =>
        body.reasoning_effort ? refuses(400, { message: "Unsupported value: 'max'", param: 'reasoning_effort' }) : capable(body);
      expect(await test('max')).toMatchObject({ ok: true, tools: true, reasoning: 'refused' });
      providerA.reply = body =>
        body.tools && body.reasoning_effort !== 'none' ? refuses(400, { message: 'Function tools with reasoning_effort are not supported' }) : capable(body);
      expect(await test('high')).toMatchObject({ ok: true, tools: true, reasoning: 'without_tools' });
    });

    it('says why a model failed when it is tried', async () => {
      const { api, alpha } = await userWithTwoProviders();
      providerA.reply = () => refuses(402, { message: 'Insufficient Balance for sk-user…1234' });
      expect((await api.test({ feature: AMINT, providerId: alpha.id, model: 'alpha-2' }).expect(200)).body).toEqual({
        ok: false,
        reason: 'no_credit',
        message: 'The provider says the account has no credit or quota left.',
      });
      expect(providerA.chats).toHaveLength(1);
    });
  });

  describe('sessions and the gateway, for features that run in other services', () => {
    it('sends each feature’s completions to its own provider and model, with its reasoning', async () => {
      const { user, api, alpha, beta } = await userWithTwoProviders();
      await api.use(AMINT, beta.id, 'beta-big', 'low').expect(200);
      const opened = await api.open([HARVEY, AMINT]).expect(200);
      expect(opened.headers['cache-control']).toContain('no-store');
      const { [HARVEY]: harvey, [AMINT]: amint } = opened.body.sessions;
      expect(harvey.token).toMatch(/^sph_ait_/);
      const minutesLeft = (session: any) => Math.round((Date.parse(session.expiresAt) - Date.now()) / 60_000);
      expect([minutesLeft(harvey), minutesLeft(amint)]).toEqual([15, 90]);

      const response = await gatewayCall(harvey.token).expect(200);
      expect(response.body.choices[0].message.content).toBe('From your model');
      expect(response.headers['cache-control']).toContain('no-store');
      // What the service asks for goes through, except the model, which is the user's.
      expect(providerA.chats).toMatchObject([{ authorization: `Bearer ${KEY_A}` }]);
      expect(providerA.chats[0].body).toEqual({
        model: 'alpha-1',
        stream: false,
        reasoning_effort: 'high',
        messages: [{ role: 'user', content: 'Question' }],
      });
      await gatewayCall(amint.token, {}, AMINT).expect(200);
      // The reasoning the user picked goes over the one the service asks for.
      expect(providerB.chats).toMatchObject([{ authorization: `Bearer ${KEY_B}`, body: { model: 'beta-big', reasoning_effort: 'low' } }]);

      // Work begun before a switch ends with the model it began with; what comes after, not.
      await api.use(HARVEY, beta.id, 'beta-1').expect(200);
      await api.edit(alpha.id, { name: 'Renamed' }).expect(200);
      await gatewayCall(harvey.token).expect(200);
      expect(providerA.chats).toHaveLength(2);
      await gatewayCall(await sessionToken(user.token)).expect(200);
      expect(providerB.chats.at(-1)!.body.model).toBe('beta-1');

      await api.use(HARVEY).expect(200);
      expect((await api.open([HARVEY]).expect(200)).body).toEqual({ sessions: { [HARVEY]: null } });
    });

    it('opens the gateway of its own feature and of no other', async () => {
      const { api, beta } = await userWithTwoProviders();
      await api.use(AMINT, beta.id, 'beta-1').expect(200);
      const { [HARVEY]: harvey, [AMINT]: amint } = (await api.open([HARVEY, AMINT]).expect(200)).body.sessions;
      for (const [token, feature] of [[harvey.token, AMINT], [amint.token, HARVEY], [harvey.token, ORBIT], [harvey.token, 'sphere/other']]) {
        const response = await gatewayCall(token, {}, feature);
        expect(response.status, feature).toBe(401);
        expect(response.body.error.code).toBe('invalid_token');
      }
      for (const path of [`${BASE_PATH}/users/me`, SETTINGS, `${BASE_PATH}/orbit/status`]) {
        expect((await request(app).get(path).set('Authorization', `Bearer ${harvey.token}`)).status).toBe(401);
      }
      expect(providerA.hits).toHaveLength(0);
      expect(providerB.hits).toHaveLength(0);

      // ORBIT runs in SPHERE itself, so there is no session to open for it.
      expect((await api.open([ORBIT])).body.code).toBe('NO_GATEWAY');
      expect((await api.open(['sphere/other'])).body.code).toBe('UNKNOWN_FEATURE');
      expect((await api.open([])).body.code).toBe('INVALID_FEATURES');
    });

    it('tells a service whether a session is still good, and a scope to cache under', async () => {
      const { api, alpha, beta } = await userWithTwoProviders();
      const describeSession = (token: string, feature = AMINT) =>
        request(app).get(`${BASE_PATH}/ai-gateway/${feature}/session`).set('Authorization', `Bearer ${token}`);
      const scopeWith = async (providerId: string, model: string, reasoning?: string) => {
        await api.use(AMINT, providerId, model, reasoning).expect(200);
        const { token } = (await api.open([AMINT]).expect(200)).body.sessions[AMINT];
        const { body } = await describeSession(token).expect(200);
        expect(body).toEqual({ feature: AMINT, scope: expect.stringMatching(/^[\w-]{22}$/), expiresAt: expect.any(String) });
        return body.scope;
      };
      const first = await scopeWith(alpha.id, 'm');
      expect(await scopeWith(alpha.id, 'm')).toBe(first);
      expect(new Set([first, await scopeWith(alpha.id, 'm', 'high'), await scopeWith(alpha.id, 'other'), await scopeWith(beta.id, 'm')]).size).toBe(4);
      await describeSession('sph_ait_nothing').expect(401);
      expect(providerA.hits).toHaveLength(0);
    });

    it('drops the reasoning a provider refuses, and leaves it out afterwards', async () => {
      const { user } = await userWithTwoProviders();
      const token = await sessionToken(user.token);
      providerA.reply = body =>
        'reasoning_effort' in body
          ? refuses(400, { message: 'reasoning_effort is not supported with this model', param: 'reasoning_effort' })
          : says('Fine');
      await gatewayCall(token).expect(200);
      await gatewayCall(token).expect(200);
      expect(providerA.chats.map(hit => hit.body.reasoning_effort)).toEqual(['high', undefined, undefined]);
    });

    it('reports a failing model by its name and in SPHERE’s words, and never tries another', async () => {
      const { user } = await userWithTwoProviders();
      const token = await sessionToken(user.token);
      for (const [status, reason, message] of [
        [401, 'unauthorized', 'Your model "Alpha · alpha-1" did not answer: the provider rejected the API key.'],
        [402, 'no_credit', 'Your model "Alpha · alpha-1" did not answer: the provider says the account has no credit or quota left.'],
        [429, 'rate_limited', undefined],
        [503, 'provider_error', undefined],
      ] as const) {
        providerA.reply = () => refuses(status, { message: 'internal detail from 10.0.0.3' }, status === 429 ? { 'retry-after': '7' } : {});
        const response = await gatewayCall(token);
        expect(response.status).toBe(424);
        expect(response.body.error).toMatchObject({ type: 'sphere_provider_error', code: `provider_${reason}` });
        expect(response.headers['retry-after']).toBe(status === 429 ? '7' : undefined);
        if (message) expect(response.body.error.message).toBe(message);
        expect(JSON.stringify(response.body)).not.toContain('10.0.0.3');
      }
      expect(providerA.chats).toHaveLength(4);
      expect(providerB.hits).toHaveLength(0);
    });

    it('refuses tokens that are missing, forged, stale, of a removed provider or of a user who turned beta off', async () => {
      const { user, api, alpha, beta } = await userWithTwoProviders();
      const token = await sessionToken(user.token);

      const missing = await request(app).post(gateway(HARVEY)).send({ messages: [{ role: 'user', content: 'Q' }] });
      expect(missing.status).toBe(401);
      expect(missing.body.error.code).toBe('invalid_token');
      const other = await betaUser();
      const claims = { userId: String(user.id), feature: HARVEY, providerId: alpha.id, revision: 1, model: 'alpha-1', reasoning: 'default' as const };
      for (const wrong of [
        user.token,
        `${token}x`,
        aiSessions.issue({ ...claims, revision: 9 }, 60).token,
        aiSessions.issue({ ...claims, userId: String(other.id) }, 60).token,
        aiSessions.issue(claims, -1).token,
      ]) {
        expect((await gatewayCall(wrong)).status).toBe(401);
      }

      // A new key or address ends the sessions issued before.
      await api.edit(alpha.id, { apiKey: 'sk-another-key-5555' }).expect(200);
      expect((await gatewayCall(token)).body.error.code).toBe('invalid_token');
      const fresh = await sessionToken(user.token);
      await api.remove(alpha.id).expect(200);
      expect((await gatewayCall(fresh)).status).toBe(401);

      await api.use(HARVEY, beta.id, 'beta-1').expect(200);
      const last = await sessionToken(user.token);
      await enableBeta(user.token, false).expect(200);
      expect((await gatewayCall(last)).status).toBe(401);
      expect(providerA.hits).toHaveLength(0);
      expect(providerB.hits).toHaveLength(0);
    });

    it('refuses streaming and empty conversations', async () => {
      const { user } = await userWithTwoProviders();
      const token = await sessionToken(user.token);
      expect((await gatewayCall(token, { stream: true })).status).toBe(400);
      expect((await gatewayCall(token, { messages: [] })).status).toBe(400);
      expect(providerA.hits).toHaveLength(0);
    });
  });

  describe('ORBIT', () => {
    const newConversation = async (token: string): Promise<string> =>
      (await request(app).post(CONVERSATIONS).set('Authorization', `Bearer ${token}`).expect(201)).body.id;
    const send = (token: string, conversationId: string, content: string) =>
      request(app).post(`${CONVERSATIONS}/${conversationId}/messages`).set('Authorization', `Bearer ${token}`).send({ content });
    const lastOf = (response: request.Response) => response.body.messages[response.body.messages.length - 1].content;

    it('answers with the model in use, its tools included, and with the next one after a switch', async () => {
      const { user, api, beta } = await userWithTwoProviders();
      const sphere = installFakeLlm([answer('From SPHERE')]);
      const conversation = await newConversation(user.token);

      providerA.reply = body =>
        body.messages.some((message: any) => message.role === 'tool') ? says('You have one organization') : callsTool('list_my_organizations');
      const first = await send(user.token, conversation, 'Which organizations do I have?').expect(201);
      expect(lastOf(first)).toBe('You have one organization');
      expect(providerA.chats).toHaveLength(2);
      expect(providerA.chats[0]).toMatchObject({ authorization: `Bearer ${KEY_A}`, body: { model: 'alpha-1', tool_choice: 'auto' } });
      const result = providerA.chats[1].body.messages.at(-1);
      expect(result).toMatchObject({ role: 'tool', tool_call_id: 'call_1' });
      expect(JSON.parse(result.content).organizations.length).toBeGreaterThan(0);

      // The same conversation goes on with another provider, then with SPHERE's.
      await api.use(ORBIT, beta.id, 'beta-1').expect(200);
      providerB.reply = () => says('Beta here');
      expect(lastOf(await send(user.token, conversation, 'And now?').expect(201))).toBe('Beta here');
      expect(providerB.chats[0]).toMatchObject({ authorization: `Bearer ${KEY_B}`, body: { model: 'beta-1' } });
      expect(providerB.chats[0].body.messages.filter((message: any) => message.role === 'user')).toHaveLength(2);
      expect(sphere.calls).toHaveLength(0);

      await api.use(ORBIT).expect(200);
      expect(lastOf(await send(user.token, conversation, 'And SPHERE?').expect(201))).toBe('From SPHERE');
      expect(sphere.calls).toHaveLength(1);
    });

    it('streams the answer of the user’s model as it is written', async () => {
      const { user } = await userWithTwoProviders();
      const conversation = await newConversation(user.token);
      providerA.reply = () => ({
        chunks: [{ choices: [{ delta: { content: 'Hello ' } }] }, { choices: [{ delta: { content: 'there' } }] }],
      });
      const response = await send(user.token, conversation, 'Hi').set('Accept', 'text/event-stream').expect(200);
      const events = parseSse(response.text);
      expect(events.filter(event => event.event === 'delta').map(event => event.data.text)).toEqual(['Hello ', 'there']);
      expect(events.at(-1)!.data.messages.at(-1).content).toBe('Hello there');
      expect(providerA.chats[0].body.stream).toBe(true);
    });

    it('says why the user’s model failed, in the chat and in the editor, without trying SPHERE’s', async () => {
      const { user } = await userWithTwoProviders();
      const sphere = installFakeLlm([answer('From SPHERE')]);
      const conversation = await newConversation(user.token);
      const message = 'Your model "Alpha · alpha-1" did not answer: the provider says the account has no credit or quota left.';
      providerA.reply = () => refuses(429, { message: 'You exceeded your current quota (org-secret)', code: 'insufficient_quota' });

      const whole = await send(user.token, conversation, 'Hi');
      expect(whole.status).toBe(424);
      expect(whole.body).toEqual({ error: message, code: 'AI_MODEL_FAILED', reason: 'no_credit' });

      const streamed = await send(user.token, conversation, 'Hi').set('Accept', 'text/event-stream').expect(200);
      expect(parseSse(streamed.text).at(-1)!.data).toMatchObject({ type: 'error', error: message, code: 'AI_MODEL_FAILED', reason: 'no_credit' });

      const editor = await request(app).post(EDITOR).set('Authorization', `Bearer ${user.token}`).send({ yaml: YAML, message: 'Hi' });
      expect(editor.status).toBe(424);
      expect(editor.body).toEqual({ error: message, code: 'AI_MODEL_FAILED', reason: 'no_credit' });

      expect(providerA.chats).toHaveLength(3);
      expect(providerB.hits).toHaveLength(0);
      expect(sphere.calls).toHaveLength(0);
      // The failed turn is taken back, so sending it again does not leave it twice.
      const shown = await request(app).get(`${CONVERSATIONS}/${conversation}`).set('Authorization', `Bearer ${user.token}`).expect(200);
      expect(shown.body.messages).toEqual([]);
    });

    it('explains that the chat needs a model that calls tools', async () => {
      const { user } = await userWithTwoProviders();
      providerA.reply = () => refuses(400, { message: 'registry.ollama.ai/library/gemma:2b does not support tools' });
      const response = await send(user.token, await newConversation(user.token), 'Hi');
      expect(response.status).toBe(424);
      expect(response.body.reason).toBe('tools_unsupported');
      expect(response.body.error).toContain('cannot call tools');
    });

    it('proposes changes in the editor with the user’s model, also without JSON mode', async () => {
      const { user } = await userWithTwoProviders();
      const reply = JSON.stringify({ reply: 'Done', patch: [{ op: 'replace', path: '/plans/BASIC/price', value: 7 }] });
      providerA.reply = body =>
        body.response_format ? refuses(400, { message: 'response_format json_object is not supported' }) : says('```json\n' + reply + '\n```');
      const response = await request(app).post(EDITOR).set('Authorization', `Bearer ${user.token}`).send({ yaml: YAML, message: 'BASIC at 7' }).expect(200);
      expect(response.body.reply).toBe('Done');
      expect(response.body.proposal.yaml).toContain('price: 7');
      expect(providerA.chats).toHaveLength(2);

      providerA.reply = () => says('I cannot write JSON');
      const useless = await request(app).post(EDITOR).set('Authorization', `Bearer ${user.token}`).send({ yaml: YAML, message: 'BASIC at 8' }).expect(200);
      expect(useless.body.proposal).toBeNull();
      expect(useless.body.notice).toContain('change the model');
    });

    it('does not count messages for the user’s model toward the hourly limit, only toward the one on bursts', async () => {
      const { user, api, alpha } = await userWithTwoProviders();
      const conversation = await newConversation(user.token);
      for (let sent = 0; sent < ORBIT_MESSAGES_PER_HOUR + 2; sent++) {
        await send(user.token, conversation, `Message ${sent}`).expect(201);
      }

      installFakeLlm(Array.from({ length: ORBIT_MESSAGES_PER_HOUR }, () => answer('From SPHERE')));
      await api.use(ORBIT).expect(200);
      for (let sent = 0; sent < ORBIT_MESSAGES_PER_HOUR; sent++) await send(user.token, conversation, 'Hi').expect(201);
      const refused = await send(user.token, conversation, 'One more');
      expect(refused.status).toBe(429);
      expect(refused.body.error).toContain(`limit of ${ORBIT_MESSAGES_PER_HOUR} messages per hour`);

      // The user's own model still answers, up to 30 messages in 10 minutes in all.
      await api.use(ORBIT, alpha.id).expect(200);
      for (let sent = 0; sent < 30 - 2 * ORBIT_MESSAGES_PER_HOUR - 2; sent++) await send(user.token, conversation, 'Go on').expect(201);
      const burst = await send(user.token, conversation, 'Too many');
      expect(burst.status).toBe(429);
      expect(burst.body.error).toContain('30 messages every 10 minutes');
    });

    it('is available with a model of the user’s where SPHERE has none, and not without', async () => {
      const { user, api } = await userWithTwoProviders();
      installFakeLlm([], false);
      const status = () => request(app).get(`${BASE_PATH}/orbit/status`).set('Authorization', `Bearer ${user.token}`).expect(200);
      expect((await status()).body).toEqual({ available: true });
      expect(lastOf(await send(user.token, await newConversation(user.token), 'Hi').expect(201))).toBe('From your model');

      await api.use(ORBIT).expect(200);
      expect((await status()).body).toEqual({ available: false });
    });

    it('goes back to SPHERE’s model when the user turns beta features off', async () => {
      const { user } = await userWithTwoProviders();
      const sphere = installFakeLlm([answer('From SPHERE')]);
      await enableBeta(user.token, false).expect(200);
      expect(lastOf(await send(user.token, await newConversation(user.token), 'Hi').expect(201))).toBe('From SPHERE');
      expect(sphere.calls).toHaveLength(1);
      expect(providerA.hits).toHaveLength(0);
    });

    it('reads an imported file with the model of the turn', async () => {
      const { user } = await userWithTwoProviders();
      const sphere = installFakeLlm([]);
      const conversation = await newConversation(user.token);
      providerA.reply = body => {
        if (body.response_format) {
          return says(JSON.stringify({ structure: 'levels', hasHeader: true, levelColumns: [0], defaultRole: 'MEMBER' }));
        }
        if (body.messages.some((message: any) => message.role === 'tool')) return says('Read');
        const attachmentId = /attachmentId "([^"]+)"/.exec(body.messages[0].content)![1];
        return callsTool('import_attachment', { attachmentId });
      };
      await request(app)
        .post(`${CONVERSATIONS}/${conversation}/messages`)
        .set('Authorization', `Bearer ${user.token}`)
        .send({ content: 'Import it', attachment: { filename: 'orgs.csv', content: 'name,city\nOne,A\nTwo,B\n' } })
        .expect(201);
      expect(providerA.chats.some(hit => hit.body.response_format)).toBe(true);
      expect(sphere.calls).toHaveLength(0);
    });

    it('uses its own model and reasoning in every part, whatever HARVEY and A-MINT use', async () => {
      const { user, api, alpha, beta } = await userWithTwoProviders();
      await api.use(ORBIT, beta.id, 'beta-1', 'low').expect(200);
      await api.use(HARVEY).expect(200);
      await api.use(AMINT, alpha.id, 'alpha-big', 'max').expect(200);
      providerB.reply = body => says(body.response_format ? JSON.stringify({ reply: 'Done', patch: [] }) : 'Hi');
      await send(user.token, await newConversation(user.token), 'Hi').expect(201);
      await request(app).post(EDITOR).set('Authorization', `Bearer ${user.token}`).send({ yaml: YAML, message: 'Hi' }).expect(200);
      expect(providerB.chats.map(hit => [hit.body.model, hit.body.reasoning_effort])).toEqual([['beta-1', 'low'], ['beta-1', 'low']]);
      expect(providerA.hits).toHaveLength(0);
    });

    it('tells which model each feature uses and changes it in a plan, never a key', async () => {
      const { user, api, beta } = await userWithTwoProviders();
      const conversation = await newConversation(user.token);
      const results: any[] = [];
      const plan = {
        summary: 'Change the models',
        aiModels: [
          { feature: 'A-MINT', provider: 'beta', model: 'beta-big', reasoning: 'high' },
          { feature: 'sphere/harvey', provider: 'SPHERE' },
          { feature: 'ORBIT', provider: 'Alpha', model: 'alpha-1' },
        ],
      };
      providerA.reply = body => {
        const tools = body.messages.filter((message: any) => message.role === 'tool');
        results.splice(0, results.length, ...tools.map((message: any) => JSON.parse(message.content)));
        if (tools.length === 0) return callsTool('get_ai_models');
        return tools.length === 1 ? callsTool('propose_plan', plan, 'call_2') : says('Review the plan');
      };
      const response = await send(user.token, conversation, 'A-MINT with beta-big').expect(201);
      expect(providerA.chats[0].body.messages[0].content).toContain('never ask for a key');

      const [models, proposed] = results;
      expect(models.features.map((feature: any) => [feature.name, feature.uses, feature.limitWithSphereModel])).toEqual([
        ['ORBIT', 'Alpha · alpha-1', `${ORBIT_MESSAGES_PER_HOUR} messages an hour`],
        ['HARVEY', 'Alpha · alpha-1', 'No set limit.'],
        ['A-MINT', "SPHERE's model", 'No set limit.'],
      ]);
      expect(models.providers).toMatchObject([{ name: 'Alpha', models: ['alpha-1'] }, { name: 'Beta', models: [] }]);
      expect(JSON.stringify(models)).not.toMatch(/1234|9876|apiKey/);
      expect(proposed.ok).toBe(true);

      const waiting = response.body.plan;
      expect(waiting.steps.map((step: any) => step.description)).toEqual([
        "A-MINT: use Beta · beta-big (high reasoning) instead of SPHERE's model",
        "HARVEY: use SPHERE's model instead of Alpha · alpha-1",
      ]);
      expect(waiting.warnings).toEqual([
        expect.stringContaining('Beta · beta-big has not been used before'),
        'ORBIT already uses Alpha · alpha-1; left out.',
      ]);
      expect(assignmentOf((await api.list()).body, AMINT)).toBeNull();

      await request(app).post(`${BASE_PATH}/orbit/plans/${waiting.id}/confirm`).set('Authorization', `Bearer ${user.token}`).send({}).expect(200);
      const after = (await api.list()).body;
      expect(assignmentOf(after, AMINT)).toEqual({ own: true, providerId: beta.id, model: 'beta-big', reasoning: 'high' });
      expect(assignmentOf(after, HARVEY).own).toBe(false);
    });

    it('explains what a plan cannot do with the models', async () => {
      const { user } = await userWithTwoProviders();
      const planner = container.resolve('orbitPlanService');
      const propose = (aiModels: unknown[], betaFeatures = true) =>
        planner.build({ id: String(user.id), username: user.username, role: 'USER', betaFeatures }, { summary: 's', aiModels }, []);
      for (const [items, error] of [
        [[{ feature: 'ZEUS', provider: 'Alpha', model: 'm' }], 'not a feature with a model'],
        [[{ feature: 'ORBIT', provider: 'Gamma', model: 'm' }], 'They have: Alpha, Beta'],
        [[{ feature: 'ORBIT', provider: 'Beta' }], 'Say which model of Beta'],
        [[{ feature: 'ORBIT', provider: 'Alpha', model: 'm', reasoning: 'huge' }], 'is one of: default, none'],
        [[{ feature: 'ORBIT', provider: 'SPHERE' }, { feature: 'orbit', provider: 'SPHERE' }], 'more than once'],
      ] as const) {
        const built = await propose([...items]);
        expect(built.ok, error).toBe(false);
        expect(built.errors.join(' ')).toContain(error);
      }
      expect((await propose([{ feature: 'ORBIT', provider: 'SPHERE' }], false)).errors[0]).toContain('beta features');
    });

    it('does the same from the MCP server, only with beta features', async () => {
      const { user, api, beta } = await userWithTwoProviders();
      const key = await request(app)
        .post(`${BASE_PATH}/users/${user.username}/api-keys`)
        .auth(user.token, { type: 'bearer' })
        .send({ name: 'all', scopes: [{ organizationId: user.organizationId, scope: 'ALL' }] })
        .expect(201);
      const mcp = async (method: string, params: object = {}) =>
        (
          await request(app)
            .post(`${BASE_PATH}/orbit/mcp`)
            .set('x-api-key', key.body.plainKey)
            .set('Accept', 'application/json, text/event-stream')
            .send({ jsonrpc: '2.0', id: 1, method, params })
            .expect(200)
        ).body.result;
      const call = async (name: string, args: object = {}) =>
        JSON.parse((await mcp('tools/call', { name, arguments: args })).content[0].text);
      const tools = async () => (await mcp('tools/list')).tools;

      const listed = await tools();
      expect(listed.map((tool: any) => tool.name)).toContain('get_ai_models');
      expect(listed.find((tool: any) => tool.name === 'propose_plan').inputSchema.properties).toHaveProperty('aiModels');
      expect((await call('get_ai_models')).features[0].uses).toBe('Alpha · alpha-1');
      const proposed = await call('propose_plan', { summary: 's', aiModels: [{ feature: 'ORBIT', provider: 'Beta', model: 'beta-1' }] });
      await call('confirm_plan', { planId: proposed.plan.id });
      expect(assignmentOf((await api.list()).body, ORBIT)).toMatchObject({ own: true, providerId: beta.id, model: 'beta-1' });

      await enableBeta(user.token, false).expect(200);
      const without = await tools();
      expect(without.map((tool: any) => tool.name)).not.toContain('get_ai_models');
      expect(without.find((tool: any) => tool.name === 'propose_plan').inputSchema.properties).not.toHaveProperty('aiModels');
      expect(await call('get_ai_models')).toMatchObject({ ok: false });
    });
  });
});
