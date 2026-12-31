/**
 * Permission configuration for API routes
 * 
 * This file defines access control rules for both User API Keys and Organization API Keys.
 * 
 * Pattern matching:
 * - '*' matches any single path segment
 * - '**' matches any number of path segments (must be at the end)
 * 
 * Examples:
 * - '/users/*' matches '/users/john' but not '/users/john/profile'
 * - '/organizations/**' matches '/organizations/org1', '/organizations/org1/services', etc.
 */

import { RoutePermission } from "../types/permissions";

/**
 * Route permission configuration
 * 
 * Rules are evaluated in order. The first matching rule determines access.
 * If no rule matches, access is denied by default.
 */
export const ROUTE_PERMISSIONS: RoutePermission[] = [
  { path: "/consumption-terms", methods: ["GET","POST"], allowedUserRoles: ["USER","ADMIN"] },
  { path: "/consumption-terms/*", methods: ["GET","POST"], allowedUserRoles: ["USER","ADMIN"] },
  { path: "/anonymous-terms/*", methods: ["GET"], isPublic: true },
  { path: '/auth/config', methods: ['GET'], isPublic: true },
  { path: '/auth/identity/login', methods: ['GET'], isPublic: true },
  { path: '/auth/identity/callback', methods: ['GET'], isPublic: true },
  { path: '/auth/identity/session', methods: ['POST'], isPublic: true },
  { path: '/auth/identity/avatar', methods: ['GET'], isPublic: true },
  { path: '/auth/identity/logout', methods: ['POST'], isPublic: true },
  { path: '/auth/identity/link', methods: ['POST'], allowedUserRoles: ['USER', 'ADMIN'] },
  { path: '/.well-known/**', methods: ['GET'], isPublic: true },
  { path: '/oidc/requests/*', methods: ['GET', 'POST'], allowedUserRoles: ['USER', 'ADMIN'] },
  { path: '/oidc/authorize', methods: ['GET'], isPublic: true },
  { path: '/oidc/token', methods: ['POST'], isPublic: true },
  { path: '/oidc/jwks', methods: ['GET'], isPublic: true },
  { path: '/oidc/userinfo', methods: ['GET'], isPublic: true },
  { path: '/oauth/authorize', methods: ['GET', 'POST'], isPublic: true },
  { path: '/oauth/token', methods: ['POST'], isPublic: true },
  { path: '/oauth/register', methods: ['POST'], isPublic: true },
  { path: '/oauth/revoke', methods: ['POST'], isPublic: true },
  { path: '/oauth/requests/*', methods: ['GET', 'POST'], allowedUserRoles: ['USER', 'ADMIN'] },
  { path: '/oauth/grants', methods: ['GET'], allowedUserRoles: ['USER', 'ADMIN'] },
  { path: '/oauth/grants/*', methods: ['PUT', 'DELETE'], allowedUserRoles: ['USER', 'ADMIN'] },
  // ============================================
  // User Management Routes
  // ============================================
  {
    path: '/users/login',
    methods: ['POST'],
    isPublic: true,
  },
  // Login social (SSO UVUS, Google, …). Debe ir ANTES del catch-all /users/**:
  // las reglas se evalúan en orden y la primera que casa gana.
  {
    path: '/users/auth/sso/**',
    methods: ['GET'],
    isPublic: true,
  },
  {
    path: '/users/register',
    methods: ['POST'],
    isPublic: true,
  },
  {
    path: '/users/email-verification/verify',
    methods: ['POST'],
    isPublic: true,
  },
  {
    path: '/users/email-verification/resend',
    methods: ['POST'],
    isPublic: true,
  },
  {
    path: '/users/password/forgot',
    methods: ['POST'],
    isPublic: true,
  },
  {
    path: '/users/password/reset',
    methods: ['POST'],
    isPublic: true,
  },
  {
    path: '/users/*/refresh-token',
    methods: ['PUT'],
    allowedUserRoles: ['ADMIN'],
  },
  // User pricing/collection access queries (before general /users/**)
  {
    path: '/users/*/pricings',
    methods: ['GET'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },
  {
    path: '/users/*/collections',
    methods: ['GET'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },
  // API Keys management
  {
    path: '/users/*/api-keys',
    methods: ['GET', 'POST'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },
  {
    path: '/users/*/api-keys/*',
    methods: ['DELETE'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },
  {
    path: '/users/*/api-keys/*/revoke',
    methods: ['PUT'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },
  // User settings: /users/me/settings (own settings)
  {
    path: '/users/me/settings/**',
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },
  {
    path: '/users/**',
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },

  // ============================================
  { path: '/permalinks/**', methods: ['GET'], isPublic: true },
  { path: '/public/pricings/**', methods: ['GET'], isPublic: true },
  // Pricing Management Routes 
  // ============================================

  {
    path: '/pricings',
    methods: ['GET', 'PUT'], // Also allow updating pricings through /pricings endpoint for simplicity
    isPublic: true, // Allow public access to list pricings
  },
  // Pricing entity permissions (before general /pricings/** for GET)
  {
    path: '/pricings/*/*/permissions',
    methods: ['GET'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },
  {
    path: '/pricings/**',
    methods: ['GET'],
    isPublic: true,
  },
  {
    path: '/pricings/**',
    methods: ['POST', 'PUT', 'DELETE', 'PATCH'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },

  // Forking a pricing into another organization. PricingService.forkPricing does its
  // own authorization (source visibility + target org CREATE); this only requires login.
  {
    path: '/pricing-forks',
    methods: ['POST'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },

  {
    path: '/pricing-optima/*/*/*',
    methods: ['POST'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },

  // The version graph of a pricing. PricingService.graph reads every lane with the
  // visibility rules of show(), so it is public like reading a pricing.
  {
    path: '/pricing-graphs/*/*',
    methods: ['GET'],
    isPublic: true,
  },

  // The datasheet of a pricing (beta, so it needs a signed-in user with beta features).
  // PricingDatasheetService reads it with the pricing's visibility rule and writes it
  // with PUT on the pricing; this only requires login.
  {
    path: '/pricing-datasheets/*/*',
    methods: ['GET', 'PUT', 'DELETE'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },

  // Following a pricing to be notified of new versions. PricingFollowService applies the
  // pricing's visibility rule; this only requires login.
  {
    path: '/pricing-follows/*/*',
    methods: ['GET', 'PUT', 'DELETE'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },

  // Other services' calls to users' own AI models: public because AiProviderService checks
  // the session token itself. The settings live under /users/me/settings/** above.
  {
    path: '/ai-gateway/*/*/session',
    methods: ['GET'],
    isPublic: true,
  },
  {
    path: '/ai-gateway/*/*/chat/completions',
    methods: ['POST'],
    isPublic: true,
  },

  // The user's own favorite pricings. PricingFavoriteService applies the pricing's
  // visibility rule; this only requires login.
  {
    path: '/pricing-favorites',
    methods: ['GET'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },
  {
    path: '/pricing-favorites/*',
    methods: ['GET', 'PUT', 'DELETE'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },

  // Pull requests of pricings. PricingPullRequestService checks who may read the pricing,
  // propose to it and maintain it, and only web sessions are served; this only requires login.
  {
    path: '/pricing-pull-requests',
    methods: ['GET', 'POST'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },
  {
    path: '/pricing-pull-requests/**',
    methods: ['GET', 'POST', 'PUT'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },

  // What an anonymous link shows, to anyone (its credentials are dropped before
  // authentication). PricingAnonymousLinkService answers alike for every token
  // that shows nothing.
  { path: '/anonymous-pricings/*', methods: ['GET'], isPublic: true },
  { path: '/anonymous-pricings/*/configuration-space', methods: ['GET'], isPublic: true },
  { path: '/anonymous-pricings/*/yaml', methods: ['GET'], isPublic: true },

  // Managing the anonymous links of a pricing. PricingAnonymousLinkService checks
  // that the caller may edit the pricing; this only requires login.
  {
    path: '/pricing-anonymous-links',
    methods: ['GET', 'POST'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },
  {
    path: '/pricing-anonymous-links/*',
    methods: ['DELETE'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },

  // ============================================
  // Collection Management Routes
  // ============================================

  // Collection entity permissions
  {
    path: '/collections/*/*/permissions',
    methods: ['GET'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },
  {
    path: '/collections/**',
    methods: ['GET'],
    isPublic: true, // Allow public access to view collections
  },
  {
    path: '/collections/**',
    methods: ['POST', 'PUT', 'DELETE', 'PATCH'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },

  // The caller's own collection uploads (ZIPs added in the background).
  // CollectionImportService shows each user only theirs.
  {
    path: '/collection-imports',
    methods: ['GET'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },
  {
    path: '/collection-imports/*',
    methods: ['GET'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },

  // ============================================
  // Organizations and Groups Routes
  // ============================================
  {
    path: '/orgs/invitations/preview/*',
    methods: ['GET'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },
  {
    path: '/orgs/join/*',
    methods: ['POST'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },
  // Get current user's organizations: no org-context required.
  {
    path: '/users/me/orgs',
    methods: ['GET'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },
  // Org creation/listing: no org-context required.
  {
    path: '/orgs/public',
    methods: ['GET'],
    isPublic: true,
  },
  {
    path: '/orgs',
    methods: ['GET', 'POST'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },
  // Public org read access (unauthenticated users can view org details and members).
  {
    path: '/orgs/*/members',
    methods: ['GET'],
    isPublic: true,
  },
  {
    path: '/orgs/*/members',
    methods: ['POST', 'PUT'],
    allowedUserRoles: ['ADMIN', 'USER'],
    allowedOrganizationRoles: ['OWNER', 'ADMIN'],
  },
  {
    path: '/orgs/*',
    methods: ['GET'],
    isPublic: true,
  },
  // The tree of a branch is public too: every organization in it already has a
  // public page, and the caller's memberships only decide which nodes are marked
  // as open to them.
  {
    path: '/orgs/*/hierarchy',
    methods: ['GET'],
    isPublic: true,
  },
  // Handing an organization over is owner-only. The service checks that the
  // caller's own seat is the owner's, since it is that seat being given away.
  {
    path: '/orgs/*/owner',
    methods: ['PUT'],
    allowedUserRoles: ['ADMIN', 'USER'],
    allowedOrganizationRoles: ['OWNER'],
  },
  // Re-parenting is owner-only. This guard covers the organization being moved;
  // ownership of the destination is checked by the service, which is where the
  // other end of the move is known.
  {
    path: '/orgs/*/parent',
    methods: ['PUT'],
    allowedUserRoles: ['ADMIN', 'USER'],
    allowedOrganizationRoles: ['OWNER'],
  },
  // Bulk child creation is restricted to managers of the parent organization.
  {
    path: '/orgs/*/children',
    methods: ['POST'],
    allowedUserRoles: ['ADMIN', 'USER'],
    allowedOrganizationRoles: ['OWNER', 'ADMIN'],
  },
  // Entity permission management is OWNER/ADMIN.
  {
    path: '/orgs/*/permissions',
    methods: ['GET'],
    allowedUserRoles: ['ADMIN', 'USER'],
    allowedOrganizationRoles: ['OWNER', 'ADMIN', 'MEMBER'],
  },
  {
    path: '/orgs/*/permissions',
    methods: ['POST', 'PUT'],
    allowedUserRoles: ['ADMIN', 'USER'],
    allowedOrganizationRoles: ['OWNER', 'ADMIN'],
  },
  {
    path: '/orgs/*/permissions/**',
    methods: ['DELETE'],
    allowedUserRoles: ['ADMIN', 'USER'],
    allowedOrganizationRoles: ['OWNER', 'ADMIN'],
  },
  // Service tree (beta, also behind requireBetaFeatures): members read it, OWNER/ADMIN replace it.
  {
    path: '/orgs/*/services',
    methods: ['GET'],
    isPublic: true,
  },
  {
    path: '/orgs/*/services',
    methods: ['PUT'],
    allowedUserRoles: ['ADMIN', 'USER'],
    allowedOrganizationRoles: ['OWNER', 'ADMIN'],
  },
  // Read-only legacy service documents.
  { path: '/orgs/*/services/documents/*', methods: ['GET'], isPublic: true },
  // Reading the organization as one of its members is for its owners and admins
  // (the service also checks it, and that the one looked at is a member).
  {
    path: '/orgs/*/member-views/**',
    methods: ['GET'],
    allowedUserRoles: ['ADMIN', 'USER'],
    allowedOrganizationRoles: ['OWNER', 'ADMIN'],
  },
  // Everything under /orgs/:organizationId/** requires membership context.
  // Global ADMIN bypasses membership checks.
  {
    path: '/orgs/**',
    methods: ['GET'],
    allowedUserRoles: ['ADMIN', 'USER'],
    allowedOrganizationRoles: ['OWNER', 'ADMIN', 'MEMBER'],
  },
  {
    path: '/orgs/**',
    methods: ['POST', 'PUT', 'DELETE', 'PATCH'],
    allowedUserRoles: ['ADMIN', 'USER'],
    allowedOrganizationRoles: ['OWNER', 'ADMIN'],
  },
  // Only OWNER/ADMIN can manage org members.
  {
    path: '/orgs/*/members/**',
    methods: ['POST', 'PUT', 'DELETE', 'PATCH'],
    allowedUserRoles: ['ADMIN', 'USER'],
    allowedOrganizationRoles: ['OWNER', 'ADMIN'],
  },
  // Invitations management is OWNER/ADMIN.
  {
    path: '/orgs/*/invitations/**',
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
    allowedUserRoles: ['ADMIN', 'USER'],
    allowedOrganizationRoles: ['OWNER', 'ADMIN'],
  },

  // ============================================
  // Notification Routes
  // ============================================
  // SSE stream endpoint: EventSource cannot set headers, so the token is passed
  // as a query parameter. The controller handles its own authentication.
  {
    path: '/notifications/stream',
    methods: ['GET'],
    isPublic: true,
  },
  {
    path: '/notifications/**',
    methods: ['GET', 'PUT', 'DELETE'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },

  // ============================================
  // ORBIT assistant
  // ============================================
  // Conversations and plans belong to the signed-in user; the service answers 404
  // for anyone else's. Every change ORBIT makes is checked again against the
  // user's organization roles when the plan runs.
  {
    path: '/orbit/**',
    methods: ['GET', 'POST', 'DELETE'],
    allowedUserRoles: ['ADMIN', 'USER'],
  },

  // ============================================
  // Health Check (Public)
  // ============================================
  {
    path: '/healthcheck',
    methods: ['GET'],
    isPublic: true, // No authentication required
  },
  {
    path: '/healthcheck/ready',
    methods: ['GET'],
    isPublic: true, // Status page and load balancers
  },

  // ============================================
  // Cache Management Routes
  // ============================================
  {
    path: '/cache/**',
    methods: ['GET', 'POST'],
    isPublic: true,
  },
];

/**
 * Default denial message when no permission is granted
 */
export const DEFAULT_PERMISSION_DENIED_MESSAGE = 'You do not have permission to access this resource';
