import { runTermChange } from './orbitArtifacts';
import fs from 'fs';
import path from 'path';
import container from '../../config/container';
import OrbitPlanRepository from '../../repositories/mongoose/OrbitPlanRepository';
import OrbitAuditLogRepository from '../../repositories/mongoose/OrbitAuditLogRepository';
import OrbitConversationRepository from '../../repositories/mongoose/OrbitConversationRepository';
import PricingService from '../PricingService';
import PricingCollectionService from '../PricingCollectionService';
import { sanitizePathSegment } from '../../utils/path-utils';
import OrganizationService from '../OrganizationService';
import PermissionService from '../PermissionService';
import NotificationService from '../NotificationService';
import UserSettingsService from '../UserSettingsService';
import OrganizationRepository from '../../repositories/mongoose/OrganizationRepository';
import OrganizationMembershipRepository from '../../repositories/mongoose/OrganizationMembershipRepository';
import { SetEntityPermissionInput } from '../../types/models/EntityPermission';
import {
  LeanOrbitPlan,
  OrbitOperation,
  OrbitOrgReference,
  OrbitPlanStatus,
  OrbitPlanStep,
  OrbitStepStatus,
} from '../../types/models/Orbit';
import { canManage, OrbitActor, resolveOrgRole, slugForOrganization } from './orbitAccess';
import { findPermissionRecord } from './OrbitPlanService';
import { requesterOf } from './orbitPricingTools';
import { applyAiModel } from './orbitAiModels';

export type OrbitProgressEvent =
  | { type: 'started'; planId: string; total: number }
  | {
      type: 'step';
      stepId: string;
      index: number;
      status: OrbitStepStatus;
      result?: Record<string, any> | null;
      error?: string | null;
    }
  | { type: 'done'; plan: LeanOrbitPlan };

// The bulk endpoint takes at most this many members per request; the executor
// keeps to the same size.
const MEMBERS_PER_BATCH = 100;

/**
 * A step made of several changes in which some went through and some did not:
 * it is reported as failed, with what was done kept in its result.
 */
class PartialStepError extends Error {
  constructor(message: string, readonly partialResult: Record<string, any>) {
    super(message);
  }
}

/**
 * Saves a pricing file where the upload endpoint would, under the organization
 * and the pricing. The name is made unique so it can never overwrite the file
 * of a version that is already published.
 */
function writePricingUpload(organizationId: string, pricing: string, version: string, content: string): string {
  const directory = path.resolve(
    process.cwd(),
    'public',
    'static',
    'pricings',
    'uploaded',
    sanitizePathSegment(organizationId, 'unknown-organization'),
    sanitizePathSegment(pricing, 'unknown-saas')
  );
  fs.mkdirSync(directory, { recursive: true });
  const file = path.resolve(directory, `${sanitizePathSegment(version, '0.0.0')}-orbit-${Date.now()}.yml`);
  fs.writeFileSync(file, content, 'utf8');
  return file;
}

/** Fails the step when any change in it failed, keeping what was applied. */
function settle(result: Record<string, any>, failed: Array<{ username: string; error: string }>, done: number) {
  if (failed.length === 0) return result;
  const detail = failed.slice(0, 5).map(item => `@${item.username}: ${item.error}`).join('; ');
  const more = failed.length > 5 ? ` and ${failed.length - 5} more` : '';
  if (done === 0) throw new PartialStepError(`Nothing was applied. ${detail}${more}`, { ...result, failed });
  throw new PartialStepError(`${failed.length} of ${failed.length + done} changes failed: ${detail}${more}`, { ...result, failed });
}

/**
 * Applies a confirmed plan exactly as it was confirmed. There is no model here:
 * each step maps to an existing OrganizationService call, made with the user's
 * own permissions, which are checked again at this point because they may have
 * changed since the plan was proposed.
 *
 * A step that fails does not stop the run. What depended on it (the children
 * of an organization that could not be created, the members meant for it) is
 * skipped, and everything else carries on, so the final report says precisely
 * what was done and what was not.
 */
class OrbitExecutorService {
  private orbitPlanRepository: OrbitPlanRepository;
  private orbitAuditLogRepository: OrbitAuditLogRepository;
  private organizationService: OrganizationService;
  private permissionService: PermissionService;

  constructor() {
    this.orbitPlanRepository = container.resolve('orbitPlanRepository');
    this.orbitAuditLogRepository = container.resolve('orbitAuditLogRepository');
    this.organizationService = container.resolve('organizationService');
    this.permissionService = container.resolve('permissionService');
  }

