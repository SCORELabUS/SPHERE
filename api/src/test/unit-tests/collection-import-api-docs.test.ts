import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import express from 'express';

vi.mock('../../main/config/container', () => ({ default: { resolve: () => ({}) } }));

const { default: loadRoutes } = await import('../../main/routes/CollectionImportRoutes');
const { ROUTE_PERMISSIONS } = await import('../../main/config/permissions');
const { matchPath } = await import('../../main/utils/routeMatcher');

/**
 * Keeps the collection upload routes, their permission rules and the OpenAPI
 * specification in step, and the background contract of the bulk upload documented.
 */
const spec: any = yaml.load(fs.readFileSync(path.resolve(__dirname, '../../../docs/sphere-api-docs.yaml'), 'utf8'));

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

describe('Collection upload routes', () => {
  const routes = registered();

  it('registers the listing and one upload, only to read', () => {
    expect(routes.map(route => `${route.method.toUpperCase()} ${route.express}`).sort()).toEqual([
      'GET /collection-imports',
      'GET /collection-imports/:importId',
    ]);
  });

  it('documents every route with its path parameters', () => {
    for (const route of routes) {
      const operation = spec.paths[route.openapi]?.[route.method];
      expect(operation, `${route.method} ${route.openapi}`).toBeDefined();
      const declared = (operation.parameters ?? [])
        .filter((parameter: any) => parameter.in === 'path')
        .map((parameter: any) => parameter.name);
      expect(declared, route.openapi).toEqual([...route.openapi.matchAll(/\{([A-Za-z]+)\}/g)].map(match => match[1]));
      expect(operation.responses['200'].content['application/json'].schema).toBeDefined();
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

  it('documents the bulk upload answering 202 with Prefer: respond-async, and 201 without it', () => {
    const bulk = spec.paths['/collections/{organizationId}/bulk'].post;
    expect(bulk.parameters.some((parameter: any) => parameter.in === 'header' && parameter.name === 'Prefer')).toBe(true);
    expect(Object.keys(bulk.responses)).toEqual(expect.arrayContaining(['201', '202', '403', '409', '422', '429']));
    expect(bulk.responses['202'].headers.Location).toBeDefined();
    expect(bulk.responses['202'].content['application/json'].schema.properties.import.$ref).toBe('#/components/schemas/CollectionImport');
    expect(spec.components.schemas.CollectionImport.properties.status.enum).toEqual(['pending', 'processing', 'done', 'failed']);
    expect(spec.components.schemas.PricingCollection.properties.importing).toBeDefined();
  });

  it('lists CollectionImport among the notification kinds', () => {
    expect(spec.components.schemas.Notification.properties.kind.enum).toContain('CollectionImport');
  });
});
