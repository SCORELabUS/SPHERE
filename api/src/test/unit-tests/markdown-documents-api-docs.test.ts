import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import express from 'express';
import loadServiceTreeRoutes from '../../main/routes/ServiceTreeRoutes';
import loadDatasheetRoutes from '../../main/routes/PricingDatasheetRoutes';
import { ROUTE_PERMISSIONS } from '../../main/config/permissions';
import { matchPath } from '../../main/utils/routeMatcher';
import { parseMarkdownUpload, MARKDOWN_LIMITS } from '../../main/utils/markdown-document';
import { declaresApiProduct } from '../../main/services/PricingDatasheetService';

/**
 * Keeps the routes of uploaded Markdown files (consumption terms of services
 * and pricing datasheets, both beta) in step with the OpenAPI specification and
 * the route permissions, and checks the shared upload rules.
 */
const spec: any = yaml.load(
  fs.readFileSync(path.resolve(__dirname, '../../../docs/sphere-api-docs.yaml'), 'utf8')
);

const registeredRoutes = (load: (app: express.Application) => void) => {
  const app = express();
  load(app);
  // `app._router` is Express 4 internals (SPHERE uses express ^4).
  return app._router.stack
    .filter((layer: any) => layer.route)
    .map((layer: any) => ({
      path: layer.route.path.replace(/^\/api\/v1/, '').replace(/:([A-Za-z]+)/g, '{$1}') as string,
      methods: Object.keys(layer.route.methods),
    }));
};

const resolveRef = (ref: string) =>
  ref.replace(/^#\//, '').split('/').reduce((node: any, key: string) => node?.[key], spec);

const collectRefs = (node: any, refs: string[] = []): string[] => {
  if (Array.isArray(node)) node.forEach(item => collectRefs(item, refs));
  else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key === '$ref' && typeof value === 'string') refs.push(value);
      else collectRefs(value, refs);
    }
  }
  return refs;
};

/** The rule the API applies to a request: the first one matching its path and method. */
const ruleFor = (apiPath: string, method: string) =>
  ROUTE_PERMISSIONS.find(rule => (rule.methods as string[]).includes(method) && matchPath(rule.path, apiPath));

describe('Markdown documents: routes, OpenAPI and permissions', () => {
  const routes = [...registeredRoutes(loadServiceTreeRoutes), ...registeredRoutes(loadDatasheetRoutes)];

  it('documents every route and method with resolvable references', () => {
    expect(routes.map(route => route.path)).toEqual(
      expect.arrayContaining([
        '/orgs/{organizationId}/services/documents',
        '/orgs/{organizationId}/services/documents/{documentId}',
        '/pricing-datasheets/{organizationId}/{pricingSlug}',
      ])
    );
    for (const route of routes) {
      for (const method of route.methods) {
        const operation = spec.paths[route.path]?.[method];
        expect(operation, `${method} ${route.path}`).toBeDefined();
        for (const ref of collectRefs({ ...spec.paths[route.path], operation })) {
          expect(resolveRef(ref), `${route.path} -> ${ref}`).toBeDefined();
        }
      }
    }
  });

  it('lets only owners and admins upload consumption terms, and reads them like the tree', () => {
    const upload = ruleFor('/orgs/abc/services/documents', 'POST');
    expect(upload).toMatchObject({ allowedOrganizationRoles: ['OWNER', 'ADMIN'] });
    expect(upload?.isPublic).toBeFalsy();
    expect(ruleFor('/orgs/abc/services/documents/def', 'GET')).toMatchObject({ isPublic: true });
  });

  it('asks for a signed-in user on the datasheet, whose service applies the pricing rules', () => {
    for (const method of ['GET', 'PUT', 'DELETE']) {
      const rule = ruleFor('/pricing-datasheets/abc/my-api', method);
      expect(rule?.path, method).toBe('/pricing-datasheets/*/*');
      expect(rule?.allowedUserRoles, method).toEqual(['ADMIN', 'USER']);
    }
  });
});

describe('Markdown uploads', () => {
  it('takes Markdown text and drops a byte order mark', () => {
    expect(parseMarkdownUpload({ fileName: ' notes.MD ', content: '\uFEFF# Hi' })).toEqual({
      fileName: 'notes.MD',
      content: '# Hi',
      size: 4,
    });
  });

  it('refuses anything else', () => {
    const invalid = [
      null,
      'text',
      { fileName: 'a.txt', content: '# a' },
      { fileName: 'dir\\a.md', content: '# a' },
      { fileName: `${'a'.repeat(MARKDOWN_LIMITS.fileNameLength)}.md`, content: '# a' },
      { fileName: 'a.md', content: ['# a'] },
      { fileName: 'a.md', content: ' \n ' },
      { fileName: 'a.md', content: 'a\u0000' },
      { fileName: 'a.md', content: 'é'.repeat(MARKDOWN_LIMITS.bytes / 2 + 1) },
    ];
    for (const body of invalid) {
      expect(() => parseMarkdownUpload(body), JSON.stringify(body)?.slice(0, 60)).toThrow(/INVALID DATA/);
    }
  });

  it('takes a pricing as an API product only when custom.type is exactly api-product', () => {
    expect(declaresApiProduct({ custom: { type: 'api-product' } })).toBe(true);
    expect(declaresApiProduct({ custom: { type: 'API-Product' } })).toBe(false);
    expect(declaresApiProduct({ custom: {} })).toBe(false);
    expect(declaresApiProduct({})).toBe(false);
    expect(declaresApiProduct(null)).toBe(false);
  });
});
