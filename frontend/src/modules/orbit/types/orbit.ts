import type { Reasoning } from '../../ai-models/utils/ai-models';

export type OrbitPlanStatus =
  | 'PENDING'
  | 'EXECUTING'
  | 'COMPLETED'
  | 'PARTIAL'
  | 'FAILED'
  | 'CANCELLED'
  | 'SUPERSEDED';

export type OrbitStepStatus = 'PENDING' | 'DONE' | 'FAILED' | 'SKIPPED';

export type OrbitOrgReference = { id: string; label: string } | { ref: string; label: string };

export type OrbitAccess = 'GET' | 'PUT' | 'DELETE' | 'CREATE';

type OrbitPerson = { userId: string; username: string; identifier: string };

export interface OrbitAiModelChoice {
  providerId: string;
  provider: string;
  model: string;
  reasoning: Reasoning;
}

export type OrbitOperation =
  | {
      type: 'change_term';
      organization: { id: string; label: string };
      input: Record<string, unknown>;
      description: string;
    }
  | {
      type: 'create_organization';
      ref: string;
      displayName: string;
      description: string | null;
      parent: OrbitOrgReference | null;
    }
  | {
      type: 'update_organization';
      organization: { id: string; label: string };
      displayName?: string;
      description?: string | null;
    }
  | {
      type: 'add_members';
      organization: OrbitOrgReference;
      members: Array<{ userId: string; username: string; identifier: string; role: 'ADMIN' | 'MEMBER' }>;
    }
  | {
      type: 'invite_users';
      organization: OrbitOrgReference;
      users: Array<{ userId: string; username: string; identifier: string }>;
      /** Missing in plans made before invitations carried a role: MEMBER. */
      role?: 'ADMIN' | 'MEMBER';
    }
  | {
      type: 'create_invitation_link';
      organization: OrbitOrgReference;
      expiresInDays: number;
      maxUses: number | null;
      /** Missing in plans made before invitation links carried a role: MEMBER. */
      role?: 'ADMIN' | 'MEMBER';
    }
  | {
      type: 'change_member_roles';
      organization: { id: string; label: string };
      changes: Array<OrbitPerson & { from: 'ADMIN' | 'MEMBER'; to: 'ADMIN' | 'MEMBER' }>;
    }
  | {
      type: 'remove_members';
      organization: { id: string; label: string };
      members: Array<OrbitPerson & { role: 'ADMIN' | 'MEMBER' }>;
    }
  | {
      type: 'revoke_invitations';
      organization: { id: string; label: string };
      invitations: Array<{ id: string; code: string }>;
    }
  | {
      type: 'move_organization';
      organization: { id: string; label: string };
      from: { id: string; label: string } | null;
      to: { id: string; label: string } | null;
    }
  | {
      type: 'set_ai_model';
      feature: { id: string; label: string };
      /** Null is SPHERE's own model. */
      from: OrbitAiModelChoice | null;
      to: OrbitAiModelChoice | null;
    }
  | {
      type: 'transfer_ownership';
      organization: { id: string; label: string };
      newOwner: OrbitPerson;
      subOrganizations: number;
    }
  | {
      type: 'set_permissions';
      organization: { id: string; label: string };
      changes: Array<
        OrbitPerson & {
          resourceType: 'pricing' | 'collection';
          resourceSlug: string | null;
          resourceLabel: string;
          access: OrbitAccess[];
          previous: OrbitAccess[] | null;
        }
      >;
    }
  | {
      type: 'publish_pricing';
      organization: { id: string; label: string };
      attachment: { id: string; filename: string };
      pricingName: string;
      version: string;
      existing: { slug: string } | null;
      private: boolean;
      collection: { id: string; slug: string; label: string } | null;
    }
  | {
      type: 'set_pricing_visibility';
      organization: { id: string; label: string };
      changes: Array<{ slug: string; label: string; version: string | null; private: boolean }>;
    }
  | {
      type: 'fork_pricing';
      organization: { id: string; label: string };
      source: {
        organizationId: string;
        organizationLabel: string;
        slug: string;
        label: string;
        version: string;
      };
      name: string;
    }
  | {
      type: 'create_collection';
      organization: { id: string; label: string };
      name: string;
      description: string | null;
      private: boolean;
      pricings: Array<{ slug: string; label: string }>;
    }
  | {
      type: 'update_collection_pricings';
      organization: { id: string; label: string };
      collection: { slug: string; label: string };
      add: Array<{ slug: string; label: string }>;
      remove: Array<{ slug: string; label: string }>;
    }
  | {
      type: 'mark_notifications_read';
      all: boolean;
      count: number;
      notifications: Array<{ id: string; title: string }>;
    }
  | {
      type: 'update_notification_preferences';
      changes: Array<{
        kind: string;
        label: string;
        from: { email: boolean; inbox: boolean };
        to: { email: boolean; inbox: boolean };
      }>;
    }
  | {
      type: 'update_profile';
      changes: Array<{ field: string; label: string; from: string; to: string }>;
    }
  | {
      type: 'delete_pricing_versions';
      organization: { id: string; label: string };
      pricing: { slug: string; label: string };
      versions: string[];
      remaining: number;
    }
  | {
      type: 'delete_pricing';
      organization: { id: string; label: string };
      pricing: { slug: string; label: string };
      versions: number;
      followers: number;
      collection: string | null;
    }
  | {
      type: 'delete_collection';
      organization: { id: string; label: string };
      collection: { slug: string; label: string };
      withPricings: boolean;
      pricings: Array<{ slug: string; label: string }>;
    }
  | {
      type: 'delete_organization';
      organization: { id: string; label: string };
      subOrganizations: Array<{ id: string; label: string }>;
      pricings: number;
      collections: number;
      members: number;
      invitations: number;
    };