  async execute(
    actor: OrbitActor,
    planId: string,
    onEvent: (event: OrbitProgressEvent) => void = () => {}
  ): Promise<LeanOrbitPlan> {
    const plan = await this.orbitPlanRepository.claimForExecution(planId, actor.id);
    if (!plan) {
      const existing = await this.orbitPlanRepository.findByIdForUser(planId, actor.id);
      if (!existing) throw new Error('NOT FOUND: Plan not found');
      throw new Error(`CONFLICT: This plan is ${existing.status.toLowerCase()} and cannot be confirmed again`);
    }

    onEvent({ type: 'started', planId: plan.id, total: plan.steps.length });

    const run = new PlanRun(actor, this.organizationService, this.permissionService, async attachmentId => {
      const conversations: OrbitConversationRepository = container.resolve('orbitConversationRepository');
      const conversation = await conversations.findByIdForUser(plan.conversationId, actor.id);
      return conversation?.attachments.find(attachment => attachment.id === attachmentId)?.content ?? null;
    });
    let done = 0;

    let finished: LeanOrbitPlan;
    try {
      for (const [index, step] of plan.steps.entries()) {
        const outcome = await run.apply(step);
        if (outcome.status === 'DONE') done++;

        await this.orbitPlanRepository.updateStep(plan.id, step.id, outcome);
        await this.recordAudit(actor, plan, step, outcome);
        onEvent({ type: 'step', stepId: step.id, index, ...outcome });
      }

      const status: OrbitPlanStatus =
        done === plan.steps.length ? 'COMPLETED' : done === 0 ? 'FAILED' : 'PARTIAL';
      finished = (await this.orbitPlanRepository.finish(plan.id, status)) as LeanOrbitPlan;
    } catch (err) {
      // Something around the steps broke, most likely the database. The plan is
      // closed with what is known rather than left running for ever.
      await this.orbitPlanRepository.closeInterrupted(plan.id).catch(() => null);
      throw err;
    }

    onEvent({ type: 'done', plan: finished });
    return finished;
  }

  private async recordAudit(
    actor: OrbitActor,
    plan: LeanOrbitPlan,
    step: OrbitPlanStep,
    outcome: { status: OrbitStepStatus; result?: Record<string, any> | null; error?: string | null }
  ) {
    try {
      await this.orbitAuditLogRepository.create({
        userId: actor.id,
        planId: plan.id,
        conversationId: plan.conversationId,
        stepId: step.id,
        action: step.operation.type,
        params: step.operation as unknown as Record<string, any>,
        outcome: outcome.status === 'DONE' ? 'SUCCESS' : outcome.status === 'SKIPPED' ? 'SKIPPED' : 'FAILURE',
        result: outcome.result ?? null,
        error: outcome.error ?? null,
      });
    } catch (err) {
      // The change itself has been made; losing its audit line is not a reason to
      // report it as failed.
      console.error('ORBIT: could not write audit log entry', err);
    }
  }
}

type StepOutcome = { status: OrbitStepStatus; result?: Record<string, any> | null; error?: string | null };

/** The state of one execution: which new organizations exist so far, and which never will. */
class PlanRun {
  private createdIds = new Map<string, string>();
  private unavailableRefs = new Set<string>();

  constructor(
    private actor: OrbitActor,
    private organizationService: OrganizationService,
    private permissionService: PermissionService,
    private attachmentContent: (attachmentId: string) => Promise<string | null>
  ) {}

  private get pricingService(): PricingService {
    return container.resolve('pricingService');
  }

  private get collectionService(): PricingCollectionService {
    return container.resolve('pricingCollectionService');
  }

  private get notificationService(): NotificationService {
    return container.resolve('notificationService');
  }

  private get userSettingsService(): UserSettingsService {
    return container.resolve('userSettingsService');
  }

  async apply(step: OrbitPlanStep): Promise<StepOutcome> {
    const operation = step.operation;
    const missing = this.missingDependency(operation);
    if (missing) {
      if (operation.type === 'create_organization') this.unavailableRefs.add(operation.ref);
      return { status: 'SKIPPED', error: `Skipped because "${missing.label}" was not created` };
    }

    try {
      const result = await this.run(operation);
      return { status: 'DONE', result, error: null };
    } catch (err: any) {
      if (operation.type === 'create_organization') this.unavailableRefs.add(operation.ref);
      return { status: 'FAILED', result: err?.partialResult ?? null, error: String(err?.message ?? err) };
    }
  }

