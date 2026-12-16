import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import request from 'supertest';
import { retrievePricingFromText } from 'pricing4ts/server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { shutdownApp, TestApp } from './utils/testApp';
import { BASE_PATH } from './utils/config/variables';
import testContainer from './utils/config/testContainer';
import { createAndLoginUser, deleteTestUser } from './utils/users/userTestUtils';
import { cleanupOrganization } from './utils/organizations/organizationTestUtils';
import { createPricingForOrganization } from './utils/pricings/pricingTestUtils';
import { randomSuffix } from './utils/helpers';
import {
  answer,
  cleanupOrbitData,
  installFakeLlm,
  parseSse,
  restoreLlm,
  toolCall,
  toolResultsIn,
} from './utils/orbit/orbitTestUtils';
import { ORBIT_MESSAGES_PER_HOUR } from '../main/services/orbit/OrbitService';
import PricingMongoose from '../main/repositories/mongoose/models/PricingMongoose';
import type { LlmChatRequest } from '../main/services/orbit/OrbitLlmClient';

dotenv.config();

/** Two plans: the method recommends three or four, so a review leaves a tip. */
const PRICING = `saasName: Petclinic
syntaxVersion: "3.1"
version: "1.0"
createdAt: "2025-09-19"
currency: EUR
features:
  pets:
    description: Pets
    valueType: BOOLEAN
    defaultValue: true
    type: DOMAIN
  calendar:
    description: Calendar
    valueType: BOOLEAN
    defaultValue: false
    type: INFORMATION
plans:
  BASIC:
    price: 0.0
    features: null
  GOLD:
    price: 10.0
    features:
      calendar:
        value: true
`;

/** CCSIM's pricing as the paper designed it, as ORBIT's model would describe it. */
const CCSIM_DESIGN = {
  saasName: 'CCSIM',
  currency: 'EUR',
  annualDiscount: 0.2,
  features: [
    { name: 'iotSimulation', description: 'Simulate IoT environments in the computing continuum' },
    { name: 'qosTests', description: 'Latency and response time tests' },
    { name: 'logExtraction', description: 'Raw logs of each simulation' },
    { name: 'basicLogFiltering', description: 'Filter logs by keyword' },
    { name: 'cicdIntegration', description: 'Run simulations from CI/CD pipelines', type: 'INTEGRATION' },
    { name: 'advancedLogFiltering', description: 'Advanced log analysis' },
    { name: 'mobileSimulation', description: 'Mobile devices and UI tests' },
    { name: 'emailSupport', description: 'Support by email', type: 'SUPPORT' },
  ],
  usageLimits: [
    { name: 'simulationsPerMonth', description: 'Simulations', unit: 'simulation', perMonth: true, linkedFeature: 'iotSimulation' },
    { name: 'projects', description: 'Projects', unit: 'project', linkedFeature: 'iotSimulation' },
    { name: 'parallelSimulations', description: 'Parallel simulations', unit: 'simulation', linkedFeature: 'iotSimulation' },
  ],
  plans: [
    { name: 'BASIC', price: 99, unit: 'month', features: ['iotSimulation', 'qosTests', 'logExtraction', 'emailSupport'], usageLimits: { simulationsPerMonth: 15, projects: 10, parallelSimulations: 1 } },
    { name: 'PRO', price: 239, unit: 'month', features: ['iotSimulation', 'qosTests', 'logExtraction', 'basicLogFiltering', 'cicdIntegration', 'emailSupport'], usageLimits: { simulationsPerMonth: 25, projects: 30, parallelSimulations: 1 } },
    { name: 'ENTERPRISE', price: 469, unit: 'month', features: ['iotSimulation', 'qosTests', 'logExtraction', 'basicLogFiltering', 'cicdIntegration', 'advancedLogFiltering', 'emailSupport'], usageLimits: { simulationsPerMonth: 40, projects: 50, parallelSimulations: 3 } },
  ],
  addOns: [
    { name: 'mobileSimulation', price: 49, unit: 'month', features: ['mobileSimulation'] },
    { name: 'extraProject', price: 3, unit: 'month', usageLimitsExtensions: { projects: 1 } },
  ],
};

const PETCLINIC = fs.readFileSync(path.resolve(process.cwd(), 'public', 'static', 'pricings', 'templates', 'petclinic.yml'), 'utf8');

