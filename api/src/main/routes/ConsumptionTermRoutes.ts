import { catalog, saveCatalog } from '../services/artifacts/badges';
import { permissions, denied } from '../services/artifacts/access';
import express from 'express';
import { requireBetaFeatures } from '../middlewares/BetaFeaturesMiddleware';
import { handleError } from '../utils/users/helpers';
import {
  anonymous,
  changeTerm,
  createTerm,
  detail,
  listTerms,
} from '../services/artifacts/service';
import { artifacts, check, id } from '../services/artifacts/model';
import MemberView from '../services/OrganizationMemberViewService';

export default function load(app: express.Application) {
  const root = (process.env.BASE_URL_PATH ?? '') + '/api/v1';
  const base = root + '/consumption-terms';
  const run =
    (fn: (req: any) => Promise<unknown>, status = 200): express.RequestHandler =>
    async (req, res) => {
      res.set({
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex, nofollow',
      });
      try {
        const result = await fn(req);
        res.status(status).json(result);
      } catch (e: any) {
        if (e.code === 11000 || e.message?.startsWith('CONFLICT:'))
          res.status(409).json({ error: e.code === 11000 ? 'Name already exists' : e.message });
        else {
          const { status, message } = handleError(e);
          res.status(status).json({ error: message });
        }
      }
    };
  const badgesPath = root + '/orgs/:organizationId/term-badges';
  const authorizedOrg = async (req: any, write: boolean) => {
    const org = id(req.params.organizationId);
    check(req.authType === 'token' && req.user, denied);
    const access = await permissions().actingAccess(req.user, org);
    check(
      access.isGlobalAdmin ||
        (access.reachable &&
          (access.role === 'OWNER' ||
            access.role === 'ADMIN' ||
            (!write && access.role === 'MEMBER'))),
      denied
    );
    return org;
  };
  app.get(
    root + '/orgs/:organizationId/term-permissions',
    requireBetaFeatures,
    run(async req => {
      const organizationId = await authorizedOrg(req, true);
      return artifacts()
        .find({ organizationId, kind: 'consumption-term' }, {
          projection: { _id: 1, name: 1, revision: 1, grants: 1 },
        })
        .sort({ name: 1 })
        .toArray();
    })
  );
  app.get(
    badgesPath,
    requireBetaFeatures,
    run(async req => catalog(await authorizedOrg(req, false)))
  );
  app.post(
    badgesPath,
    requireBetaFeatures,
    run(async req => saveCatalog(await authorizedOrg(req, true), req.body))
  );
  app.get(
    base,
    requireBetaFeatures,
    run(async req => {
      let user = req.user;
      let plainMemberOf: string | undefined;
      const { organizationId, collectionId, as, following } = req.query;
      if (as === 'visitor') user = undefined;
      else if (as) {
        const audience = await new MemberView().audience(
          id(organizationId),
          user,
          String(as),
          req.authType
        );
        if (audience.kind === 'any') plainMemberOf = id(organizationId);
        user = audience.kind === 'any' ? undefined : audience.reader;
      }
      return listTerms(
        user,
        organizationId,
        collectionId,
        following === 'true',
        false,
        plainMemberOf
      );
    })
  );
  app.get(
    base + '/:id',
    requireBetaFeatures,
    run(req => detail(req.params.id, req.user))
  );
  app.post(
    base,
    requireBetaFeatures,
    run(req => createTerm(req.body, req.user), 201)
  );
  app.post(
    base + '/:id',
    requireBetaFeatures,
    run(async req => {
      check(req.authType === 'token', 'PERMISSION ERROR: Web session required');
      return changeTerm(req.params.id, req.body, req.user);
    })
  );
  app.get(
    root + '/anonymous-terms/:token',
    run(req => anonymous(req.params.token))
  );
}