export interface OrbitPlanStep {
  id: string;
  description: string;
  operation: OrbitOperation;
  status: OrbitStepStatus;
  result?: Record<string, any> | null;
  error?: string | null;
}

export interface OrbitPlan {
  id: string;
  conversationId: string;
  summary: string;
  source: 'chat' | 'file' | 'mcp';
  status: OrbitPlanStatus;
  steps: OrbitPlanStep[];
  warnings: string[];
  ignoredRows: Array<{ row: number; reason: string }>;
  /** Set on plans that are hard to undo: the text to type before confirming. */
  confirmationPhrase?: string | null;
  confirmedAt?: string | null;
  completedAt?: string | null;
  createdAt?: string;
}

export interface OrbitMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  planId: string | null;
  attachment: { id: string; filename: string; size: number } | null;
  createdAt: string;
}

export interface OrbitConversationSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrbitConversation extends OrbitConversationSummary {
  messages: OrbitMessage[];
  plans: OrbitPlan[];
}

export interface OrbitAttachmentInput {
  filename: string;
  content: string;
}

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
  | { type: 'done'; plan: OrbitPlan }
  | { type: 'error'; error: string };

/** What the server reports while ORBIT works on a message. */
export type OrbitTurnEvent =
  | { type: 'accepted'; message: OrbitMessage; title: string }
  | { type: 'status'; label: string; tool?: string }
  | { type: 'delta'; text: string }
  | { type: 'reset' }
  | { type: 'done'; messages: OrbitMessage[]; plan: OrbitPlan | null }
  | { type: 'error'; error: string; code?: string };

/** A problem the editor's linter found, sent with an editor message so ORBIT can explain or fix it. */
export interface OrbitEditorProblem {
  line: number;
  severity: 'error' | 'warning' | 'info';
  message: string;
}

/** An earlier message of the editor conversation, as text only. */
export interface OrbitEditorHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** The pricing as ORBIT would leave it, already validated by SPHERE. */
export interface OrbitEditorProposal {
  yaml: string;
  /** How many changes (patch operations or text edits) it applies. */
  changes: number;
}

export interface OrbitEditorReply {
  reply: string;
  proposal: OrbitEditorProposal | null;
  /** Something the user should know about the proposal, such as problems it leaves. */
  notice: string | null;
}

/** Where a suggestion starts: the pricing in the editor, or the product's description alone. */
export type OrbitSuggestionBasis = 'document' | 'scratch';

export type OrbitPricingStrategy = 'demand-driven' | 'penetration' | 'skimming';

export type OrbitReviewStatus = 'pass' | 'warn' | 'fail' | 'tip' | 'skip';

/** One check of SPHERE's review of a pricing against the pricing design method. */
export interface OrbitReviewCheck {
  id: string;
  title: string;
  status: OrbitReviewStatus;
  findings: Array<{ severity: 'error' | 'warning' | 'suggestion'; message: string }>;
}

/** SPHERE's review of a pricing with the method its suggestions follow (no language model). */
export interface OrbitPricingReview {
  plans: Array<{ name: string; price: number | string | null; unit: string | null }>;
  addOns: Array<{ name: string; price: number | string | null; unit: string | null; availableFor: string[]; dependsOn: string[] }>;
  commonFeatures: string[];
  keyFeatures: Array<{ feature: string; from: string }>;
  growingLimits: string[];
  unreachableFeatures: string[];
  /** The groups of features, in the order users see them (left out by an API older than the web app). */
  tags?: Array<{ tag: string; features: number }>;
  /** Every feature in the recommended order, by tag; null when they already follow it. */
  featureOrder?: Array<{ tag: string | null; features: string[] }> | null;
  configurationSpace: { size: number; exact: boolean };
  checks: OrbitReviewCheck[];
}

export interface OrbitSuggestionRequest {
  basis: OrbitSuggestionBasis;
  /** The pricing in the editor: required to start from it, optional from scratch. */
  yaml?: string;
  description: string;
  strategy?: OrbitPricingStrategy;
  costs?: string;
  history: OrbitEditorHistoryMessage[];
}

export interface OrbitSuggestionReply extends OrbitEditorReply {
  /** The review of the pricing in the editor (null from scratch or when it is not valid) and of the proposal. */
  review: { before: OrbitPricingReview | null; after: OrbitPricingReview | null };
}