  private missingDependency(operation: OrbitOperation): OrbitOrgReference | null {
    const reference: OrbitOrgReference | null =
      operation.type === 'create_organization' ? operation.parent : 'organization' in operation ? operation.organization : null;
    if (reference && 'ref' in reference && this.unavailableRefs.has(reference.ref)) return reference;
    return null;
  }

  private async run(operation: OrbitOperation): Promise<Record<string, any>> {
    switch (operation.type) {
      case 'create_organization': {
        const parentId = operation.parent ? await this.targetId(operation.parent, 'create organizations under') : null;
        const organization: any = await this.organizationService.createWithOwner(
          {
            name: slugForOrganization(operation.displayName),
            displayName: operation.displayName,
            description: operation.description,
            isPersonal: false,
            ...(parentId ? { _parentId: parentId } : {}),
          },
          this.actor.id
        );
        const organizationId = organization.id ?? organization._id?.toString();
        this.createdIds.set(operation.ref, organizationId);
        return { organizationId, name: organization.name, displayName: organization.displayName };
      }

      case 'update_organization': {
        const organizationId = await this.targetId(operation.organization, 'edit');
        const changes: Record<string, any> = {};
        if (operation.displayName !== undefined) changes.displayName = operation.displayName;
        if (operation.description !== undefined) changes.description = operation.description;
        const organization: any = await this.organizationService.update(organizationId, changes);
        return {
          organizationId,
          name: organization.name,
          displayName: organization.displayName,
          description: organization.description ?? null,
        };
      }

      case 'add_members': {
        const organizationId = await this.targetId(operation.organization, 'add members to');
        const { fresh, alreadyIn } = await this.splitByMembership(organizationId, operation.members);
        for (let start = 0; start < fresh.length; start += MEMBERS_PER_BATCH) {
          const batch = fresh.slice(start, start + MEMBERS_PER_BATCH);
          await this.organizationService.addMembersBulk(
            organizationId,
            batch.map(member => ({ userId: member.userId, role: member.role }))
          );
        }
        return {
          organizationId,
          added: fresh.map(member => ({ username: member.username, role: member.role })),
          alreadyMembers: alreadyIn.map(member => member.username),
        };
      }

      case 'invite_users': {
        const organizationId = await this.targetId(operation.organization, 'invite users to');
        const { fresh, alreadyIn } = await this.splitByMembership(organizationId, operation.users);
        if (fresh.length === 0) {
          return { organizationId, invited: [], alreadyMembers: alreadyIn.map(user => user.username) };
        }
        const invitation: any = await this.organizationService.inviteUsersToOrganization(
          organizationId,
          fresh.map(user => user.userId),
          this.actor.id,
          { role: operation.role ?? 'MEMBER' }
        );
        return {
          organizationId,
          invitationCode: invitation.code,
          role: invitation.role,
          invited: fresh.map(user => user.username),
          alreadyMembers: alreadyIn.map(user => user.username),
        };
      }

      case 'create_invitation_link': {
        const organizationId = await this.targetId(operation.organization, 'create invitation links for');
        const invitation: any = await this.organizationService.createInvitation(organizationId, this.actor.id, {
          expiresInDays: operation.expiresInDays,
          maxUses: operation.maxUses ?? undefined,
          role: operation.role ?? 'MEMBER',
        });
        return {
          organizationId,
          code: invitation.code,
          expiresAt: invitation.expiresAt,
          maxUses: invitation.maxUses ?? null,
          role: invitation.role,
        };
      }

      case 'change_member_roles': {
        const organizationId = await this.targetId(operation.organization, 'change roles in');
        const changed: Array<{ username: string; from: string; to: string }> = [];
        const failed: Array<{ username: string; error: string }> = [];
        for (const change of operation.changes) {
          try {
            await this.organizationService.updateMemberRole(change.userId, organizationId, change.to, await this.requester(organizationId));
            changed.push({ username: change.username, from: change.from, to: change.to });
          } catch (err: any) {
            failed.push({ username: change.username, error: String(err?.message ?? err) });
          }
        }
        return settle({ organizationId, changed }, failed, changed.length);
      }

      case 'remove_members': {
        const organizationId = await this.targetId(operation.organization, 'remove members from');
        const removed: string[] = [];
        const notMembers: string[] = [];
        const failed: Array<{ username: string; error: string }> = [];
        for (const member of operation.members) {
          try {
            await this.organizationService.removeMember(member.userId, organizationId, await this.requester(organizationId));
            removed.push(member.username);
          } catch (err: any) {
            const message = String(err?.message ?? err);
            // Someone who already left is where the plan wanted them.
            if (message.startsWith('NOT FOUND')) notMembers.push(member.username);
            else failed.push({ username: member.username, error: message });
          }
        }
        return settle({ organizationId, removed, notMembers }, failed, removed.length + notMembers.length);
      }

      case 'revoke_invitations': {
        const organizationId = await this.targetId(operation.organization, 'revoke invitations of');
        // Invitations gone since the plan was made are reported, not failed.
        const pending: any[] = await this.organizationService.listInvitations(organizationId);
        const pendingIds = new Set(pending.map(invitation => String(invitation.id ?? invitation._id)));
        const revoked: string[] = [];
        const alreadyGone: string[] = [];
        for (const invitation of operation.invitations) {
          if (!pendingIds.has(invitation.id)) {
            alreadyGone.push(invitation.code);
            continue;
          }
          await this.organizationService.revokeInvitation(organizationId, invitation.id);
          revoked.push(invitation.code);
        }
        return { organizationId, revoked, alreadyGone };
      }

      case 'move_organization': {
        // Moving checks by itself that the user owns both ends.
        const organization: any = await this.organizationService.moveToParent(
          operation.organization.id,
          operation.to?.id ?? null,
          { id: this.actor.id, role: this.actor.role }
        );
        return { organizationId: operation.organization.id, parentId: organization?._parentId ? String(organization._parentId) : null };
      }

      case 'transfer_ownership': {
        // Handing over checks by itself that the user's own seat is the owner's.
        await this.organizationService.transferOwnership(operation.organization.id, operation.newOwner.userId, {
          id: this.actor.id,
          username: this.actor.username,
          role: this.actor.role,
        } as any);
        return { organizationId: operation.organization.id, newOwner: operation.newOwner.username };
      }

      case 'set_permissions': {
        const organizationId = await this.targetId(operation.organization, 'manage permissions in');
        const role = await resolveOrgRole(this.organizationService, this.actor, organizationId);
        const inputs: SetEntityPermissionInput[] = [];
        const removals: string[] = [];
        let alreadyWithout = 0;
        for (const change of operation.changes) {
          if (change.access.length > 0) {
            inputs.push({
              userId: change.userId,
              entityType: change.resourceType,
              entitySlug: change.resourceSlug,
              permissions: Object.fromEntries(change.access.map(access => [access, true])),
            });
            continue;
          }
          // Taking access away deletes the record as it is now, not as it was planned.
          const record = await findPermissionRecord(change.userId, organizationId, change.resourceType, change.resourceSlug);
          if (record) removals.push(String(record.id));
          else alreadyWithout++;
        }
        const result = await this.permissionService.setPermissionsBulk(
          organizationId,
          inputs,
          removals,
          this.actor.id,
          role,
          this.actor.role === 'ADMIN'
        );
        return {
          organizationId,
          granted: inputs.length,
          revoked: result.deleted,
          alreadyWithout,
        };
      }

      // The pricing services check the user's permissions on every call, so
      // these steps only hand them the change as it was confirmed.
      case 'publish_pricing': {
        const content = await this.attachmentContent(operation.attachment.id);
        if (content === null) throw new Error(`NOT FOUND: The file ${operation.attachment.filename} is no longer in the conversation`);
        const file = writePricingUpload(operation.organization.id, operation.existing?.slug ?? operation.pricingName, operation.version, content);
        try {
          const user = requesterOf(this.actor);
          const created: any = operation.existing
            ? await this.pricingService.createVersion({ path: file }, operation.organization.id, operation.existing.slug, operation.private, user, operation.collection?.id)
            : await this.pricingService.create({ path: file }, operation.organization.id, operation.private, user, operation.collection?.id, operation.pricingName);
          const pricing = created?.[0] ?? created;
          return { organizationId: operation.organization.id, name: pricing?.name, slug: pricing?.slug, version: pricing?.version ?? operation.version };
        } catch (err) {
          fs.rmSync(file, { force: true });
          throw err;
        }
      }

      case 'set_pricing_visibility': {
        const user = requesterOf(this.actor);
        const changed: string[] = [];
        const failed: Array<{ username: string; error: string }> = [];
        for (const change of operation.changes) {
          const label = change.version ? `${change.label} ${change.version}` : change.label;
          try {
            if (change.version) {
              await this.pricingService.updateVersionVisibility(change.slug, change.version, operation.organization.id, user, change.private);
            } else {
              await this.pricingService.update(change.slug, operation.organization.id, user, { private: change.private });
            }
            changed.push(label);
          } catch (err: any) {
            failed.push({ username: label, error: String(err?.message ?? err) });
          }
        }
        return settle({ organizationId: operation.organization.id, changed }, failed, changed.length);
      }

      case 'fork_pricing': {
        const result: any = await this.pricingService.forkPricing(
          operation.source.organizationId,
          operation.source.slug,
          operation.source.version,
          operation.organization.id,
          requesterOf(this.actor),
          { name: operation.name }
        );
        const pricing = Array.isArray(result) ? result[0] : result;
        if (pricing?.nameTaken) throw new Error(`CONFLICT: "${operation.organization.label}" already has a pricing called "${operation.name}"`);
        return { organizationId: operation.organization.id, name: pricing?.name, slug: pricing?.slug };
      }

      case 'create_collection': {
        const collection: any = await this.collectionService.create(
          {
            name: operation.name,
            description: operation.description ?? undefined,
            private: operation.private,
            pricings: operation.pricings.map(pricing => pricing.slug),
          },
          operation.organization.id,
          requesterOf(this.actor)
        );
        if (!collection) throw new Error(`The collection "${operation.name}" could not be created`);
        return { organizationId: operation.organization.id, name: collection.name, slug: collection.slug, pricings: operation.pricings.length };
      }

      case 'update_collection_pricings': {
        const user = requesterOf(this.actor);
        const organizationId = operation.organization.id;
        const added: string[] = [];
        const removed: string[] = [];
        const failed: Array<{ username: string; error: string }> = [];
        for (const pricing of operation.add) {
          try {
            await this.pricingService.addPricingToCollection(pricing.slug, organizationId, operation.collection.slug, user);
            added.push(pricing.label);
          } catch (err: any) {
            failed.push({ username: pricing.label, error: String(err?.message ?? err) });
          }
        }
        for (const pricing of operation.remove) {
          try {
            await this.collectionService.removePricingFromCollection(pricing.slug, organizationId, operation.collection.slug, user);
            removed.push(pricing.label);
          } catch (err: any) {
            failed.push({ username: pricing.label, error: String(err?.message ?? err) });
          }
        }
        return settle({ organizationId, collection: operation.collection.label, added, removed }, failed, added.length + removed.length);
      }

      // The account steps only ever touch the user's own notifications and settings.
      case 'mark_notifications_read': {
        if (operation.all) {
          const { updated } = await this.notificationService.markAllAsRead(this.actor.id);
          return { marked: updated };
        }
        let marked = 0;
        for (const notification of operation.notifications) {
          // One read since the plan was made, or deleted, is no longer a reason to fail.
          const changed = await this.notificationService.markAsRead(notification.id, this.actor.id).then(() => true, () => false);
          if (changed) marked++;
        }
        return { marked, alreadyReadOrGone: operation.notifications.length - marked };
      }

      case 'update_notification_preferences': {
        await this.userSettingsService.updateNotificationPrefs(
          this.actor.id,
          Object.fromEntries(operation.changes.map(change => [change.kind, change.to]))
        );
        return { changed: operation.changes.map(change => change.label) };
      }

      case 'change_term': return runTermChange(this.actor,operation.input);
      case 'update_profile': {
        const profile: Record<string, string> = {};
        const socialLinks: Record<string, string> = {};
        for (const change of operation.changes) {
          (change.field === 'displayName' || change.field === 'bio' ? profile : socialLinks)[change.field] = change.to;
        }
        if (Object.keys(profile).length) await this.userSettingsService.updateProfile(this.actor.id, profile);
        // UserSettingsService checks the shape of each link again.
        if (Object.keys(socialLinks).length) await this.userSettingsService.updateSocialLinks(this.actor.id, socialLinks);
        return { changed: operation.changes.map(change => change.label) };
      }

      case 'set_ai_model': return applyAiModel(this.actor, operation);

      // Deletions: the pricing services check the DELETE permission themselves.
      case 'delete_pricing_versions': {
        const user = requesterOf(this.actor);
        const deleted: string[] = [];
        const failed: Array<{ username: string; error: string }> = [];
        for (const version of operation.versions) {
          try {
            await this.pricingService.destroyVersion(operation.pricing.slug, version, operation.organization.id, user);
            deleted.push(version);
          } catch (err: any) {
            failed.push({ username: version, error: String(err?.message ?? err) });
          }
        }
        return settle({ organizationId: operation.organization.id, pricing: operation.pricing.label, deleted }, failed, deleted.length);
      }

      case 'delete_pricing': {
        await this.pricingService.destroy(operation.pricing.slug, operation.organization.id, requesterOf(this.actor));
        return { organizationId: operation.organization.id, deleted: operation.pricing.label };
      }

      case 'delete_collection': {
        await this.collectionService.destroy(
          operation.organization.id,
          operation.collection.slug,
          operation.withPricings,
          false,
          requesterOf(this.actor)
        );
        return { organizationId: operation.organization.id, deleted: operation.collection.label, withPricings: operation.withPricings };
      }

      case 'delete_organization':
        return this.deleteOrganization(operation);
    }
  }

