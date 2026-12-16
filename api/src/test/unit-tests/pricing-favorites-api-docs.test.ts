import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import express from 'express';

vi.mock('../../main/config/container', () => ({ default: { resolve: () => ({}) } }));

const { default: loadRoutes } = await import('../../main/routes/PricingFavoriteRoutes');
const { ROUTE_PERMISSIONS } = await import('../../main/config/permissions');
const { matchPath } = await import('../../main/utils/routeMatcher');

/**
 * Keeps the favorite routes, their permission rules and the OpenAPI specification in
 * step: every route the router registers is documented with its method and path
 * parameters, and only requires a signed-in user.
 */
const spec: any = yaml.load(fs.readFileSync(path.resolve(__dirname, '../../../docs/sphere-api-docs.yaml'), 'utf8'));
const resolveRef = (ref: string) => ref.replace(/^#\//, '').split('/').reduce((node: any, key: string) => node?.[key], spec);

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

describe('Favorite pricing routes', () => {
  const routes = registered();

  it('registers the listing, the ids and adding and removing one', () => {
    expect(routes.map(route => `${route.method.toUpperCase()} ${route.express}`).sort()).toEqual([
      'DELETE /pricing-favorites/:pricingId',
      'GET /pricing-favorites',
      'GET /pricing-favorites/ids',
      'PUT /pricing-favorites/:pricingId',
    ]);
  });

  it('documents every route with its method and path parameters', () => {
    for (const route of routes) {
      const pathItem = spec.paths[route.openapi];
      const operation = pathItem?.[route.method];
      expect(operation, `${route.method} ${route.openapi}`).toBeDefined();
      const declared = [...(pathItem.parameters ?? []), ...(operation.parameters ?? [])]
        .map((parameter: any) => (parameter.$ref ? resolveRef(parameter.$ref) : parameter))
        .filter((parameter: any) => parameter.in === 'path')
        .map((parameter: any) => parameter.name)
        .sort();
      expect(declared, route.openapi).toEqual([...route.openapi.matchAll(/\{([A-Za-z]+)\}/g)].map(match => match[1]).sort());
      expect(operation.responses['401'], route.openapi).toBeDefined();
    }
  });

  it('gives every route a rule that only requires a signed-in user', () => {
    for (const route of routes) {
      const concrete = route.express.replace(/:[A-Za-z]+/g, 'sample');
      const rule = ROUTE_PERMISSIONS.find(candidate =>
        candidate.methods.includes(route.method.toUpperCase() as any) && matchPath(candidate.path, concrete));
      expect(rule, `${route.method} ${route.express}`).toBeDefined();
      expect(Boolean(rule!.isPublic), route.express).toBe(false);
      expect(rule!.allowedUserRoles).toEqual(['ADMIN', 'USER']);
    }
  });
});
