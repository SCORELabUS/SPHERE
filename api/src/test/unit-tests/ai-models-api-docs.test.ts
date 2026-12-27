import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import express from 'express';

vi.mock('../../main/config/container', () => ({ default: { resolve: () => ({}) } }));

const { default: loadRoutes } = await import('../../main/routes/AiProviderRoutes');
const { ROUTE_PERMISSIONS } = await import('../../main/config/permissions');
const { matchPath } = await import('../../main/utils/routeMatcher');
const { failureMessage } = await import('../../main/services/ai-providers/openai-compatible');

/**
 * Keeps the routes of the users' AI models, their permission rules and the OpenAPI
 * specification in step, and `services/ai-providers` free of SPHERE.
 */
const spec: any = yaml.load(fs.readFileSync(path.resolve(__dirname, '../../../docs/sphere-api-docs.yaml'), 'utf8'));
const isGateway = (route: string) => route.startsWith('/ai-gateway/');

const registered = (): Array<{ express: string; openapi: string; method: string }> => {
  const app = express();
  loadRoutes(app);
  // `app._router` is Express 4 internals, as in public-api-docs.test.ts.
  return (app as any)._router.stack
    .filter((layer: any) => layer.route)
    .flatMap((layer: any) => Object.keys(layer.route.methods).map(method => {
      const route = layer.route.path.replace(/^\/api\/v1/, '');
      return { express: route, openapi: route.replace(/:([A-Za-z]+)/g, '{$1}'), method };
    }));
};

/** Every `$ref` of the specification under a node. */
function refsUnder(node: any): string[] {
  if (!node || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([key, value]) => (key === '$ref' ? [String(value)] : refsUnder(value)));
}
const resolveRef = (ref: string) => ref.replace(/^#\//, '').split('/').reduce((node: any, key: string) => node?.[key], spec);

describe('AI model routes', () => {
  const routes = registered();

  it('registers the settings, the providers, the model of each feature and the gateway', () => {
    expect(routes.map(route => `${route.method.toUpperCase()} ${route.express}`).sort()).toEqual([
      'DELETE /users/me/settings/ai-models/providers/:providerId',
      'GET /ai-gateway/:product/:feature/session',
      'GET /users/me/settings/ai-models',
      'POST /ai-gateway/:product/:feature/chat/completions',
      'POST /users/me/settings/ai-models/assignments/test',
      'POST /users/me/settings/ai-models/providers',
      'POST /users/me/settings/ai-models/providers/check',
      'POST /users/me/settings/ai-models/sessions',
      'PUT /users/me/settings/ai-models/assignments',
      'PUT /users/me/settings/ai-models/providers/:providerId',
    ]);
  });

  it('documents every route, its path parameters and that it needs a web session', () => {
    for (const route of routes) {
      const pathItem = spec.paths[route.openapi];
      const operation = pathItem?.[route.method];
      expect(operation, `${route.method} ${route.openapi}`).toBeDefined();
      const declared = [...(pathItem.parameters ?? []), ...(operation.parameters ?? [])]
        .filter((parameter: any) => parameter.in === 'path')
        .map((parameter: any) => parameter.name);
      expect(declared, route.openapi).toEqual([...route.openapi.matchAll(/\{([A-Za-z]+)\}/g)].map(match => match[1]));
      expect(operation.responses['401'], route.openapi).toBeDefined();
      expect(operation.security, route.openapi).toEqual(
        isGateway(route.openapi) ? [{ AiSessionToken: [] }] : [{ BearerAuth: [] }]
      );
      for (const ref of refsUnder(operation)) expect(resolveRef(ref), ref).toBeDefined();
    }
  });

  it('gives every route a rule: a signed-in user, except the gateway, which takes its own token', () => {
    for (const route of routes) {
      const concrete = route.express.replace(/:[A-Za-z]+/g, 'sample');
      const rule = ROUTE_PERMISSIONS.find(candidate =>
        candidate.methods.includes(route.method.toUpperCase() as any) && matchPath(candidate.path, concrete));
      expect(rule, `${route.method} ${route.express}`).toBeDefined();
      expect(Boolean(rule!.isPublic), route.express).toBe(isGateway(route.express));
      if (!isGateway(route.express)) expect(rule!.allowedUserRoles).toEqual(['ADMIN', 'USER']);
    }
  });

  it('documents every reason a model may fail, and ORBIT’s answer when it does', () => {
    const reasons: string[] = spec.components.schemas.AiModelFailureReason.enum;
    for (const reason of reasons) expect(failureMessage(reason as any), reason).toMatch(/\.$/);
    for (const route of [
      '/orbit/conversations/{conversationId}/messages',
      '/orbit/editor/messages',
      '/orbit/editor/suggestions',
    ]) {
      expect(refsUnder(spec.paths[route].post.responses['424']), route).toEqual(['#/components/schemas/OrbitModelError']);
    }
  });
});

describe('services/ai-providers', () => {
  const folder = path.resolve(__dirname, '../../main/services/ai-providers');
  const files = fs.readdirSync(folder);

  it('imports nothing of SPHERE and names none of its features, so it can be taken out', () => {
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const text = fs.readFileSync(path.join(folder, file), 'utf8');
      for (const [, imported] of text.matchAll(/from '(\.[^']*)'/g)) expect(imported, file).toMatch(/^\.\/[a-zA-Z-]+$/);
      expect(text, file).not.toMatch(/orbit|harvey|a-mint|amint/i);
    }
  });

  it('declares SPHERE’s features outside it, with ids of the product', async () => {
    const { aiFeatures } = await import('../../main/config/aiProviders');
    expect(aiFeatures.list().map(feature => feature.id)).toEqual(['sphere/orbit', 'sphere/harvey', 'sphere/a-mint']);
    // Only features that run in other services have a gateway.
    expect(aiFeatures.list().map(feature => Boolean(feature.gateway))).toEqual([false, true, true]);
  });

  it('refuses a feature without a product, or declared twice', async () => {
    const { AiFeatureRegistry } = await import('../../main/services/ai-providers/features');
    const feature = { id: 'other/thing', name: 'Thing', description: 'Does things', needs: {}, limit: null };
    expect(new AiFeatureRegistry([feature]).get('other/thing')).toEqual(feature);
    expect(new AiFeatureRegistry([feature]).get('nope')).toBeNull();
    expect(() => new AiFeatureRegistry([{ ...feature, id: 'thing' }])).toThrow('<product>/<feature>');
    expect(() => new AiFeatureRegistry([feature, feature])).toThrow('twice');
  });
});