  /**
   * Deletes an organization and everything below it, the deepest first, so no
   * organization is ever left under a parent that is gone. The OrganizationService
   * call checks nothing about the caller, so the run does: the user must still be
   * the OWNER, and the tree must be the one the user confirmed.
   */
  private async deleteOrganization(operation: Extract<OrbitOperation, { type: 'delete_organization' }>) {
    const memberships: OrganizationMembershipRepository = container.resolve('organizationMembershipRepository');
    const organizations: OrganizationRepository = container.resolve('organizationRepository');
    const { id, label } = operation.organization;

    const membership: any = await memberships.findExistingMembership(this.actor.id, id);
    if (membership?.role !== 'OWNER') {
      throw new Error(`PERMISSION ERROR: Only the OWNER of "${label}" can delete it`);
    }
    const descendants = await organizations.findDescendants(id);
    const confirmed = new Set(operation.subOrganizations.map(organization => organization.id));
    if (descendants.length !== confirmed.size || descendants.some(descendant => !confirmed.has(descendant.id))) {
      throw new Error(`CONFLICT: The sub-organizations of "${label}" changed after the plan was made. Ask ORBIT for a new plan`);
    }

    const labels = new Map(operation.subOrganizations.map(organization => [organization.id, organization.label]));
    const deleted: string[] = [];
    const deepestFirst = [...descendants].sort((a, b) => b.ancestors.length - a.ancestors.length);
    try {
      for (const descendant of deepestFirst) {
        await this.organizationService.destroy(descendant.id);
        deleted.push(labels.get(descendant.id) ?? descendant.id);
      }
      await this.organizationService.destroy(id);
      deleted.push(label);
    } catch (err: any) {
      throw new PartialStepError(
        deleted.length ? `${deleted.length} organizations were deleted before this failed: ${String(err?.message ?? err)}` : String(err?.message ?? err),
        { deleted }
      );
    }
    return { deleted };
  }

