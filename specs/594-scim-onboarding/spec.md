# Feature Specification: Self-Service Identity Onboarding (SCIM Admin UI, Durable Group→Role Mapping, Provider Guides)

**Feature Branch**: `594-scim-onboarding`
**Created**: 2026-09-11
**Status**: Implemented (PR #2209) <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. Update this
line when the feature merges; a spec left at Draft after shipping is worse than no status at all,
because it reads as unbuilt work. See specs/README.md. -->
**Input**: GitHub epic [#594](https://github.com/landfalls-ai/landfall/issues/594) ("[Epic] Self-service
identity onboarding: SCIM admin UI, durable group→role mapping, provider setup guides") and its
sub-issues [#596](https://github.com/landfalls-ai/landfall/issues/596), [#597](https://github.com/landfalls-ai/landfall/issues/597),
[#598](https://github.com/landfalls-ai/landfall/issues/598).

## Grounding note (verified against `origin/dev` before writing this spec)

Feature 043 already shipped self-service per-org OIDC federation (`IdentityProviderSettings.tsx`,
mounted in `SecurityPanel.tsx`) and a SCIM 2.0 provisioning backend
(`apps/core-api/src/scim/*`), both gated behind `sso`/`scim` plan entitlements
(`apps/core-api/src/billing/entitlements.guard.ts`). This feature closes three gaps that remain
after 043, confirmed against the live codebase rather than assumed from the epic's prose:

1. **`scim.service.ts`'s group→role mapping is process-local memory, not persisted** — confirmed:
   `ScimService.groupRoleMap` is a `Map<string, Map<string, string>>` field carrying its own
   `TODO(US6): persist group→role mappings ... so mappings survive restarts and are configurable
   via the API` comment. A mapping an admin configures via a SCIM `Groups` push is invisible to a
   second `core-api` replica and is lost on every restart — a live violation of this codebase's
   stateless-services principle, not a cosmetic gap.
2. **No SCIM admin UI exists** — confirmed by a full-repo search of `apps/web/src`: nothing
   renders or calls `ScimAdminController`'s `POST /o/:slug/scim/enable` / `disable`. An admin
   whose plan includes SCIM has no way to turn it on, see its base URL, or rotate its token
   except calling the API by hand.
3. **No provider setup guide exists** — confirmed by listing `apps/docs/src/pages`: there is no
   Okta/Azure AD (Entra ID)/Google Workspace/generic-OIDC identity setup guide anywhere.
   `apps/docs/src/pages/integrations/Azure.tsx` exists but documents Azure **resource** reading
   (an app registration scoped to `Reader` on a subscription) for the cloud-integration catalog —
   an unrelated capability that must not be mistaken for identity-provider coverage.

**A verified discrepancy against the epic's own framing, load-bearing for scope**: issue #596
asserts `ScimAdminController` is "EntitlementsGuard-gated the same way `tenant-idp-admin.controller.ts`
is." That is false on current `dev`. `apps/core-api/src/scim/scim-admin.controller.ts` carries only
`@UseGuards(SessionAuthGuard, PoliciesGuard)` — no `EntitlementsGuard`, no `@RequiresEntitlement('scim')`
— and `EntitlementsGuard` is not even registered as a provider in `scim.module.ts`. The `scim` key and
its `MESSAGES` copy already exist in `entitlements.guard.ts` (`EntitlementKey = 'sso' | 'scim'`), but
`RequiresEntitlement('scim')` has zero call sites in the codebase today. Practically: a lapsed-entitlement
organization can currently enable/disable SCIM through the raw API with no `402`. This feature is
therefore not "UI-only" as #596 assumed — it must also wire the existing entitlement key onto the
admin controller, mirroring `tenant-idp-admin.controller.ts` exactly (no new gating mechanism, just
applying the mechanism that already exists elsewhere in the same billing module).

**Constitution v1.2.0 scope note** (the "every externally-facing integration ships docs + dynamic
agent access + incident-triggering + architecture-page update" requirement): SCIM/OIDC identity
federation is an authentication mechanism, not a new telemetry/comms/cloud-account integration
type — it has no read/query surface for the investigator agent to reach and is not a signal an
incident can be triggered from. Feature 043 already covers it under the existing SSO/tenant-idp
docs and architecture footprint. This feature's docs work (story 3) extends that existing
footprint with provider-specific setup content; it does not require new dynamic-agent-access or
incident-triggering FRs, and the "Integrations Architecture" docs page is left as-is because
identity federation is not modeled there as an integration.

## Clarifications

### Session 2026-09-11 (non-interactive — resolved directly against the codebase per orchestrating
task instructions; no business-judgment fork required escalation)

- Q: What is the stable key for a group→role mapping row — the SCIM group `displayName` or the
  SCIM group `id`? → A: **`displayName` (case-insensitively normalized)**, confirmed by re-reading
  `scim.controller.ts`'s `Groups`/`Groups/:id` routes and `ScimService.upsertGroup`: Landfall's own
  `upsertGroup` mints a **fresh `randomUUID()` as the resource `id` on every single call** — there
  is no persisted, idempotent group id today, so a real IdP's repeated `Groups` push for "the same"
  group receives a different `id` each time. `resolveRoleKey`'s own matching order already prefers
  `group.display ?? group.displayName ?? group.value` when reading a group reference off a *User*
  payload, i.e. it already treats display name as the primary identity. Keying the durable table on
  `id` would be actively wrong (a new row every push); `displayName` is the only value that is
  actually stable across an IdP's repeated pushes today. This is encoded as FR-008/FR-012 and the
  corresponding Assumption; not a fork, since `id`'s instability is a verified fact, not a
  preference.
- Q: Does exposing "current mappings" and "add/edit/remove a mapping" (FR-014/FR-015) require new
  backend read/write endpoints, or can the existing surface answer this? → A: **New endpoints are
  required.** `scim-admin.controller.ts` today exposes only `POST /enable` and `POST /disable` —
  nothing lists or mutates group→role mappings, because there is nothing durable to list yet.
  Membership rows already carry `source: 'scim'` and a resolved role, but that only reveals a
  *result* (what role a specific already-provisioned person ended up with), never the *rule* (what
  a group name maps to) — the two are genuinely different questions once several groups can map to
  the same role or a group has provisioned nobody yet. The plan must therefore add admin-facing
  list/create/update/delete routes for the new table under the existing `/o/:slug/scim/*`
  namespace (mirroring the `EntitlementsGuard`/`PoliciesGuard` stack Story 1 already applies there),
  not attempt to reuse the membership-listing surface for this purpose.
- Q: Is "which 3-4 IdPs get a guide" a genuine business-judgment fork needing escalation? → A:
  **No.** The epic (#594) and story #598 both name the exact four (Okta, Azure AD/Entra ID, Google
  Workspace, generic OIDC) explicitly and consistently; there is no alternate reading and no
  reasonable default to weigh against another. Recorded here only to make explicit that this was
  checked and found unambiguous, not skipped.

### Session 2026-09-11, addendum — senior design review resolutions

A mandatory senior design review (constitution v1.3.0) found a critical privilege-demotion bug
(M1) and four other must-fix issues against the plan built from this spec. None required changing
this spec's User Stories or FRs in substance, but two clarifications are recorded here because they
are verified facts resolved non-interactively, the same standard the rest of this section holds
to (full rationale: `research.md`'s Addendum, R9-R18):

- Q: Should an identity provider's own `Groups` push (`POST`/`PATCH /Groups`) be allowed to write
  the durable group→role mapping this feature adds? → A: **No — never.** The plan's first draft had
  it do so (deriving a role from the naming convention on every push), which meant a routine,
  unattended IdP group-sync could silently overwrite an admin's own explicit mapping back to the
  convention's result — a real privilege demotion, not a hypothetical one, since IdPs push their
  full group roster on every scheduled sync regardless of whether anything changed. FR-015's "an
  admin can add/edit/remove a mapping directly" already implied the mapping is admin-owned
  configuration; this makes explicit that it is admin-owned EXCLUSIVELY. The IdP push keeps working
  exactly as before for what it actually needs to do — resolve a role for the user it is currently
  provisioning, via the unpersisted `roleKeyForGroupName` convention fallback (FR-011) — it simply
  never writes a row.
- Q: Does closing the FR-007 entitlement gate on `ScimAdminController` affect anything running
  today? → A: **Yes, on day one, in the live environment — not just in a hypothetical
  future-lapse scenario.** Every organization on `api.landfalls.ai` is currently on the `starter`
  plan (`featureFlags: {}`); once FR-007 ships, every org's `enable`/`disable`/rotate and the new
  group-mapping routes return `402` until that org upgrades to `team`. This is the CORRECT, intended
  behavior (closing a real unauthenticated-by-plan bypass), but it is a live-environment behavior
  change on day one, not only the "a plan later lapses" scenario the Edge Cases section below
  originally framed it as.

**SC-005 clarification**: "automated test exercising the entitlement gate directly against the
admin routes" means SCIM's routes are added to the SAME `configurationRequests()` enumeration
`entitlements-gating.integration-spec.ts` already uses for the `sso` routes (feature 043's SC-011
test), not a new, separate SCIM-only entitlement test file — one shared premium-gating spec proving
both entitlement keys' admin surfaces, matching how that spec already documents its own promise
("a lapsed plan blocks CONFIGURATION CHANGES ONLY"). The existing `scim.integration-spec.ts` (US6)
also needs its own fixture updated: it calls `POST /o/:slug/scim/enable` against a freshly onboarded
organization, which is placed on `starter` by default (`PlansSeedService`) — after FR-007 ships,
those calls would 402 unless the test explicitly places the org on the `team` plan first, exactly
as `entitlements-gating.integration-spec.ts`'s own `setPlan('team')` helper already does.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An admin turns on SCIM provisioning without leaving the product (Priority: P1)

An org admin whose plan includes SCIM opens Settings → Security, sees a SCIM panel next to the
existing single sign-on panel, and enables SCIM. The panel shows the exact base URL and bearer
token their identity provider's SCIM connector needs, with the token displayed exactly once (the
same write-once convention the SSO panel already uses for a client secret). They can later rotate
the token (getting a new one-time value) or disable provisioning, and every state change is
visible immediately without a page reload.

**Why this priority**: This is the highest-leverage gap — today the only way to use a capability
the customer is already paying for is a raw API call, which most admins cannot make. It blocks
onboarding for every SCIM customer.

**Independent Test**: Can be fully tested by enabling SCIM for a test org from the UI, confirming
the token is shown once and never again on reload, and confirming disable/re-enable/rotate all
work with visible state changes and no direct API call.

**Acceptance Scenarios**:

1. **Given** an org with the `scim` entitlement and SCIM not yet enabled, **When** the admin
   clicks "Enable SCIM" in Settings → Security, **Then** the panel shows the raw bearer token
   once, plus the SCIM base URL to configure in the identity provider, and a reload no longer
   shows the raw token.
2. **Given** SCIM already enabled for the org, **When** the admin enables it again (rotates),
   **Then** the panel shows a new raw token (the previous token becomes invalid) rather than an
   error, and this reads to the admin as "rotate," not "duplicate enable."
3. **Given** SCIM enabled, **When** the admin clicks "Disable," **Then** the panel immediately
   reflects the disabled state without a page reload, and the base URL/token are no longer shown.
4. **Given** an org whose plan does NOT include the `scim` entitlement (never enabled, or a
   lapsed downgrade), **When** the admin opens the panel or attempts to enable SCIM, **Then** they
   see the same actionable, non-scary "available on a paid plan" copy pattern the SSO panel
   already shows for a lapsed `sso` entitlement — never a raw 402 or a stack trace.

---

### User Story 2 - A customer's SCIM group→role mapping survives a restart and a second replica (Priority: P1)

An org admin configures (or their identity provider pushes) a mapping from a directory group to a
Landfall role. That mapping keeps working identically no matter which `core-api` replica handles
the next SCIM request, and after a deploy/restart, still works exactly as before — nobody has to
notice a deploy happened or re-push their group configuration. The admin can also see, in one
place, which mapping actually applies for a given group name, instead of reverse-engineering it
from what role a provisioned teammate ended up with.

**Why this priority**: This is a live correctness defect (data silently disappears), not a UX
gap, and constitutes the more serious violation among the three stories per the epic itself — a
single unlucky restart or a second replica currently means every incoming SCIM provisioning
request routes to the fallback role only.

**Independent Test**: Can be fully tested by configuring a group→role mapping, restarting the
service (or, in an integration test, using a second Prisma client / simulating a second replica),
and confirming a subsequent SCIM provisioning request for a user in that group still resolves the
configured role — without re-sending the group configuration.

**Acceptance Scenarios**:

1. **Given** a group→role mapping configured for tenant A, **When** the process that configured it
   restarts, **Then** a SCIM request provisioning a user into that group for tenant A still
   resolves the previously configured role.
2. **Given** a group→role mapping configured for tenant A, **When** a request for tenant B queries
   its own group mappings, **Then** tenant A's mapping is never visible or applied to tenant B.
3. **Given** two `core-api` replicas behind the same SCIM base URL, **When** tenant A's mapping is
   configured through whichever replica receives the configuring request, **Then** the other
   replica applies the identical mapping for the next request.
4. **Given** a group name with no configured mapping, **When** a user is provisioned into only
   that group, **Then** the user is granted the existing default role — unchanged behavior for any
   organization that never touches this new configuration surface.
5. **Given** an admin viewing the SCIM panel, **When** they look for "what role does group X map
   to," **Then** the current, live mapping is visible in the product rather than only inferable
   from a provisioned user's resulting role.

---

### User Story 3 - An admin follows a provider-specific guide to connect their identity provider (Priority: P2)

An org admin who has never configured an external identity provider before picks their provider
(Okta, Azure AD/Entra ID, Google Workspace, or "another provider" for generic OIDC) from the docs
site and follows a guide that names the exact console screens, fields, and values for both parts
of the setup: registering Landfall as an OIDC application (for sign-in) and pointing that
provider's own SCIM/user-provisioning push feature at the base URL and token from Story 1's panel.
They complete the whole connection without needing to open Landfall's source code or guess what a
generic phrase like "register an application" means in their specific console.

**Why this priority**: Valuable and reduces support burden, but purely additive content against
capability that already exists end-to-end (backend + admin UI from Stories 1-2) — nothing is
blocked without it, unlike Stories 1 and 2.

**Independent Test**: Can be fully tested by an admin unfamiliar with the product following one
guide start-to-finish (in a real Okta/Azure AD/Google Workspace test tenant, or a generic OIDC
provider) and completing both the sign-in connection and the SCIM push connection without
consulting anything outside the guide.

**Acceptance Scenarios**:

1. **Given** the docs site's identity setup guide, **When** an admin selects "Okta," **Then** they
   see Okta-specific console navigation and field values for both the OIDC app registration
   (callback URL) and the SCIM provisioning integration (base URL, bearer token header format).
2. **Given** the same guide, **When** the admin selects "Azure AD / Entra ID" or "Google
   Workspace," **Then** they see that provider's own current console navigation, not a copy-pasted
   Okta screen with names swapped.
3. **Given** a provider not in that named list, **When** the admin selects "Generic OIDC," **Then**
   they see instructions expressed in terms of standard OIDC discovery/claims and generic SCIM
   push configuration, sufficient to complete the connection in any standards-compliant provider.
4. **Given** any of the four guides, **When** the admin reads it, **Then** it states the date the
   guide's provider-console steps were last verified against that provider's own documentation.

### Edge Cases

- What happens when an admin rotates the SCIM token while the previous token is mid-use by the
  identity provider's own scheduled sync job? The previous token must stop working immediately
  (existing `enable`/rotate semantics already do this by replacing the stored hash); the panel's
  copy must say so plainly so the admin knows to update their IdP's stored credential before its
  next sync attempt, not treat rotation as harmless.
- What happens when SCIM is enabled but the org's plan lapses afterward (a downgrade, not a
  first-time gate)? Existing provisioning traffic must keep working unchanged (the entitlement
  guard is deliberately never mounted on the SCIM ingest path — only on admin configuration
  routes), while the admin panel's enable/disable/rotate actions surface the paid-plan message
  instead of executing. **Note (senior design review, 2026-09-11): this is not only a future
  hypothetical.** Closing FR-007's gate is itself a live-environment behavior change on the day
  this feature ships — every organization on the deployed `dev` environment is on the `starter`
  plan today, so every one of them experiences exactly this "lapsed" path (never having purchased
  `scim` at all reads identically to a downgrade, by design) from the moment FR-007 merges, not
  only an org that once had the entitlement and later lost it.
- What happens when an identity provider pushes a group display name that collides
  case-insensitively with a different group already mapped to a different role (e.g. "Engineers"
  vs. "engineers")? Mapping keys must be treated case-insensitively end to end (matching the
  current in-memory behavior, which already lowercases), so the durable store cannot introduce two
  silently-conflicting rows for what a human would call the same group. **Note (senior design
  review, 2026-09-11): an IdP push cannot create or alter a stored row at all** — see the addendum
  above (M1) — so this scenario can only arise from two *admin-issued* `PUT`s at different casings,
  which the same `.trim().toLowerCase()` normalization at write time still collapses to one row.
- What happens when an admin edits a mapping to point a group at a role key that does not exist
  (or no longer exists) for that tenant? The existing `resolveRole` fallback-to-default behavior on
  an unresolvable role key must apply symmetrically to a manually configured mapping, not just to
  an IdP-pushed group name.
- What happens when a group is deleted or renamed on the identity provider's side? Its stored
  mapping is orphaned but harmless — it simply never matches an incoming group name again; no
  automatic cleanup is required for this feature (the admin can remove it manually from the panel
  once visible).
- What happens when the docs guide's provider console navigation drifts after the guide is
  published (vendor consoles get renamed)? Out of scope for this feature to solve permanently
  (guides carry a verification date, per Story 3 AC4, as the existing disclosure mechanism for
  this class of drift — the same convention issue #415's webhook-setup doc already uses).

## Requirements *(mandatory)*

### Functional Requirements

**Story 1 — SCIM admin panel**

- **FR-001**: The Security settings screen MUST offer a SCIM panel, mounted alongside the existing
  identity-provider (SSO) panel, for any organization whose plan includes the `scim` entitlement.
- **FR-002**: Enabling SCIM from the panel MUST display the raw bearer token exactly once,
  matching the existing one-time-return contract of `POST /o/:slug/scim/enable`; the token MUST
  NOT be retrievable or re-displayed on any subsequent read.
- **FR-003**: The panel MUST display the SCIM base URL and the bearer-token header format the
  organization's identity provider needs to call the SCIM endpoint directly, at all times SCIM is
  enabled (not only at the moment of enabling).
- **FR-004**: Enabling SCIM when it is already enabled MUST read to the admin as rotation (a new
  token is issued and the previous one is invalidated), not as a duplicate-enable error.
- **FR-005**: Disabling SCIM MUST update the panel's displayed state immediately, without
  requiring a page reload.
- **FR-006**: An organization whose plan lacks the `scim` entitlement (never purchased, or lapsed)
  MUST see an actionable, non-scary explanation of what is unavailable and why, on both viewing
  and attempting-to-enable, following the same copy pattern the SSO panel already uses for a
  lapsed `sso` entitlement.
- **FR-007**: `ScimAdminController`'s enable/disable routes MUST enforce the `scim` plan
  entitlement (closing the verified gap: they currently do not), using the existing entitlement
  mechanism (`EntitlementsGuard` + `@RequiresEntitlement('scim')`) exactly as
  `tenant-idp-admin.controller.ts` already does for `sso` — no new gating mechanism is introduced.
  The SCIM provisioning ingest path itself (`ScimController`, token-authenticated) MUST remain
  ungated by this guard, so existing provisioning traffic for an already-enabled, since-lapsed
  organization is never interrupted (mirrors the guard's documented "configuration only, never the
  live path" rule).

**Story 2 — Durable group→role mapping**

- **FR-008**: Group→role mappings MUST be persisted in durable, tenant-isolated storage rather
  than process memory, such that a mapping configured for one organization survives a process
  restart and is visible to every replica serving that organization's SCIM traffic.
- **FR-009**: A group→role mapping configured for one organization MUST NOT be visible to, or
  influence provisioning for, any other organization.
- **FR-010**: `resolveRoleKey`'s existing fallback behavior MUST be preserved unchanged for any
  organization that never configures a mapping: an unmapped group (or a user in no group) resolves
  to the current default role.
- **FR-011**: A group name that exactly matches an existing system role key (the current
  `roleKeyForGroupName` convention) MUST continue to resolve to that role even with no explicit
  mapping row, so existing organizations relying on this convention see no behavior change.
- **FR-012**: Group name matching MUST remain case-insensitive in the durable store, consistent
  with current in-memory behavior.
- **FR-013**: Every create/update/delete of a group→role mapping MUST be recorded in the audit log,
  consistent with every other SCIM mutation.
- **FR-014**: An admin MUST be able to view the current group→role mappings for their organization
  from the product (not only infer them from a provisioned user's resulting role).
- **FR-015**: An admin MUST be able to add, edit, and remove a group→role mapping directly (not
  only receive one from an identity provider's `Groups` push), so a mapping can be configured
  before the identity provider ever pushes that group.
- **FR-016**: The standing `TODO(US6)` comment describing the in-memory limitation MUST be removed
  as part of this change, not left stale once the underlying limitation no longer exists.

**Story 3 — Provider setup guides**

- **FR-017**: The docs site MUST offer a setup guide covering, at minimum, Okta, Azure AD/Entra
  ID, Google Workspace, and a generic-OIDC fallback for any other provider.
- **FR-018**: Each guide MUST cover both halves of the connection: registering Landfall as an OIDC
  application (what value goes in which field, and the callback URL to register) and configuring
  that provider's own SCIM/user-provisioning push (the base URL and bearer token from Story 1's
  panel).
- **FR-019**: Each guide MUST be reachable from the docs site's navigation and index, following
  the existing page/route/nav-entry/index-card pattern already used by other setup guides.
- **FR-020**: Each guide MUST state the date its provider-console steps were last verified against
  that provider's own current documentation.
- **FR-021**: Guide content MUST NOT require or describe any capability beyond what the existing
  OIDC federation and SCIM backend already implement (no new provider-specific backend behavior).

### Key Entities *(include if feature involves data)*

- **SCIM Group Role Mapping**: A durable, tenant-scoped rule stating that provisioned users
  belonging to a named directory group should receive a specific Landfall role. Attributes: the
  owning organization, the group's identifying name (case-insensitively matched), the target role,
  who last changed it and when. Replaces the in-memory map; one row conceptually corresponds to
  one entry of the current `Map<groupName, roleKey>` per organization.
- **SCIM Provisioning Configuration** (already exists as `Organization.scimEnabled` /
  `scimTokenHash`; not a new entity) — the panel from Story 1 is a UI over this existing state, not
  a new data model.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An admin can go from "plan includes SCIM, provisioning not yet configured" to
  "identity provider connected and successfully provisioning users" using only in-product screens
  and a docs guide — no direct API call, and no engineering support ticket, is required for a
  first-time setup.
- **SC-002**: A group→role mapping configured for an organization continues to apply correctly
  across 100% of subsequent SCIM provisioning requests for that organization, including across a
  service restart and regardless of which replica handles the request — zero observed mapping loss.
- **SC-003**: An admin can determine which role a given directory group currently maps to by
  reading one screen in the product, in under 30 seconds, without inspecting provisioned users'
  resulting roles or contacting support.
- **SC-004**: A first-time admin unfamiliar with the product can complete both halves of an
  identity-provider connection (sign-in and SCIM push) for their specific provider using only that
  provider's guide, without opening application source code.
- **SC-005**: Zero organizations whose plan lacks the SCIM entitlement can enable, disable, or
  rotate SCIM provisioning through any path (UI or direct API) — verified by an automated test
  exercising the entitlement gate directly against the admin routes.

## Assumptions

- The `scim` and `sso` plan entitlements, their `EntitlementsGuard` mechanism, and their existing
  `MESSAGES` copy are reused as-is; this feature adds no new entitlement key and changes no gating
  logic, only applies the existing `scim` key to routes that should already have carried it.
- "Durable storage" for the group→role mapping means a new tenant-scoped Prisma-backed table with
  Row Level Security enforced the same way every other tenant-owned table in this schema is (the
  `IntegrationConfig` model is the closest existing precedent for shape and RLS policy) — not a
  cache, not a config blob on an existing row, and not a change to how `Organization` itself is
  modeled.
- The group's identifying key for the mapping is its SCIM `displayName` (lowercased for matching),
  consistent with what the current in-memory implementation already keys on and what
  `upsertGroup`/`resolveRoleKey` already receive from an IdP's `Groups` push — not the IdP-assigned
  SCIM group `id`, which today is minted fresh (`randomUUID()`) on every `upsertGroup` call and is
  therefore not stable across repeated pushes of "the same" group at all (verified during
  clarification, see Clarifications section — not merely assumed).
- "Admin can add/edit/remove a mapping directly" (FR-015) means an admin-facing write path
  reachable from the SCIM panel; it does not imply the panel can create the SCIM `Group` resource
  itself against the identity provider's own directory (provisioning of groups remains
  IdP-initiated, per the epic's stated SCIM-protocol-compliance boundary).
- **The admin-facing write path is the durable mapping's ONLY writer** (senior design review M1,
  2026-09-11): an IdP's own `Groups` push (`ScimController`'s `POST`/`PATCH /Groups`) never writes
  or updates a row in this feature's durable table, precisely because it carries no explicit human
  intent and a routine sync push would otherwise silently overwrite an admin's own mapping. The
  naming-convention fallback (FR-011) is preserved, but only as an unpersisted, in-request
  resolution step — it was never meant to become a stored row, and the plan's first draft doing so
  was the defect this assumption corrects.
- The four named providers in Story 3 (Okta, Azure AD/Entra ID, Google Workspace, generic OIDC)
  are the epic's own stated scope, not a fork requiring escalation — no additional provider is in
  scope for this feature's first delivery.
- No new backend endpoint is required for Story 3; its only dependency on Stories 1-2 is that the
  base URL/token surface (Story 1) and the mapping visibility surface (Story 2) exist for the
  guide to describe accurately with real screen elements to reference.
- Rotating the SCIM token (re-`enable`) is destructive to the previous token by design (existing
  server behavior, unchanged) — Story 1's UI work is to make this legible, not to change it.