/** The model's answer as the editor asks for it: one JSON object. */
const json = (value: Record<string, unknown>) => answer(JSON.stringify(value));
const textOf = (call: LlmChatRequest) => call.messages.map(message => message.content ?? '').join('\n');
const toolNames = (call: LlmChatRequest) => (call.tools ?? []).map(tool => tool.function.name);

describe('ORBIT pricing suggestions (beta) API integration', () => {
  let app: TestApp;
  const usersToDelete: Set<string> = testContainer.resolve('usersToDelete');
  const orgsToDelete: Set<string> = testContainer.resolve('orgsToDelete');
  const pricingsToDelete: Set<string> = testContainer.resolve('pricingsToDelete');
  const orbitUserIds = new Set<string>();

  beforeAll(async () => {
    app = testContainer.resolve('app');
    process.env.ORBIT_MAX_MESSAGES_PER_MINUTE = '1000';
  });

  afterEach(async () => {
    restoreLlm();
    delete process.env.ORBIT_SUGGESTION_REASONING_EFFORT;
    delete process.env.ORBIT_SUGGESTION_MAX_OUTPUT_TOKENS;
    await cleanupOrbitData([...orbitUserIds]);
    orbitUserIds.clear();
    for (const pricingId of pricingsToDelete) await PricingMongoose.deleteOne({ _id: pricingId });
    pricingsToDelete.clear();
    for (const username of usersToDelete) await deleteTestUser(username);
    usersToDelete.clear();
    for (const orgId of orgsToDelete) await cleanupOrganization(orgId);
    orgsToDelete.clear();
  });

  afterAll(async () => {
    await shutdownApp();
  });

  const setBeta = async (token: string, enabled: boolean) => {
    const response = await request(app)
      .put(`${BASE_PATH}/users/me/settings/beta-features`)
      .set('Authorization', `Bearer ${token}`)
      .send({ enabled });
    expect(response.status).toBe(200);
  };

  const newUser = async (beta = true) => {
    const { user, organizationId } = await createAndLoginUser('USER', `orbit_suggest_${randomSuffix()}`);
    orbitUserIds.add(user.id);
    orgsToDelete.add(organizationId);
    if (beta) await setBeta(user.token, true);
    return { user, organizationId };
  };

  // =========================================================================
  // The editor
  // =========================================================================
  describe('in the editor', () => {
    const suggestPath = `${BASE_PATH}/orbit/editor/suggestions`;
    const suggest = (token: string, body: Record<string, unknown>) =>
      request(app).post(suggestPath).set('Authorization', `Bearer ${token}`).send(body);

    it('answers 401 without a session, 403 without beta features, and only takes a web session', async () => {
      const body = { basis: 'scratch', description: 'A simulator' };
      expect((await request(app).post(suggestPath).send(body)).status).toBe(401);
      const { user: plain } = await newUser(false);
      expect((await suggest(plain.token, body)).status).toBe(403);

      const { user, organizationId } = await newUser();
      const created = await request(app)
        .post(`${BASE_PATH}/users/${user.username}/api-keys`)
        .set('Authorization', `Bearer ${user.token}`)
        .send({ name: 'Editor', scopes: [{ organizationId, scope: 'ALL' }] });
      expect(created.status).toBe(201);
      const fake = installFakeLlm([]);
      const withKey = await request(app).post(suggestPath).set('x-api-key', created.body.plainKey).send(body);
      expect(withKey.status).toBe(401);
      expect(fake.calls).toHaveLength(0);
    });

    it('checks the form before calling the model', async () => {
      const { user } = await newUser();
      const fake = installFakeLlm([]);
      expect((await suggest(user.token, { basis: 'later', description: 'A simulator' })).status).toBe(422);
      expect((await suggest(user.token, { basis: 'scratch', description: '  ' })).status).toBe(422);
      expect((await suggest(user.token, { basis: 'scratch', description: 'x'.repeat(4001) })).status).toBe(422);
      expect((await suggest(user.token, { basis: 'scratch', description: 'A simulator', strategy: 'cheap' })).status).toBe(422);
      expect((await suggest(user.token, { basis: 'scratch', description: 'A simulator', costs: 'x'.repeat(501) })).status).toBe(422);
      expect((await suggest(user.token, { basis: 'document', description: 'A simulator' })).status).toBe(422);
      const broken = await suggest(user.token, { basis: 'document', yaml: 'plans: [BASIC', description: 'A simulator' });
      expect(broken.status).toBe(422);
      expect(broken.body.error).toMatch(/not valid YAML/);
      expect(fake.calls).toHaveLength(0);
    });

    it('designs a pricing from scratch, writes it as Pricing2Yaml and reviews it with the method', async () => {
      const { user } = await newUser();
      const fake = installFakeLlm([json({ reply: 'Three plans and two add-ons.', design: CCSIM_DESIGN })]);
      const response = await suggest(user.token, {
        basis: 'scratch',
        yaml: 'saasName: Draft\r\n',
        description: 'A computing continuum simulator: IoT simulation, QoS tests, logs, CI/CD. No phone support.',
        strategy: 'demand-driven',
        costs: 'A heavy user costs us about 60 € a month',
      });
      expect(response.status).toBe(200);
      expect(response.body.reply).toBe('Three plans and two add-ons.');
      expect(response.body.notice).toBeNull();

      // Written with the editor's own line endings, and valid for pricing4ts.
      const yaml: string = response.body.proposal.yaml;
      expect(yaml).toContain('\r\n');
      const pricing: any = retrievePricingFromText(yaml.replace(/\r\n/g, '\n'));
      expect(Object.keys(pricing.plans)).toEqual(['BASIC', 'PRO', 'ENTERPRISE']);
      expect(pricing.billing).toEqual({ monthly: 1, annual: 0.8 });
      expect(pricing.features.iotSimulation.defaultValue).toBe(false);
      expect(pricing.plans.BASIC.features.iotSimulation.value).toBe(true);
      expect(pricing.features.cicdIntegration.integrationType).toBe('API');
      expect(pricing.addOns.extraProject.usageLimitsExtensions.projects.value).toBe(1);

      expect(response.body.review.before).toBeNull();
      const after = response.body.review.after;
      expect(after.plans.map((plan: any) => plan.name)).toEqual(['BASIC', 'PRO', 'ENTERPRISE']);
      expect(after.commonFeatures).toEqual(expect.arrayContaining(['iotSimulation', 'emailSupport']));
      expect(after.keyFeatures).toEqual(expect.arrayContaining([{ feature: 'cicdIntegration', from: 'PRO' }]));
      expect(after.checks.every((check: any) => check.status === 'pass')).toBe(true);
      expect(after.configurationSpace).toEqual({ size: 12, exact: true });

      // One call, with the method in the fixed prompt and the form after it.
      expect(fake.calls).toHaveLength(1);
      const [call] = fake.calls;
      expect(call.tools).toBeUndefined();
      expect(call.json).toBe(true);
      expect(call.messages.map(message => message.role)).toEqual(['system', 'user']);
      expect(call.messages[0].content).toContain('SaaS prification');
      expect(call.messages[0].content).toContain('"design"');
      expect(call.messages[1].content).toContain('No phone support');
      expect(call.messages[1].content).toContain('demand-driven');
      expect(call.messages[1].content).toContain('60 € a month');
      expect(call.reasoningEffort).toBe('medium');
      expect(call.maxOutputTokens).toBe(6000);
      expect(call.cacheKey).toMatch(/^orbit-suggest-[0-9a-f]{16}$/);
    });

    it('takes the reasoning effort and output tokens of suggestions from the environment', async () => {
      process.env.ORBIT_SUGGESTION_REASONING_EFFORT = 'default';
      process.env.ORBIT_SUGGESTION_MAX_OUTPUT_TOKENS = '9000';
      const { user } = await newUser();
      const fake = installFakeLlm([json({ reply: 'Nothing to design.' })]);
      const response = await suggest(user.token, { basis: 'scratch', description: 'A simulator' });
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ proposal: null, review: { before: null, after: null } });
      expect(fake.calls[0].reasoningEffort).toBeUndefined();
      expect(fake.calls[0].maxOutputTokens).toBe(9000);
    });

    it('sends a design that cannot be written back once, with what is wrong', async () => {
      const { user } = await newUser();
      const broken = { ...CCSIM_DESIGN, plans: [{ ...CCSIM_DESIGN.plans[0], features: ['iotSimulation', 'phoneSupport'] }] };
      const fake = installFakeLlm([json({ reply: 'Draft', design: broken }), json({ reply: 'Fixed', design: CCSIM_DESIGN })]);
      const response = await suggest(user.token, { basis: 'scratch', description: 'A simulator' });
      expect(response.status).toBe(200);
      expect(fake.calls).toHaveLength(2);
      expect(fake.calls[1].messages.at(-1)?.content).toMatch(/"phoneSupport", which is not one of the features/);
      expect(response.body.reply).toBe('Fixed');
      expect(response.body.proposal).not.toBeNull();
    });

    it('tells the model where its JSON broke when it asks again', async () => {
      const { user } = await newUser();
      // A raw line break inside a string: the slip a model makes when its reply has paragraphs.
      const fake = installFakeLlm([answer('{"reply": "Line one\nline two", "design": null}'), json({ reply: 'Fixed', design: CCSIM_DESIGN })]);
      const response = await suggest(user.token, { basis: 'scratch', description: 'A simulator' });
      expect(response.status).toBe(200);
      const retry = String(fake.calls[1].messages.at(-1)?.content);
      expect(retry).toMatch(/not a single JSON object/);
      expect(retry).toMatch(/Escape line breaks and quotes inside strings/);
      expect(response.body.proposal).not.toBeNull();
    });

    it('proposes nothing when the retry fails too, and says why', async () => {
      const { user } = await newUser();
      installFakeLlm([json({ reply: 'Draft', design: { features: [] } }), answer('not json')]);
      const response = await suggest(user.token, { basis: 'scratch', description: 'A simulator' });
      expect(response.status).toBe(200);
      expect(response.body.proposal).toBeNull();
      expect(response.body.notice).toMatch(/nothing is proposed/);
      expect(response.body.review).toEqual({ before: null, after: null });
    });

    it('suggests changes to the pricing in the editor as a patch, with its review before and after', async () => {
      const { user } = await newUser();
      const fake = installFakeLlm([
        json({
          reply: 'Add a PLATINUM plan so there are three tiers.',
          patch: [
            { op: 'copy', from: '/plans/GOLD', path: '/plans/PLATINUM' },
            { op: 'replace', path: '/plans/PLATINUM/price', value: 20 },
            { op: 'add', path: '/features/vetSelection', value: { description: 'Choose the vet', valueType: 'BOOLEAN', defaultValue: false, type: 'DOMAIN' } },
            { op: 'add', path: '/plans/PLATINUM/features/vetSelection', value: { value: true } },
          ],
        }),
      ]);
      const response = await suggest(user.token, { basis: 'document', yaml: PRICING, description: 'A pet clinic app' });
      expect(response.status).toBe(200);

      const before = response.body.review.before;
      expect(before.checks.find((check: any) => check.id === 'plan-structure')).toMatchObject({ status: 'tip' });
      const after = response.body.review.after;
      expect(after.plans.map((plan: any) => plan.name)).toEqual(['BASIC', 'GOLD', 'PLATINUM']);
      expect(after.checks.find((check: any) => check.id === 'plan-structure')).toMatchObject({ status: 'pass' });
      expect(after.checks.find((check: any) => check.id === 'tier-value')).toMatchObject({ status: 'pass' });

      // The document goes with SPHERE's review of it, after the fixed prompt.
      const [call] = fake.calls;
      expect(call.messages.map(message => message.role)).toEqual(['system', 'user', 'user']);
      expect(call.messages[0].content).toContain('SaaS prification');
      expect(call.messages[0].content).toContain('"patch"');
      // Annual billing as Pricing2Yaml 3.1 writes it, not the per-plan prices of older syntaxes.
      expect(call.messages[0].content).toContain('"path":"/billing"');
      expect(call.messages[1].content).toContain(PRICING.trim());
      expect(call.messages[1].content).toContain("SPHERE's review of it with the method");
      expect(call.messages[1].content).toContain('2 plans: 3 to 4 give a balanced range');
      expect(textOf(call)).toContain('A pet clinic app');
      expect(response.body.proposal.yaml).toContain('PLATINUM:');
    });

    it('counts toward the hourly allowance shared with the chat, and gives back a suggestion that failed', async () => {
      const { user } = await newUser();
      installFakeLlm([
        () => {
          throw new Error('ORBIT UNAVAILABLE: The language model returned an error (boom)');
        },
        ...Array.from({ length: ORBIT_MESSAGES_PER_HOUR }, () => json({ reply: 'Ok', patch: [] })),
      ]);
      const body = { basis: 'document', yaml: PRICING, description: 'A pet clinic app' };
      expect((await suggest(user.token, body)).status).toBe(503);
      for (let index = 0; index < ORBIT_MESSAGES_PER_HOUR; index++) {
        expect((await suggest(user.token, body)).status).toBe(200);
      }
      const refused = await suggest(user.token, body);
      expect(refused.status).toBe(429);
      expect(refused.body.error).toContain(`limit of ${ORBIT_MESSAGES_PER_HOUR} messages per hour`);
    });
  });

  // =========================================================================
  // The chat
  // =========================================================================
  describe('in the chat', () => {
    const startConversation = async (token: string): Promise<string> => {
      const response = await request(app).post(`${BASE_PATH}/orbit/conversations`).set('Authorization', `Bearer ${token}`);
      expect(response.status).toBe(201);
      return response.body.id;
    };
    const sendMessage = (token: string, conversationId: string, body: Record<string, unknown>) =>
      request(app).post(`${BASE_PATH}/orbit/conversations/${conversationId}/messages`).set('Authorization', `Bearer ${token}`).send(body);

    it('only offers review_pricing_design, and pricing advice, to users with beta features', async () => {
      const { user } = await newUser(false);
      const fake = installFakeLlm([answer('Hello'), answer('Hello again')]);
      const conversationId = await startConversation(user.token);
      expect((await sendMessage(user.token, conversationId, { content: 'Hi' })).status).toBe(201);
      expect(toolNames(fake.calls[0])).not.toContain('review_pricing_design');
      expect(fake.calls[0].messages[0].content).toContain('how to price a product (that is HARVEY');
      expect(fake.calls[0].messages[0].content).not.toContain('Pricing design (beta)');

      await setBeta(user.token, true);
      expect((await sendMessage(user.token, conversationId, { content: 'Hi again' })).status).toBe(201);
      expect(toolNames(fake.calls[1])).toContain('review_pricing_design');
      expect(fake.calls[1].messages[0].content).toContain('Pricing design (beta)');
      expect(fake.calls[1].messages[0].content).not.toContain('how to price a product');
    });

    it('reviews a pricing of SPHERE the user can read, and gives only the method without one', async () => {
      const { user, organizationId } = await newUser();
      const { serviceName, version } = await createPricingForOrganization({ organizationId });
      const fake = installFakeLlm([
        toolCall('review_pricing_design', { organizationId, pricing: serviceName }),
        toolCall('review_pricing_design', {}),
        answer('Here is what I suggest.'),
      ]);
      const conversationId = await startConversation(user.token);
      const response = await sendMessage(user.token, conversationId, { content: 'How should my pricing be?' });
      expect(response.status).toBe(201);

      const [reviewed, method] = toolResultsIn(fake.calls[2]);
      expect(reviewed.ok).toBe(true);
      expect(reviewed.pricing).toEqual({ name: serviceName, version });
      expect(reviewed.method).toContain('SaaS prification');
      expect(reviewed.review.plans.map((plan: any) => plan.name)).toEqual(['BASIC', 'GOLD', 'PLATINUM']);
      // The template's smartClinicReports depends on an add-on only PLATINUM offers.
      expect(reviewed.review.checks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ title: 'Every add-on can be part of a valid subscription', status: 'warn' }),
        ])
      );
      expect(method).toMatchObject({ ok: true });
      expect(method.method).toContain('SaaS prification');
      expect(method.review).toBeUndefined();
    });

    it('reviews an attached YAML, and treats a pricing the user cannot read as missing', async () => {
      const { user } = await newUser();
      const { organizationId: otherOrganization } = await newUser();
      const { serviceName } = await createPricingForOrganization({ organizationId: otherOrganization, isPrivate: true });
      const fake = installFakeLlm([
        (request: LlmChatRequest) => {
          const attachmentId = /attachmentId "([^"]+)"/.exec(String(request.messages[0].content))![1];
          return toolCall('review_pricing_design', { attachmentId });
        },
        toolCall('review_pricing_design', { organizationId: otherOrganization, pricing: serviceName }),
        toolCall('review_pricing_design', { yaml: 'plans: [' }),
        answer('Done.'),
      ]);
      const conversationId = await startConversation(user.token);
      const response = await sendMessage(user.token, conversationId, {
        content: 'Review my draft',
        attachment: { filename: 'draft.yml', content: PRICING },
      });
      expect(response.status).toBe(201);
      const [attached, hidden, broken] = toolResultsIn(fake.calls[3]);
      expect(attached.ok).toBe(true);
      expect(attached.review.plans.map((plan: any) => plan.name)).toEqual(['BASIC', 'GOLD']);
      expect(hidden).toMatchObject({ ok: false });
      expect(hidden.error).toMatch(/NOT FOUND/);
      expect(broken.ok).toBe(false);
      expect(broken.error).toMatch(/does not pass SPHERE's validation/);
    });

    it('refuses the tool to a user without beta features, even when the model calls it', async () => {
      const { user } = await newUser(false);
      const fake = installFakeLlm([toolCall('review_pricing_design', {}), answer('Sorry.')]);
      const conversationId = await startConversation(user.token);
      expect((await sendMessage(user.token, conversationId, { content: 'Suggest a pricing' })).status).toBe(201);
      expect(toolResultsIn(fake.calls[1])[0]).toEqual({ ok: false, error: 'Unknown tool "review_pricing_design".' });
    });
  });

  // =========================================================================
  // The MCP server
  // =========================================================================
  describe('through MCP', () => {
    let nextId = 1;
    const mcp = async (key: string, method: string, params: Record<string, unknown> = {}) => {
      const response = await request(app)
        .post(`${BASE_PATH}/orbit/mcp`)
        .set('x-api-key', key)
        .set('Accept', 'application/json, text/event-stream')
        .send({ jsonrpc: '2.0', id: nextId++, method, params });
      if (String(response.headers['content-type']).includes('text/event-stream')) response.body = parseSse(response.text).at(-1)?.data;
      return response;
    };
    const callTool = async (key: string, name: string, args: Record<string, unknown> = {}) => {
      const response = await mcp(key, 'tools/call', { name, arguments: args });
      expect(response.status).toBe(200);
      return JSON.parse(response.body.result.content[0].text);
    };
    const newKey = async (user: { username: string; token: string }, organizationId: string) => {
      const response = await request(app)
        .post(`${BASE_PATH}/users/${user.username}/api-keys`)
        .set('Authorization', `Bearer ${user.token}`)
        .send({ name: 'Claude', scopes: [{ organizationId, scope: 'VIEW' }] });
      expect(response.status).toBe(201);
      return response.body.plainKey as string;
    };

    it('lists review_pricing_design only with beta features, and reviews without calling a model', async () => {
      const { user, organizationId } = await newUser(false);
      const key = await newKey(user, organizationId);
      const fake = installFakeLlm([]);

      const before = await mcp(key, 'tools/list');
      expect(before.body.result.tools.map((tool: any) => tool.name)).not.toContain('review_pricing_design');
      expect(await callTool(key, 'review_pricing_design', { yaml: PETCLINIC })).toMatchObject({ ok: false });

      await setBeta(user.token, true);
      const initialized = await mcp(key, 'initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'test-client', version: '1.0.0' },
      });
      expect(initialized.status, JSON.stringify(initialized.body)).toBe(200);
      expect(initialized.body.result.instructions).toContain('Pricing design (beta)');
      const listed = await mcp(key, 'tools/list');
      const tool = listed.body.result.tools.find((item: any) => item.name === 'review_pricing_design');
      expect(tool.annotations).toEqual({ readOnlyHint: true });

      const reviewed = await callTool(key, 'review_pricing_design', { yaml: PETCLINIC });
      expect(reviewed.ok).toBe(true);
      expect(reviewed.review.configurationSpace.exact).toBe(true);
      expect(reviewed.review.checks.find((check: any) => check.title === 'Monthly and discounted annual billing').status).toBe('tip');
      expect((await callTool(key, 'review_pricing_design', {})).method).toContain('SaaS prification');
      // A VIEW key reads pricings of its organization like any read tool.
      const { serviceName } = await createPricingForOrganization({ organizationId });
      expect((await callTool(key, 'review_pricing_design', { organizationId, pricing: serviceName })).pricing.name).toBe(serviceName);
      expect(fake.calls).toHaveLength(0);
    });

    it('reviews a YAML sent with attach_file, and keeps the key inside its organizations', async () => {
      const { user, organizationId } = await newUser();
      const { organizationId: otherOrganization } = await newUser();
      const response = await request(app)
        .post(`${BASE_PATH}/users/${user.username}/api-keys`)
        .set('Authorization', `Bearer ${user.token}`)
        .send({ name: 'Claude', scopes: [{ organizationId, scope: 'MANAGEMENT' }] });
      const key = response.body.plainKey as string;

      const attached = await callTool(key, 'attach_file', { filename: 'draft.yml', content: PRICING });
      const reviewed = await callTool(key, 'review_pricing_design', { attachmentId: attached.attachmentId });
      expect(reviewed.review.plans.map((plan: any) => plan.name)).toEqual(['BASIC', 'GOLD']);
      const outside = await callTool(key, 'review_pricing_design', { organizationId: otherOrganization, pricing: 'anything' });
      expect(outside).toMatchObject({ ok: false });
      expect(outside.error).toMatch(/no access to organization/);
    });
  });
});