  /** The user as the organization services expect the caller of a member change. */
  private async requester(organizationId: string): Promise<any> {
    return {
      id: this.actor.id,
      username: this.actor.username,
      role: this.actor.role,
      orgRole: await resolveOrgRole(this.organizationService, this.actor, organizationId),
    };
  }

  /**
   * The id of the organization a step acts on. One this run created is the
   * user's to manage by construction; an existing one is checked again now.
   */
  private async targetId(reference: OrbitOrgReference, action: string): Promise<string> {
    if ('ref' in reference) {
      const id = this.createdIds.get(reference.ref);
      if (!id) throw new Error(`NOT FOUND: "${reference.label}" was not created`);
      return id;
    }
    const role = await resolveOrgRole(this.organizationService, this.actor, reference.id);
    if (!canManage(role)) {
      throw new Error(`PERMISSION ERROR: You must be an OWNER or ADMIN of "${reference.label}" to ${action} it`);
    }
    return reference.id;
  }

  /**
   * People already in the organization are left alone, rather than failing the
   * whole batch: joining a new sub-organization brings its parent's managers
   * with it, and someone may have joined since the plan was made.
   */
  private async splitByMembership<T extends { userId: string }>(organizationId: string, users: T[]) {
    const fresh: T[] = [];
    const alreadyIn: T[] = [];
    for (const user of users) {
      const role = await this.organizationService.getUserOrgRole(user.userId, organizationId);
      (role === null ? fresh : alreadyIn).push(user);
    }
    return { fresh, alreadyIn };
  }
}

export default OrbitExecutorService;
