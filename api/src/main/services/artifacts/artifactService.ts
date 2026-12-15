import { assignments, badgeKey, catalog, selectedBadges, type Badge } from './badges';
import {
  anonymousToken,
  ANONYMOUS_TOKEN_PATTERN,
  MAX_ARTIFACT_LINKS,
  canSeeProposal,
} from './rules';
import container from '../../config/container';
import type { LeanUser } from '../../types/models/User';
import { canReadArtifactParents } from '../../policies/organizationVisibility';
import { withArtifactLock } from '../../utils/artifact-lock';
import {
  Artifact,
  artifacts,
  check,
  id,
  label,
  metadata,
  newId,
  Proposal,
  release,
  sharedVersions,
  visible,
} from './model';
import {
  listingAccess,
  writeChecks,
  authorize,
  canCreate,
  denied,
  missing,
  permissions,
  requireCollection,
} from './access';
import { formats } from './formats';

export type Change = Record<string, unknown>;
const stale = 'CONFLICT: This artifact changed. Reload and review the latest version.';

/** One scoped service per artifact kind. Callers cannot change kind through request fields. */
export function artifactService(
  kind: Artifact['kind'],
  displayName: string,
  onDelete: (org: string, ids: string[]) => Promise<void>
) {
  async function load(key: unknown, user?: LeanUser) {
    const a = await artifacts().findOne({ _id: id(key), kind });
    check(a, missing);
    const rights = await authorize(a, user);
    check(rights && visible(a, rights.read).length, missing);
    return { a, rights };
  }
  function summary(a: Artifact, latest: Artifact['versions'][number], available: Badge[]) {
    const badges = selectedBadges(a.badgeIds ?? [], available);
    const { _id, organizationId, collectionId, name, description, slug } = a;
    return {
      id: _id,
      organizationId,
      collectionId,
      name,
      description,
      badgeIds: badges.map(b => b.id),
      badges: badges.map(b => b.name),
      badgeColors: badges.map(b => b.color),
      slug,
      version: latest.version,
      updatedAt: latest.createdAt,
    };
  }
  async function list(
    user?: LeanUser,
    org?: unknown,
    collection?: unknown,
    following = false,
    includeContent = false,
    plainMemberOf?: string
  ) {
    const query = {
      kind,
      ...(org ? { organizationId: id(org) } : {}),
      ...(collection ? { collectionId: id(collection) } : {}),
      ...(following && user ? { followers: user.id } : {}),
    };
    const rows = [];
    const catalogs = new Map<string, Badge[]>();
    const reader = listingAccess(user, plainMemberOf);
    const sourcePermissions = new Map<string, Promise<boolean>>();
    function canLeave(slug: string) {
      if (!sourcePermissions.has(slug)) {
        sourcePermissions.set(
          slug,
          permissions()
            .checkCollectionPut(user, id(org), slug)
            .then((r: { allowed: boolean }) => r.allowed)
        );
      }
      return sourcePermissions.get(slug)!;
    }
    const write =
      org && user && !plainMemberOf && !includeContent
        ? await permissions().putContext(user, id(org))
        : null;
    for await (const a of artifacts().find(query, {
      projection: {
        proposals: 0,
        links: 0,
        followers: 0,
        ...(includeContent ? {} : { 'versions.content': 0 }),
      },
    })) {
      const rights = await reader(a);
      if (!rights) continue;
      const versions = visible(a, rights.read, true);
      if (versions.length) {
        if (a.badgeIds?.length && !catalogs.has(a.organizationId))
          catalogs.set(a.organizationId, (await catalog(a.organizationId)).badges);
        const checks = write && writeChecks(a, user, rights, true);
        const canMove =
          !!checks &&
          checks.allowed('PUT', true) &&
          (rights.read || !a.versions.some(v => v.private)) &&
          (!rights.collectionSlug || checks.admin || (await canLeave(rights.collectionSlug)));
        rows.push({
          ...(org && !includeContent
            ? { canEdit: !!checks && checks.allowed('PUT'), canMove }
            : {}),
          ...(canMove ? { revision: a.revision } : {}),
          ...summary(a, versions[0], catalogs.get(a.organizationId) ?? []),
          ...(includeContent ? { versions } : {}),
        });
      }
    }
    return rows.sort((a, b) => +b.updatedAt - +a.updatedAt);
  }

  function review(a: Artifact, p: Proposal, privateRead: boolean) {
    const base = a.versions.find(v => v.id === p.baseId && !v.private);
    const target = visible(a, privateRead)[0];
    if (!base || !target || !visible(a, false).length) return null;
    return {
      ...formats[a.kind].merge(target.content, base.content, p.content),
      targetId: target.id,
    };
  }
  async function detail(key: unknown, user: LeanUser) {
    const { a, rights } = await load(key, user);
    const versions = visible(a, rights.read);
    const proposals = a.proposals
      .filter(p => canSeeProposal(p.author, user.id, true, rights.publish))
      .map(p => ({
        number: p.number,
        title: p.title,
        createdAt: p.createdAt,
        base: versions.find(v => v.id === p.baseId)?.version,
        state: p.state,
        own: p.author === user.id,
        reason: p.reason,
        content: p.content,
        preview: p.state === 'open' ? review(a, p, rights.publish && rights.read) : null,
        editable:
          p.state === 'open' && p.author === user.id && p.baseId === visible(a, false)[0]?.id,
      }));
    let origin;
    if (a.origin) {
      const parent = await load(a.origin.id, user).catch(() => null);
      if (parent && visible(parent.a, parent.rights.read).some(v => v.id === a.origin?.versionId))
        origin = { ...a.origin, name: parent.a.name };
    }
    const [org, collection] = await Promise.all([
      container.resolve('organizationRepository').findById(a.organizationId),
      a.collectionId
        ? container.resolve('pricingCollectionRepository').findById(a.collectionId)
        : null,
    ]);
    return {
      organizationName: org?.displayName || org?.name,
      collection: collection ? { name: collection.name, slug: collection.slug } : null,
      ...summary(a, versions[0], (await catalog(a.organizationId)).badges),
      versions,
      rights,
      origin,
      revision: a.revision,
      unlisted: a.unlisted,
      following: a.followers.includes(user.id),
      proposals,
      links: rights.edit ? a.links : undefined,
    };
  }

  async function anonymous(token: string) {
    check(ANONYMOUS_TOKEN_PATTERN.test(token), missing);
    const a = await artifacts().findOne({ kind, 'links.token': token });
    check(a && (await canReadArtifactParents(a.organizationId, a.collectionId)), missing);
    check(
      await artifacts().findOne(
        { _id: a._id, revision: a.revision, 'links.token': token },
        { projection: { _id: 1 } }
      ),
      missing
    );
    const versions = sharedVersions(a, token);
    check(versions.length, missing);
    return { versions };
  }

  async function create(input: Change, user: LeanUser, dry = false) {
    check(input && typeof input === 'object');
    const org = id(input.organizationId);
    await canCreate(user, org, kind);
    const collectionId = input.collectionId ? id(input.collectionId) : null;
    if (collectionId) await requireCollection(user, org, collectionId);
    const available = (await catalog(org)).badges;
    let badgeIds = assignments(input, available);
    let values: Change = { description: '', unlisted: false, ...input };
    let origin;
    if (input.action === 'fork') {
      const { a, rights } = await load(input.sourceId, user);
      const v = visible(a, rights.read).find(v => v.id === input.versionId);
      check(v, missing);
      origin = { id: a._id, versionId: v.id };
      const source =
        a.organizationId === org ? available : (await catalog(a.organizationId)).badges;
      const names = new Set(selectedBadges(a.badgeIds ?? [], source).map(b => badgeKey(b.name)));
      badgeIds = available.filter(b => names.has(badgeKey(b.name))).map(b => b.id);
      values = {
        ...values,
        description: a.description,
        content: v.content,
        version: v.version,
        private: v.private || input.private === true,
        unlisted: a.unlisted || input.unlisted === true,
      };
    } else check(input.action === 'create');
    const a: Artifact = {
      _id: newId(),
      kind,
      organizationId: org,
      collectionId,
      ...metadata(values),
      badgeIds,
      origin,
      revision: 1,
      versions: [],
      links: [],
      followers: [],
      proposals: [],
      grants: { [user.id]: { GET: true, PUT: true, CREATE: true, DELETE: true } },
    };
    release(a, values, user.id);
    if (!dry) await artifacts().insertOne(a);
    return { id: a._id };
  }

  async function mayMove(a: Artifact, user: LeanUser) {
    const rights = await authorize(a, user);
    check(rights?.direct && (!a.versions.some(v => v.private) || rights.read), denied);
    if (a.collectionId) await requireCollection(user, a.organizationId, a.collectionId);
  }

  async function propose(a: Artifact, input: Change, user: LeanUser) {
    const base = visible(a, false)[0];
    check(base && base.id === input.baseId, 'CONFLICT: Choose the latest public version');
    let content = input.content;
    let sourceId: string | undefined, sourceVersion: string | undefined;
    if (input.sourceId) {
      const source = await load(input.sourceId, user);
      check(source.rights.publish && source.a.origin?.id === a._id, denied);
      const v = visible(source.a, source.rights.read).find(v => v.id === input.versionId);
      check(v && !v.private, denied);
      sourceId = source.a._id;
      sourceVersion = v.id;
      const previous = [...a.proposals]
        .reverse()
        .find(p => p.sourceId === sourceId && p.state === 'merged');
      const ancestor =
        (previous &&
          source.a.versions.find(item => item.id === previous.sourceVersion && !item.private)
            ?.content) ??
        a.versions.find(b => b.id === source.a.origin?.versionId && !b.private)?.content;
      check(ancestor, 'CONFLICT: Fork base unavailable');
      const merged = formats[a.kind].merge(base.content, ancestor, v.content);
      check(
        !merged.conflict || (typeof input.content === 'string' && input.content !== v.content),
        'CONFLICT: This version conflicts with the parent. Reconcile the text with the current parent before proposing.'
      );
      content = merged.conflict ? input.content : merged.content;
      if (typeof input.content === 'string' && input.content !== v.content) content = input.content;
      check(
        !a.proposals.some(p => p.sourceId === sourceId && p.state === 'open'),
        'CONFLICT: Fork already has an open proposal'
      );
    }
    const text = formats[a.kind].validate(content);
    check(text !== base.content, 'INVALID DATA: No changes');
    check(
      a.proposals.filter(p => p.author === user.id && p.state === 'open').length < 5,
      'CONFLICT: Too many open proposals'
    );
    a.proposals.push({
      number: a.proposals.length + 1,
      createdAt: new Date(),
      title: label(input.title),
      baseId: base.id,
      author: user.id,
      state: 'open',
      content: text,
      sourceId,
      sourceVersion,
    });
  }

  async function notify(
    a: Artifact,
    recipients: string[],
    actor: string,
    message: string,
    isPrivate = a.versions[0].private
  ) {
    await Promise.allSettled(
      [...new Set(recipients)]
        .filter(uid => uid !== actor)
        .map(async uid => {
          const user = await container.resolve<any>('userRepository').findById(uid);
          if (!user?.settings?.betaFeatures) return;
          const rights = await authorize(a, user);
          if (!rights || (!rights.read && isPrivate)) return;
          await container.resolve<any>('notificationService').createNotification({
            userId: uid,
            kind: 'System',
            title: displayName,
            message,
            data: { artifactId: a._id },
          });
        })
    );
  }

  // The release and its merge status are one compare-and-swap, including for ORBIT.
  async function change(key: unknown, input: Change, user: LeanUser, dry = false) {
    return withArtifactLock(kind + ':' + id(key), async () => {
      check(input && typeof input === 'object');
      const { a, rights: r } = await load(key, user);
      const filter = { _id: a._id, revision: a.revision };
      check(input.revision === a.revision, stale);
      const v = a.versions.find(v => v.id === input.versionId);
      const p = a.proposals.find(p => p.number === input.number);
      const actor = String(user.id);
      const recipients: string[] = [];
      let published: Artifact['versions'][number] | undefined;
      switch (input.action) {
        case 'publish':
          check(r.publish, denied);
          published = release(a, input, actor);
          recipients.push(...a.followers);
          break;
        case 'settings':
          check(r.edit, denied);
          Object.assign(a, metadata({ ...a, ...input }));
          if (
            input.badges !== undefined ||
            input.badgeIds !== undefined ||
            input.badgeColors !== undefined
          )
            a.badgeIds = assignments(input, (await catalog(a.organizationId)).badges);
          break;
        case 'visibility':
          if (input.allVersions === true) {
            check(r.edit && r.read, denied);
            check(input.versionId === undefined && typeof input.private === 'boolean');
            if (!input.private) {
              check(typeof input.unlisted === 'boolean');
              a.unlisted = input.unlisted;
            }
            for (const item of a.versions) item.private = input.private;
            break;
          }
          check(r.edit && v && typeof input.private === 'boolean', denied);
          v.private = input.private;
          break;
        case 'grant': {
          check(r.admin && Array.isArray(input.permissions), denied);
          const uid = id(input.userId);
          check(await permissions().resolveOrgRole(uid, a.organizationId), denied);
          const perms = input.permissions;
          if (!perms.length) delete a.grants[uid];
          else
            a.grants[uid] = {
              GET: perms.includes('GET'),
              PUT: perms.includes('PUT'),
              CREATE: perms.includes('CREATE'),
              DELETE: perms.includes('DELETE'),
            };
          break;
        }
        case 'move':
          await mayMove(a, user);
          a.collectionId = input.collectionId === null ? null : id(input.collectionId);
          if (a.collectionId) await requireCollection(user, a.organizationId, a.collectionId);
          break;
        case 'delete':
          check(r.remove, denied);
          if (!dry) {
            check((await artifacts().deleteOne(filter)).deletedCount, stale);
            await onDelete(a.organizationId, [a._id]);
          }
          return { id: a._id };
        case 'deleteVersion':
          check(r.remove && v && (!v.private || r.read) && a.versions.length > 1, denied);
          a.versions = a.versions.filter(item => item !== v);
          a.links = a.links.filter(l => l.versionId !== v.id);
          break;
        case 'follow':
        case 'unfollow':
          a.followers = a.followers.filter(uid => uid !== actor);
          if (input.action === 'follow') a.followers.push(actor);
          break;
        case 'share':
          check(
            r.edit &&
              a.links.length < MAX_ARTIFACT_LINKS &&
              visible(a, false).length &&
              (!input.versionId || (v && !v.private)),
            denied
          );
          a.links.push({ token: anonymousToken(), versionId: v?.id });
          break;
        case 'revoke':
          check(r.edit && typeof input.token === 'string', denied);
          a.links = a.links.filter(l => l.token !== input.token);
          break;
        case 'propose': {
          await propose(a, input, user);
          const members = await container
            .resolve('organizationService')
            .listMembers(a.organizationId);
          for (const m of members as any[]) {
            const uid = String(m.user?.id ?? m._userId);
            if (m.role === 'OWNER' || m.role === 'ADMIN' || a.grants[uid]?.CREATE)
              recipients.push(uid);
          }
          break;
        }
        case 'editProposal': {
          check(p?.state === 'open' && p.author === actor, denied);
          const base = visible(a, false)[0];
          check(base && base.id === p.baseId, 'CONFLICT: Update with latest before editing');
          const content = formats[a.kind].validate(input.content);
          check(content !== base.content, 'INVALID DATA: No changes');
          p.content = content;
          p.title = label(input.title);
          break;
        }
        case 'withdraw':
        case 'reject':
          check(
            p?.state === 'open' && (input.action === 'withdraw' ? p.author === actor : r.publish),
            denied
          );
          p.state = input.action === 'withdraw' ? 'withdrawn' : 'rejected';
          if (input.reason) p.reason = label(input.reason, 500);
          recipients.push(p.author);
          break;
        case 'update':
        case 'merge': {
          const merging = input.action === 'merge';
          check(p?.state === 'open' && (merging ? r.publish : p.author === actor), denied);
          const preview = review(a, p, merging && r.read);
          check(preview, 'CONFLICT: Public base unavailable');
          const content = preview.conflict
            ? formats[a.kind].validate(input.content)
            : preview.content;
          check(
            (!preview.conflict || !/^(<<<<<<<|=======|>>>>>>>)/m.test(content)) &&
              content !== a.versions.find(b => b.id === preview.targetId)?.content,
            'INVALID DATA: Resolve conflicts and make a change'
          );
          if (merging) {
            check(
              !a.versions[0].private || input.private === true,
              'PERMISSION ERROR: The target is private'
            );
            release(a, { ...input, content }, actor).mergedFrom = p.number;
            p.state = 'merged';
            recipients.push(...a.followers, p.author);
          } else {
            p.content = content;
            p.baseId = preview.targetId;
          }
          break;
        }
        default:
          throw new Error('INVALID DATA: Unknown action');
      }
      a.revision++;
      check(
        Buffer.byteLength(JSON.stringify(a)) < 12 * 1024 * 1024,
        'CONFLICT: Artifact history limit reached'
      );
      if (!dry) {
        check((await artifacts().replaceOne(filter, a)).matchedCount, stale);
        if (recipients.length)
          await notify(
            a,
            recipients,
            actor,
            input.action === 'publish' || input.action === 'merge'
              ? 'A new version is available.'
              : 'A pull request changed.',
            published?.private
          );
      }
      return published ? { id: a._id, versionId: published.id } : { id: a._id };
    });
  }

  return { list, detail, anonymous, create, mayMove, change };
}
