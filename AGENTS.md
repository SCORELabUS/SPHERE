# SPHERE Agents

## Project Structure

- **api/** — Express + MongoDB + Redis backend (TypeScript)
- **frontend/** — React + Vite + TailwindCSS v4 frontend
- Package manager: **pnpm** (not npm/yarn)

## Developer Commands

```bash
pnpm run install    # Install dependencies for both packages
pnpm run dev        # Run API + Vite dev servers concurrently (from root)
pnpm run dev:setup  # Run MongoDB and Redis containers locally with Docker Compose. Also seeds MongoDB with test data. It must be run BEFORE dev commands.
pnpm run test       # Run API tests (vitest) then reseed MongoDB
pnpm run build      # Build both frontend and api
```

## Running Single Test / Package

```bash
cd api && npx vitest --run --test-name-pattern "<pattern>"
```

## Prerequisites (required for dev and tests)

- **MongoDB** — must be running with a seeded database
- **MiniZinc** — required for analytics/pricing optimization; must have `gecode` solver available

  If analytics return 500, verify with:
  ```bash
  minizinc --solvers  # gecode must appear in output
  ```

## Important Quirks

- `test` script runs `seed:mongo-local:small` **after** tests to reset state
- Tests run sequentially (`fileParallelism: false` in vitest.config.ts)
- API entry point: `api/src/main/backend.ts`
- Migrations auto-run via `npx migrate up` in `dev:api` script
- API uses `ts-migrate-mongoose` for MongoDB migrations
- `api/scripts/link-zip-uploads-to-collections.ts` links pricings of ZIP uploads made before the bulk upload stored their collection: a dry run by default (`npx tsx --tsconfig tsconfig.json scripts/link-zip-uploads-to-collections.ts` from `api/`), `--apply` links only the unambiguous ones. It is not a migration that runs by itself.
- The API is rate limited (`api/src/main/middlewares/RateLimitMiddleware.ts`), with counters in Redis: 300 requests every 10 seconds per user or, without one, per IP (`RATE_LIMIT_MAX_REQUESTS`, `RATE_LIMIT_WINDOW_SECONDS`), and 10 every 5 minutes per address and account on login, registration and password reset (`AUTH_RATE_LIMIT_MAX_REQUESTS`, `AUTH_RATE_LIMIT_WINDOW_SECONDS`). A value of 0 turns a limiter off. Both are off under Vitest unless set explicitly, and requests go through if Redis is down.
- Pricings use optimistic concurrency. `GET /pricings/{org}/{slug}` returns `ETag: "<pricingId>.<revision>"`; the revision lives on `PricingIdentity` and moves on with every write to any version (`refreshIdentities` in `PricingMongoose.ts`, plus `PricingRepository.create`/`bumpRevisions` where no middleware runs). `PUT`/`DELETE` on the pricing or a version and `POST` of a version accept `If-Match`: `PricingRepository.claimRevision` checks it and claims the revision in one conditional update before the write, so a stale tag gets 412 and changes nothing. The revision also moves with private versions, so only callers who may read the private versions (`_canSeePrivateVersions`) get an `ETag`, and for anyone else no tag matches (only `*`). Without `If-Match` writes behave as before (ORBIT never sends one); `PRICING_REQUIRE_IF_MATCH=true` makes it required on `PUT`/`DELETE` (428), off by default. Revision-bearing reads and the full pricing-service mutation (including writes without If-Match) share a queue by pricingId in `utils/pricing-revision-lock.ts`, so a GET cannot pair a claimed revision with content that has not been written. This queue is shared across service instances in the current single API process; before running multiple API processes, replace it with cross-process coordination or transactions. The guard is always released on errors.
- NGINX also limits each IP (`nginx/*/nginx.conf`): 50 requests/s with bursts of 100 on `/api/v1`, and 20/s with bursts of 40 on `/harvey-api`, answering 429. It is the barrier against floods; the per-user limits are the API's.

## Self-hosted deployment

- `docker/self-hosted` runs SPHERE from the published `sphere-api` and `sphere-client` images (`SPHERE_VERSION`, default `latest`), with MongoDB, Redis and nginx; the AI services join with `--profile ai`. `.env.example` lists its variables: `SPHERE_URL` sets `SERVER_HOST`, `SPHERE_PUBLIC_URL` and `FRONTEND_URL`, and `MONGO_ROOT_PASSWORD`, `MONGO_PASSWORD` and `JWT_SECRET` are required. MongoDB's API user is created by `api/init-mongo.sh` on the first start.
- `ENVIRONMENT=production` there, so sign-up needs Brevo to send the verification email; without it, accounts are verified by hand in MongoDB. nginx resolves `harvey` per request, so it starts without the `ai` profile.
- The guides live in the documentation site (`isa-group/sphere-docs`, `docs/api/sphere/self-hosting/`): local demo, deployment, AI assistants and configuration reference. Keep them in step with the kit and the README.
- `scripts/pin-ai-images.sh` also pins the AI services in `docker/self-hosted/docker-compose.yml`.

## ORBIT assistant

- Lives in `api/src/main/services/orbit/` and is served under `/api/v1/orbit/**`. The model only reads (query tools) and proposes plans; `OrbitPlanService` validates them by code and `OrbitExecutorService` applies a confirmed plan with the user's own permissions, re-checked per step.
- Configured with `ORBIT_OPENAI_API_KEY` (falls back to `HARVEY_API_KEY`, then `OPENAI_API_KEY`), `ORBIT_OPENAI_MODEL` (default `gpt-5-nano`) and optionally `ORBIT_OPENAI_BASE_URL`. The Compose files set `ORBIT_OPENAI_BASE_URL`, HARVEY's `OPENAI_BASE_URL` and the MCP server's `AMINT_LLM_BASE_URL` from one `OPENAI_BASE_URL` (default `https://api.openai.com/v1`, never empty: the OpenAI SDK would take an empty value as the URL), for self-hosted OpenAI-compatible models (README, "Using a self-hosted, OpenAI-compatible model"). Without a key, `GET /orbit/status` reports `available: false` and messages answer 503.
- In production ORBIT uses HARVEY's OpenAI key (see the docker-compose files), so both share its rate limits and spending. `ORBIT_MAX_MESSAGES_PER_MINUTE` (default 20) caps the messages of all ORBIT users together to leave room for HARVEY; each user is also limited to 30 messages every 10 minutes and to `ORBIT_MESSAGES_PER_HOUR` (10) messages an hour, shown as `maxOrbitMessages` in SPHERE's pricing (`frontend/public/pricing/SPHERE.yml`). Past the hourly limit the refusal points to the user's own Claude or ChatGPT through the plugin at https://github.com/SCORELabUS/sphere-orbit-plugin (`ORBIT_SKILL_URL` overrides it; set empty, the refusal points to the MCP server, which has no such limit since it calls no model).
- A conversation is one MongoDB document (16 MB cap, files included): new messages are refused with 409 past 12 MB, or 4 MB of files.
- Phase 2 (teams and permissions) adds role changes, removals, invitation revocations, moves, ownership transfer and pricing/collection permissions, plus the `list_resources`, `who_can_access` and `get_member_access` review tools. Role changes and removals act on the direct membership; an inherited role is changed in the parent. Revocations are checked against the organization's own invitations, because `OrganizationService.revokeInvitation` accepts any id.
- An ownership transfer goes alone in its plan, which stores a `confirmationPhrase` (the organization's name); `POST /orbit/plans/:id/confirm` needs it back in `confirmation`.
- Phase 3 (pricings and collections) lives in `orbitPricingTools.ts` (read tools), `orbitPricingSteps.ts` (plan validation, with the same `PermissionEngine` checks the API makes) and `orbitPricingDiff.ts` (version comparison). Executed steps call `PricingService`/`PricingCollectionService`, which check permissions again. Pricing YAML is always parsed from text with `retrievePricingFromText`: `retrievePricingFromPath` can rewrite the file it reads.
- Phase 4 (account and notifications) lives in `orbitAccountTools.ts` (read tools) and `orbitAccountSteps.ts` (plan validation). It only touches the user's own notifications, notification preferences and public profile, through `NotificationService` and `UserSettingsService`; social links are checked with the same `isValidSocialUrl` as the settings endpoint.
- Phase 5 (deletions) lives in `orbitDeletionSteps.ts`. A deletion plan holds nothing else and stores a `confirmationPhrase` (the name of what goes, or `delete N items`). Deleting an organization takes being its OWNER and deletes its whole tree, deepest first, because `OrganizationService.destroy` checks no permissions and leaves sub-organizations behind; the run fails if the tree changed after the plan.
- Phase 6 (MCP) lives in `OrbitMcpService.ts` and is served at `POST /api/v1/orbit/mcp` with the official SDK (`@modelcontextprotocol/sdk`, stateless Streamable HTTP). It only takes user API keys (`x-api-key`) and calls no language model: it runs ORBIT's tools through `OrbitToolRunner.runParsed`, leaves `propose_plan` plans in a conversation with `channel: 'mcp'` (plan `source: 'mcp'`, with the `apiKeyId` that proposed it). `confirm_plan` applies a plan only with that same key, through `OrbitService.confirmPlan` (phrase, daily allowance and confirmation limit as in the web). An `initialize` opens a session (in memory, bound to the user and the key, closed after 30 idle minutes, answers as SSE); when the client supports elicitation, SPHERE asks the user in a dialog the model cannot answer, and the phrase of deletions and handovers is typed there. Requests without a session stay stateless and answer in JSON; then the assistant's call confirms, with the phrase the user typed. Plans can still be confirmed in the web. The key's scopes bound every organization named in the arguments and filter `list_my_organizations` and `search_pricings`: VIEW only reads, and ownership transfer, moves and organization deletions need ALL. The tools also read with the key, as the REST API does (`OrbitActor.apiKey`, applied by `resolveOrgRole` and by the services through `requesterOf`): a VIEW scope acts as a plain MEMBER, MANAGEMENT at most as an ADMIN, and a global ADMIN gets no bypass, so private versions and private collections only reach the assistant where the key's user may read them as such. For an assistant that needs private reads without write power, use a dedicated member account granted GET on the specific pricings or collections, with a VIEW key of that account (or a MANAGEMENT key if write power is acceptable).
- Private versions and private collections are read by one rule, `policies/privateReadRule.ts` (`PermissionService.privateReader` / `canReadPrivateVersions`, first written for private permanent links): OWNER/ADMIN of the organization, a global ADMIN with a token, or GET on the pricing or its collection (or on the collection), with API keys limited as above. Listings, show, configuration space, forks, follows and their notifications, ZIP downloads, write responses, permissions endpoints and ORBIT use it; a pricing whose versions are all private answers like a missing one to anyone else. Permissions in listings are matched by organization and slug (`pricingKeys`, `collectionKeys`), never by slug alone.
- New operations for later phases are added as tools in `OrbitTools.ts`, plan operations in `types/models/Orbit.ts`, validation in `OrbitPlanService` and execution in `OrbitExecutorService`.

## MCP OAuth

- `OAuthService` implements the MCP SDK OAuth provider; `OAuthRoutes` mounts the SDK protocol handlers under `/api/v1/oauth`. DCR is supported; CIMD is not advertised or fetched.
- `OAUTH_ISSUER_URL` overrides the public origin (otherwise `FRONTEND_URL`, then `http://localhost:5173`). The issuer must match the externally reachable origin; discovery is served at `/.well-known/oauth-authorization-server` and both root/path-specific protected-resource URLs. nginx and Vite proxy these documents to the API.
- OAuth is only accepted by `/orbit/mcp`: opaque `sph_oat_` access tokens live for one hour; rotating `sph_ort_` refresh tokens live for 30 days. Mongo stores hashes only, checks grant revocation on every request and retains spent refresh hashes until expiry to detect replay. Redis stores consent requests (10 minutes) and authorization codes (5 minutes), consumed atomically. The grant (the "connected application") is only created when its code is exchanged, so an approval whose code is never used leaves nothing behind.
- `/oauth/requests/*` and `/oauth/grants*` require a SPHERE web session, never an API key or OAuth token. Consent selects organization scopes with the shared selectors in `modules/core/components`. `/oauth/consent` preserves its request across password and SSO login in sessionStorage. Settings → Connected applications groups Claude and ChatGPT/Codex authorizations, offers OAuth setup guides, and edits or revokes each connection. `PUT /oauth/grants/:grantId` replaces the owner's active grant scopes with the same membership validation as consent, without rotating tokens or extending expiry; existing MCP sessions take the new scopes on their next request. Client-name grouping is display-only, not a verified application identity.
- MCP plans use namespaced `credentialId` (`oauth:<grantId>` or `api-key:<keyId>`); legacy `apiKeyId` plans remain confirmable by their original API key. Both credentials share the same MCP scopes and per-user rate limiter.
- No clients, grants or tokens are seeded; the seeder initializes the empty indexed OAuth collections. Run migration `20261024120000-create-oauth-collections` for existing databases.
- `/api/src/test/oauth.test.ts` covers discovery, DCR, PKCE, audience binding, single-use codes, refresh replay, consent ownership, grant revocation and MCP credential isolation. Run integration tests only against `DATABASE_NAME=sphere_scratch`, Mongo 27018 and Redis 6378: the shared test harness drops its selected database.

## Beta features

- Users opt in from Settings → Beta features, stored as `settings.betaFeatures` (default `false`) and changed with `PUT /users/me/settings/beta-features` (`{ enabled }`). It is one switch for every beta feature.
- Frontend: register each unfinished feature in `frontend/src/modules/beta/config/betaFeatures.ts` (it is then listed in the settings section), wrap its UI in `<BetaGate feature="...">` or check `useBetaFeature('...')`, and mark it with `<BetaBadge />`. When it graduates, delete its entry and the compiler points at every gate left.
- API: guard beta routes with `requireBetaFeatures` (403 when off) from `middlewares/BetaFeaturesMiddleware.ts`; inside services (e.g. ORBIT tools) check `hasBetaFeatures(user)`.

## Organization services (beta)

- An organization's Services tab (beta feature `organization-services`) shows the services it offers as a tree, like Helena's: each service is autonomous ("Aut"), dependent ("Dep", on the provider's functionality or on an account) or of any kind the organization makes up (`kind` and `dependency` are free text of up to 40 characters; the known values are stored in capitals, and empty means not classified), and links pricings of the organization by `pricingId`, so links survive renames and collection moves.
- One `serviceTrees` document per organization (`ServiceTreeMongoose`, migration `20261104120000-create-service-trees`), a flat list of nodes with `parentId`; siblings keep the list order. `GET /orgs/:id/services` is for members, `PUT` (OWNER/ADMIN) replaces the whole tree with the `revision` it was based on (409 if stale). `ServiceTreeService` validates ids, parents, cycles, depth and sizes, and that linked pricings are live pricings of the organization; organizations deleted through `OrganizationService.destroy` take their tree with them.
- Linked pricings are named through the organization's pricing listing with the caller's permissions (which returns `pricingId`), so a member never sees the name of a pricing they cannot list; they only see how many are hidden.
- View mode (everyone; the only mode for members) shows the tree on the left and the picked service on the right (`ServiceDetail`, read-only). OWNER/ADMIN also get Edit, with two shapes: Tree, an outline (`ServiceOutline`) where names are typed in place, the type is picked from the row (`KindPicker`), details and pricings open under the row, and services nest with Enter/Tab/Shift+Tab/Alt+arrows, the row menu (including Move to…) or dragging; and JSON. Edit mode works on a local copy with undo/redo (Ctrl+Z, Ctrl+Shift+Z, also while typing a name); `components/services/tree.ts` holds the pure tree operations. It saves in one go, leaving the tab with unsaved changes asks first, and it marks what was added, changed and removed since the last save (`diffTrees`).
- The JSON shape shows the same tree as JSON text (`services/treeJson.ts`): nested `services`, lowercase `kind`/`dependency`, `pricings` by slug (pricingId when a slug is ambiguous or unknown). Every valid change of the text reaches the tree at once; errors keep the last valid tree and block saving.
- Each service has `interfaces`, the ways it is used, shown like Helena: an "Interfaces N +M pending" group under the service in the tree, with each interface's channel tag (Int, Prog, Conv, Agent, Event), and an Interfaces tab of cards by channel in its details; Edit has an Interfaces panel in each row. An interface has `name`, `channel` (free text; the known ones in capitals), `pending`, `description` and `mechanisms`, and keeps any other field (e.g. `quote` with its `source`, shown as a quote with its link). The taxonomy lives in `services/interfaces.ts`: a new channel is one entry in `CHANNELS`, an unlisted channel still shows with its own name, and new fields show in the cards without code changes. The tree's "Pricing" row reads "N plans · M add-ons" from the linked pricing's analytics (`plans`/`addOns` in the response).
- Each service also has `links`, pages that answer questions about its terms (refunds, cancellation, SLA...): `url` (absolute http/https only, checked in `ServiceTreeService.parseLinks` and in `services/links.ts`), `title`, `topic` (free text, kept as written) and `description`, plus any other field, kept like an interface's. The tree shows a "Links N" group under the service, its details have a Links tab grouped by topic (opened in a new tab with `rel="noreferrer noopener"`), and Edit has a Links panel in each row (`LinkEditor`); Save waits until every link has a valid address.
- Any other key of a service in the JSON is a free attribute, stored in the node's `attributes` (validated in `ServiceTreeService.parseAttributes`, names in `RESERVED_ATTRIBUTES` refused) and listed in its details. A new kind of data (e.g. `customers`) can start there with no schema change; give it a field and UI of its own only when it needs one.

## Organization "View as" (member and visitor previews)

- Only an organization's OWNER and ADMIN get "View as" on its page (`ViewAsMenu`, `canPreviewOrganization`): **Member** first, then **Visitor**. Member is **any plain member** by default: the MEMBER role and no permission of their own, which is what every member sees at least, so it needs no member to exist. The banner can also pick one plain member (by username) to see it with their own permissions. The view lives in the URL (`?view=member`, `?view=member&as=<userId>`, `?view=visitor`; `modules/organization/utils/view-as.ts`), so a reload keeps it and Back leaves it; an `as` that is not a plain member falls back to any member. For a plain MEMBER and for anyone outside the organization the parameters change nothing. A cream banner in the sticky tab bar (`ViewAsBanner`) switches between Member and Visitor, picks the member ("Any member" first) and exits.
- Member preview reads through `GET /orgs/:orgId/member-views/:userId/{pricings,collections,services,hierarchy}`, where `userId` is `any` or a member's id. `OrganizationMemberViewService.audience` lets through only a web session (`authType === 'token'`) of an OWNER/ADMIN of the organization or a global ADMIN, and a member id only of someone who belongs to it (404 otherwise). For `any`, the services list with `PermissionService.plainMemberContext()` (`indexByOrganizationIdAsPlainMember` for pricings and collections, no private collection; `ServiceTreeService.showAsPlainMember`; `OrganizationService.getHierarchyAsPlainMember`, open only on the organization itself); roles grant nothing by default (only stored entity permissions do), so this is exactly a MEMBER without grants. For a member, the same listing services are called with them as the requester (`{ id, username, role: 'USER', orgRole }`, never a global ADMIN bypass nor an API key). Services keep the caller's beta gate and answer `canEdit: false`. The routes are only GETs, answer `Cache-Control: no-store`, and `/orgs/*/member-views/**` is OWNER/ADMIN in `config/permissions.ts`, before `/orgs/**`. An owner or admin already reads everything of their organization, so nothing new is exposed.
- Visitor preview is the page a signed-out visitor gets: pricings, collections and the hierarchy come from the public fetchers, which send no credentials (`getPublicOrgPricings`, `getPublicOrgCollections`, `getPublicOrgHierarchy`).
- In either preview nothing of the viewer acts: no invitations are loaded, Edit/Leave/avatar and Permissions are gone, the tabs get no current user and Pricings/Collections get `readOnly`. A member preview shows the member's role badge and tabs (Invitations included, empty, as members see it; Services read-only through `ServicesTab`'s `viewAsUserId`).
- Switching shows the skeleton and reloads; only the latest load is applied (`loadSeqRef`), and unsaved Services changes are asked about first. Covered by `api/src/test/organization-member-view.test.ts`, `unit-tests/organization-member-view-api-docs.test.ts`, `organization-detail/OrganizationViewAs.test.tsx` and `frontend/test/view-as.test.ts`.

## Pricing version graph and forks

- A fork always creates a new pricing (`POST /pricing-forks`), whose first version stores `forkedFrom` (source pricingId, organization, slug, name and version label). A version is never forked into a pricing that already exists: that would be a pull request, which SPHERE does not have.
- `GET /pricing-graphs/:org/:slug` (`PricingService.graph`) returns the pricing's lane and the lane of the pricing it was forked from (`source`); the forks made of a pricing are never drawn. Each lane is read through `show()`, so private versions, hidden collections and unreadable pricings follow the same rules; an unreadable source keeps a lane with `available: false` and only the label its fork names. Older data whose later versions name origins draws those too (at most 20). It lives outside `/pricings/**` so it cannot clash with a version named "graph".
- Frontend: the Versions tab of a pricing shows `components/pricing-version-graph` (lanes with sticky names, versions in release order, a branch from the origin to the fork's first version). From 13 versions on, runs of versions no branch touches fold into "+N" gaps, long links stay thin until one end is picked or hovered, and the view scrolls inside a capped height. The pure layout (folding, lane order, routing) is in `utils/version-graph.ts`, tested in `frontend/test/version-graph.test.ts`.
- Pointing at (or focusing) a dot of the graph opens a card with what that version changed (`pricing-version-graph/change-summary-card.tsx`): plans, features, add-ons and usage limits added (+), removed (−) or changed (~), the plans and add-ons whose price moved, and other fields. It compares the version with the one it was forked from, or with the preceding release of its lane (`baseVersionOf`), reading both YAML files (each graph version carries its `yaml` URL) through the comparator's `diffPricings`. `utils/change-summary.ts` turns that diff into the summary, tested in `frontend/test/change-summary.test.ts`. A first version lists what it starts with.
- Version order: listings order releases newest first by `createdAt` (the YAML release timestamp), then by `addedAt` (the instant SPHERE received the version), then by `_id` (`utils/version-order.ts`: `VERSION_ORDER` for queries, `compareVersionsNewestFirst` in code). The graph, Versions tab and Analytics charts show releases oldest first. `PricingRepository.create` sets `addedAt` on every insert (editor, upload, ZIP, fork, ORBIT), it is `immutable` and no request field reaches it. Migration `20261106120000-pricing-added-at` (also run by the seeder) fills older versions from their `_id` timestamp.

## Collection PUT authority

- A pricing inside a collection uses that collection's PUT permission for edits, including version visibility; individual PUT cannot override the collection. Existing GET/privacy and DELETE rules remain unchanged.
- Entering or leaving a collection requires independent PUT on the pricing and PUT on each affected existing collection (both source and destination for moves). Inherited PUT is not enough for membership changes. Creating a collection with existing pricings follows the same rule.
- `PermissionService.checkPricingPut` and `assertPricingMove` resolve actual stored membership and credential scopes; query parameters never supply authority. REST, the permissions returned to the UI and ORBIT/MCP plan validation use these checks. VIEW credentials remain read-only.
- `api/src/test/collection-put.test.ts` and `api/src/test/unit-tests/collection-put-permissions.test.ts` cover inheritance, denied overrides, membership moves, permissions reported to the UI and credential scopes.

## Unlisted pricings and anonymous links

- A pricing is Public, Unlisted ("anyone with the link") or Private. Unlisted is the pricing's, stored as `unlisted` on every version (`PricingMongoose`; missing means listed), apart from each version's `private`, which keeps its meaning. `PricingRepository.create` gives a new version its pricing's value whatever the caller sent (upload, editor, ZIP, fork, ORBIT); only `PUT /pricings/{org}/{slug}` with `unlisted` (`setUnlisted`, moving the revision like any write) and the upload that creates a pricing set it, and a fork of an unlisted pricing is unlisted. `{ private: false }` never lists a pricing.
- An unlisted pricing reads like a public one by its URL (show, permanent links, YAML files, forks, follows: they all look at `private` only), but listings only show it to who may read its private versions: `LISTED_PUBLIC` in `filter-by-user-permissions.ts`. Organization, user and collection listings, the collection ZIP and ORBIT's `list_resources`/`get_collection` use the caller's own context; the global search (`PricingService.index`, also behind HARVEY and `search_pricings` without an organization) keeps its empty context, so it never shows an unlisted pricing, not even to its owners (only a global ADMIN with a token sees everything there): who may read one finds it on its organization's page, in its collections, in My pricings and in the dashboard's count (all read `/users/me/pricings` or the organization's listing). It is shared by its permanent link (`/p/<pricingId>`, built by `core/utils/permanent-link.ts`), which Settings → Visibility offers while the pricing is unlisted and has a visible version, and which opens the pricing without signing in. The web app's search (`getPricings`, behind `/pricings` and HARVEY's search) stays anonymous too: sending the session would make every search pay `PermissionService.visiblePrivateCollections`, which loops over the user's organizations (seconds with hundreds of them) and, in Identity mode, would depend on Identity being up.
- Anonymous links (`pricingAnonymousLinks`, migration `20261117120000-create-pricing-anonymous-links`, also run by the seeder) show either one fixed version or all visible versions to anyone holding a random 32-character token, at `/a/:token` in the web app. Who may edit the pricing (`checkPricingPut`) creates, lists (with tokens) and revokes them under `/pricing-anonymous-links` (outside `/pricings/**`); a private version is never shared this way (409), a pricing has at most 20 links, and a fixed-version link answers like a missing one while its version is private. All-version links include future visible versions, never private ones. Deleting a version removes fixed links to it; deleting a pricing, collection or organization deletes its links (`dropOrphanLinks` in the `PricingMongoose` delete hooks).
- `GET /anonymous-pricings/:token` (also `/yaml` and `/configuration-space`) answer the same for every caller: `AnonymousAccessMiddleware` drops `Authorization`, `x-api-key` and cookies before authentication. A fixed-version answer has only `version`, `createdAt`, `analytics` (numbers) and `yaml` (the stored text); an all-version link adds `allVersions` and the visible versions’ labels, dates and numeric analytics, with `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer`; it never carries an id, a file path, an organization, a collection or a fork's origin. Every token that shows nothing (malformed, unknown, revoked, private, deleted, unreadable file) answers the same 404, and the version is checked again after its file is read. Only the content of the YAML can still identify its author. In the web app, an inline script at the top of `frontend/index.html` sets `no-referrer` on `/a/<token>` before any icon, font or request of the app, so no request of the app sends the token as a Referer (the browser may still fetch the bundle ahead with it, to the same origin and without credentials).

## Upload checklist

- Uploading a pricing (Upload a pricing form, a pricing's "Add new pricing version", the editor's Publish to SPHERE) or a collection ZIP opens `core/components/upload-checklist-modal`, driven by `core/hooks/useUploadChecklist`. The checks fill in one by one (`CHECK_PACE_MS` each): first the browser's (`Checked in your browser`), then SPHERE's (`Checked by SPHERE`).
- `core/utils/upload-checks.ts` holds the checks. Whether a file passes is exactly whether `retrievePricingFromYaml` accepts it, as before; the steps (YAML syntax, document, general information, features, usage limits, plans, add-ons) only say where it stopped, by parsing the document with the later sections left out. Never let a step refuse what pricing4ts accepts.
- SPHERE's steps come from the upload's own answer, so there is no validation endpoint: 401/403 fail the permission, 409 the version (or the collection for a ZIP), any other error the saving, and no answer the upload. `createPricing`/`createPricingVersion` attach the HTTP `status` to their errors for this. A collection ZIP's `pricingsWithErrors` carries each file's `error` message as a string.
- `core/utils/upload-checklist-run.ts` runs a flow (`runPricingUpload`, `runCollectionZipUpload`): the flow passes what it uploads, its own checks (`preflight`, e.g. the version is new and the name matches) and what leaving the finished checklist does. Questions (a different name, keeping a collection that misses pricings) are asked inside the checklist. Covered by `frontend/test/upload-checks.test.ts` and the modal's and publish modal's vitest tests.

## API Documentation

- `/api/docs/sphere-api-docs.yaml` contains the OpenAPI specification for the API. Use it as the primary reference for understanding available endpoints, request and response schemas, authentication requirements, and general API behavior.

## Test distribution

- /api/src/test/unit-tests/** – tests related to individual utility functions, services, and repositories. These tests should be focused on isolated logic and should mock external dependencies.
- /api/src/test/auth.test.ts – tests related to authentication flows, including login, token generation, and token validation
- /api/src/test/cache.test.ts – tests related to caching mechanisms
- /api/src/test/oauth.test.ts — MCP OAuth discovery, registration, PKCE, token rotation, revocation, scopes and credential isolation; uses the isolated scratch database.
- /api/src/test/user.test.ts – tests related to user management, authentication, and authorization
- /api/src/test/organization.test.ts – tests related to organization management and organization-user interactions
- /api/src/test/collection.test.ts — tests related to collection management and collection-pricing interactions
- /api/src/test/pricing.test.ts — tests related to pricing management and pricing-analytics
- /api/src/test/service-tree.test.ts — the organization service tree (beta): beta gating, roles, revisions, validation, interfaces, links, free attributes and hiding pricings a member cannot list
- /api/src/test/organization-member-view.test.ts — reading an organization as its members (`/orgs/:orgId/member-views/:userId/...`): as any plain member (`any`, the same a member without grants lists, with no member needed) and as one member (the same pricings, collections, hierarchy and services they get); owners and admins only, members only, web sessions only. Also `unit-tests/organization-member-view-api-docs` (routes, OpenAPI and permissions in step)

- /api/src/test/pricing.test.ts also covers the version graph (`GET /pricing-graphs`)
- /api/src/test/pricing-concurrency.test.ts — tests related to pricing ETags and `If-Match` on pricing writes
- /api/src/test/unit-tests/pricing-revision-race.test.ts — deterministic claim/write interleaving, writes without If-Match, identity changes during reads and recovery after failed writes
- /api/src/test/private-versions.test.ts — tests related to who may read private pricing versions (server-managed fields, permissions across organizations, collections, forks, follows, API keys, ORBIT and the MCP server)
- /api/src/test/pricing-unlisted.test.ts — unlisted pricings: storing and changing the state, its compatibility with `private`, and who sees them in each listing (the presence table of profiles and listings, ORBIT and MCP included)
- /api/src/test/pricing-anonymous-links.test.ts — anonymous links: what a link shows and never shows, the same answer for every caller, the 404 of every unavailable token, deletions and races, and who may manage links. Also `unit-tests/pricing-anonymous-links` (middleware, file reader, token) and `unit-tests/pricing-anonymous-link-api-docs` (routes, rules and OpenAPI in step)
- /api/src/test/zip-upload-links.test.ts — tests for `scripts/link-zip-uploads-to-collections.ts`, which links pricings of old ZIP uploads to their collection
- /api/src/test/orbit.test.ts — tests related to the ORBIT assistant (conversations, plans, file import, plan execution, teams and permissions, pricings and collections, account and notifications, deletions, and the MCP server). The language model is replaced with a scripted fake from `/api/src/test/utils/orbit/`

In addition, test utilities are organized in `/api/src/test/utils/` with subfolders for auth, users, organizations, collections and pricings.

## Lint Config

- API: `api/eslint.config.ts` (TypeScript-eslint, semi required)
- Frontend: `frontend/eslint.config.js`

## Instructions for Adding New API Endpoints

1. Define the endpoint in the OpenAPI spec (`/api/docs/sphere-api-docs.yaml`). This will serve as the source of truth for the endpoint's contract, including request/response schemas and authentication requirements.
2. Implement the endpoint in its corresponder router (different routets can be found in `api/src/main/routers/`). Follow the RESTful conventions to name the endpoints and ensure that the implementation adheres to the contract defined in the OpenAPI spec.
3. Add any necessary permissions of the endpoint in `api/src/main/config/permissions.ts`. This will ensure that the endpoint is properly secured and only accessible to authorized users.
4. Add a method in the appropiate controller (found in `api/src/main/controllers/`) to parse the request body and parameters to the appropriate data structures. The controller should interact with the necessary services to fulfill the request and return the appropriate response.
5. If needed, add any necessary business logic in the services layer (found in `api/src/main/services/`). This layer should contain the core logic of the application and should be decoupled from the controllers and routers to ensure separation of concerns. If needed, you can use repositories here to communicate with the database. Nontheless, if you can fulfill the requirements of the endpoint without adding any new logic to the services layer, you can directly call the necessary service methods from the controller.
6. If the endpoint requires any changes to persist in the database or requires retrieving information from it, add any necessary database queries in the appropriate repository (found in `api/src/main/repositories/mongoose/`).
7. Write tests for the new endpoint in the appropriate test file under `api/src/test/
8. Ensure that the tests cover various scenarios, including successful requests, validation errors, and unauthorized access. Use the test utilities in `api/src/test/utils/` to help set up test data and mock dependencies as needed.
9. Run the tests to verify that the new endpoint works as expected and does not introduce any regressions. Use `pnpm run test` from the root directory to execute all tests, or run specific tests using `npx vitest --run --test-name-pattern "<pattern>"` from the `api` directory.

IMPORTANT NOTES if adding a new entity to the database schema:

- You must create a new mongoose schema in `api/src/main/repositories/mongoose/models`
- You must add any necessary migrations in `api/src/main/migrations/`. Remember to run the migrations using `npx migrate up` after implementing the new endpoint to ensure that the database schema is updated accordingly.
- You must update the seeders located in `api/src/main/database/seeders/mongo/` to reflect the changes
- You must register the new repository and service in the awilix container located in `api/src/main/config/container.ts` to ensure that they can be properly injected into the controllers and other services as needed.

## Instructions for Adding New Frontend Pages/Components

The frontend organizes its functionality in modules, which are located in `frontend/src/modules/`. Each module corresponds to a specific feature or section of the application and contains its own components, pages, and styles. When adding new pages or components, you should determine which module they belong to based on their functionality and the existing structure of the application. In particular, each module may have the following subfolders:

- pages/: contains the main pages of the module, which are typically associated with specific routes in the application. Pages are responsible for rendering the overall layout and structure of a particular section of the application and may include multiple components to display data and handle user interactions.
- components/: contains reusable components that are specific to the module. These components can be used across different pages within the same module and are designed to encapsulate specific functionality or UI elements related to the module's feature set. IMPORTANT: If you wanna reuse a component across different modules, you should place it in the `frontend/src/modules/core/components/` folder instead of the module's components folder.
- utils/: contains utility functions that are specific to the module. These functions can be used across different components and pages within the same module and are designed to encapsulate specific logic related to the module's feature set. IMPORTANT: If you wanna reuse a utility function across different modules, you should place it in the `frontend/src/modules/core/utils/` folder instead of the module's utils folder.
- api/: contains functions that handle API calls related to the module's feature set. These functions are responsible for making HTTP requests to the backend API and processing the responses. They can be used across different components and pages within the same module to interact with the backend and retrieve or manipulate data as needed. IMPORTANT: remember to check wheter an API function that fulfills your needs already exists before creating a new one, even in a different module. If it does, you should reuse it instead of creating a new one.
- contexts/: contains React contexts that are specific to the module. These contexts can be used to manage state and share data across different components and pages within the same module. They are designed to encapsulate specific logic related to the module's feature set and can help improve the organization and maintainability of the codebase.
- hooks/: contains custom React hooks that are specific to the module. These hooks can be used to encapsulate reusable logic related to the module's feature set and can help improve the organization and maintainability of the codebase. They can be used across different components and pages within the same module to handle common functionality such as form handling, data fetching, or state management.
- layouts/: contains layout components that are specific to the module. These components are responsible for defining the overall structure and layout of the pages within the module and can be used to ensure a consistent look and feel across different sections of the application.

When adding new pages or components you should always follow the style depicted in `./DESIGN.md` and make sure to keep the code organized and maintainable by placing it in the appropriate module and subfolder based on its functionality and purpose. Additionally, remember to update the routing configuration if you are adding new pages that need to be accessible via specific routes in the application.

If you need to add any new color to the palette, you should add it to the `frontend/src/main/styles/tailwind.css` file to ensure that it can be used consistently across the application and is available for use in the TailwindCSS classes throughout the codebase. In addition, you should ALWAYS include a dark mode variant for any new colors you add by extending the class `.dark` in the same file. This will ensure that the new colors are properly displayed in both light and dark modes, providing a better user experience for users who prefer dark mode.

IMPORTANT RULE: EVERY CLICKABLE COMPONENT IN THE UI MUST HAVE A "cursor-pointer" CLASS TO INDICATE THAT IT IS INTERACTIVE. This is a crucial aspect of the user experience, as it provides a visual cue to users that an element is clickable and can be interacted with. By adding the "cursor-pointer" class to all clickable components, you can improve the usability of the application and make it more intuitive for users to navigate and interact with the various features and functionalities available.

## Connected applications browser E2E

- `pnpm --dir api run test:e2e` runs the real browser flow in `api/src/test/e2e/connected-applications.browser.ts`: web login, OAuth PKCE consent and token exchange, both assistant cards, editing organizations/scopes, existing MCP session enforcement, revocation, mobile/dark mode and removal of the API Keys MCP card. It uses local protocol clients named Claude/Codex, not external accounts.
- Requires the same isolated `sphere_scratch`, Mongo 27018 and Redis 6378 test environment as integration tests, installed frontend dependencies, and `pnpm --dir api exec playwright install chromium`. It starts its own API and Vite at `127.0.0.1:5175` (port must be free). `SPHERE_E2E_BROWSER_CHANNEL=chrome` uses an installed Chrome instead; screenshots go to `api/test-results/connected-applications`.
- CI runs it after the API and frontend suites and uploads screenshots. Never run it concurrently with other database tests: the harness drops its selected database.

## SCORETech Identity sign-in

- `AUTH_PROVIDER=local|scoretech` defaults to local. Native development sets it
  in the API environment; production Compose takes it from `docker/production/.env`
  and passes it explicitly to both API and Nginx. The frontend reads `/auth/config`;
  do not introduce a second Vite mode switch.
- Identity gateway routing is generated by `nginx/production/15-scoretech-mode.sh`.
  `SCORETECH_IDENTITY_PREVIEW=true` exposes `/identity` during setup while local
  authentication and the US callback remain on SPHERE. In Identity mode only the
  legacy US callback moves to Identity; `/api/v1/auth/identity/callback` always stays
  on SPHERE. Preserve path/query encoding, sanitized forwarding headers, Docker
  DNS re-resolution and private native-route blocks.
- `node nginx/production/test-gateway.mjs` uses isolated synthetic Docker upstreams
  and the sibling Identity production gateway configuration. It calls no providers
  and removes only its temporary project.
- `ScoretechIdentityService` owns the confidential OIDC code/PKCE/nonce flow,
  browser-bound one-use state and private Redis refresh sessions. Credentials
  never go into browser config, tokens in redirect URLs or public cache entries.
- Identity-mode SPHERE JWTs carry `identitySessionId`; API, static and SSE reads
  enforce the live bridge. Preserve native refresh rotation, same-user renewal,
  outage recovery and logout-versus-refresh exclusion. Reject legacy local web
  tokens in this mode; keep API-key/MCP scopes independent.
- Run `bash docker/migrate-scoretech-users <Identity checkout>` for a read-only
  preflight before switching a production installation. With `--apply` it provisions
  Keycloak users and legacy Google/CAS links, then writes the issuer/subject link
  on the original MongoDB user. Preserve local credentials, IDs and memberships.
  Runtime login never auto-merges by email or copies central roles into SPHERE's ADMIN.
- In Identity mode, Settings → Account links to SCORETech Account in a new tab.
  Hide Account Details, Public Profile, Social Links and Sign-in & Security in
  SPHERE settings. Keep SPHERE service settings and MCP grants available there.
- `docs/scoretech-identity.md` and `api/.env.scoretech.example` describe setup and
  rollback. `pnpm --dir api run test:e2e:identity` is separate from the ordinary
  browser suite; it needs the sibling Identity lab and the isolated scratch DB.
