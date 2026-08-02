# Feature Specification: Org-First Sign-In

**Feature Branch**: `045-org-first-signin`
**Created**: 2026-08-01
**Status**: Draft
**Input**: User description: "wire resolveAuthBranch into the login path. The flow should be: I browse to https://dev.landfalls.ai and get a login page with a few options — first the join org / create org (with caching of previously logged-in orgs). Then according to the org settings I should be redirected to authenticate. If SSO is configured we should be directed to the SSO provider and back. If user/pass, just the login screen."

---

## Why this exists

Feature 043 built `resolveAuthBranch` in `libs/auth/src/branch-resolver.ts` and its own header calls it
**"THE ONE PLACE the three authentication branches are chosen"**, naming web sign-in as its first
consumer. That never happened. The function is exported from `libs/auth/src/index.ts` and **called by no
application code** — verified 2026-08-01 by grepping every `apps/` and `libs/` source file; the only
non-test reference is a comment in `apps/core-api/src/mcp-gateway/oauth-provider.ts`. `POST /auth/login`
reads neither `isInternal` nor `ssoRequired`.

The gap is not theoretical. On `dev` today:

- The `landfall` organization is `is_internal = true` and has a linked Keycloak identity for
  `jhonny@landfalls.ai` (subject `e873e056-…`, issuer `https://api-dev.landfalls.ai/auth/realms/landfall`).
- `keycloak-org-gate.ts` correctly **accepts** Keycloak-issued tokens for that organization.
- **Nothing in the browser can obtain one.** There is no redirect to Keycloak anywhere in `apps/web`.
- Sign-in works only because the password branch was never removed — i.e. the org is nominally on
  Keycloak while actually authenticating by password. That is precisely the privilege confusion 043's
  FR-050 exists to eliminate.

`LoginForm.tsx` already *anticipates* this flow: it probes for an SSO method on email blur and falls
through to the password form. Both candidate discovery endpoints return 404 — the probe has never
resolved to anything.

This feature wires the existing decision into the existing UI. It is mostly seams.

### What already exists (do not rebuild)

| Piece | Location | State |
|---|---|---|
| Branch decision | `libs/auth/src/branch-resolver.ts` | Built, pure, unit-tested. **Do not modify** — see FR-016 |
| Tenant-OIDC round trip | `GET /o/:slug/auth/sso/start`, `/callback` | Built (043) |
| Post-SSO landing page | `apps/web/src/pages/SsoCompletePage.tsx` | Built, routed at `/auth/sso/complete` |
| Password sign-in | `POST /auth/login`, `LoginForm.tsx` | Built (037) |
| Keycloak realm + clients | `deploy/docker/keycloak/landfall-realm.json` | Deployed and verified on `dev` |
| **Pre-auth branch lookup** | — | **Missing. The core gap.** |
| **Org selection + recall UI** | — | **Missing** |
| **Keycloak browser round trip** | — | **Missing** |

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Choose an organization, then authenticate the way it says (Priority: P1)

A person opens the app and is asked **which organization** they are signing in to, before being asked
for any credential. Having named one, they are sent down exactly the path that organization is
configured for: a password form, a redirect to their company's identity provider, or a redirect to
Keycloak for Landfall's own personnel. They never see a credential field their organization does not
use.

**Why this priority**: This is the whole feature. Without it the branch resolver stays unreachable and
an internal organization keeps signing in by password — the defect this exists to close. Every other
story is convenience layered on top.

**Independent Test**: Point three organizations at three different configurations (internal,
tenant-OIDC active, plain password) and confirm each lands on a different, correct screen from the same
starting URL, with no credential field belonging to another branch rendered at any point.

**Acceptance Scenarios**:

1. **Given** an organization with no identity provider and `sso_required = false`, **When** its slug is
   submitted on the org screen, **Then** the email + password form is shown.
2. **Given** an organization with an `active` provider and `sso_required = true`, **When** its slug is
   submitted, **Then** the browser is sent to that provider and **no password field is rendered**.
3. **Given** an organization with `is_internal = true`, **When** its slug is submitted, **Then** the
   browser is sent to Keycloak and **no password field is rendered**.
4. **Given** an organization with `is_internal = true` in an environment with **no** Keycloak
   configured, **When** its slug is submitted, **Then** sign-in fails closed with an operator-facing
   error and **no password fallback is offered** (branch-resolver step 1 returns an empty list).
5. **Given** any organization, **When** the branch is resolved, **Then** the set of methods offered is
   exactly `resolveAuthBranch`'s output — asserted against the same function, not a reimplementation.

---

### User Story 2 - Come back to an organization you have used before (Priority: P2)

Someone who has **signed out** sees the organizations they have used, and picks one instead of typing a
slug. On a fresh browser, or after clearing the list, they type the slug as in Story 1.

Note the precedence set by FR-023: a person who still has a valid session never reaches this screen at
all — they land in their organization directly. This story is about the signed-out return, not the
everyday one.

**Why this priority**: Real convenience, and the user asked for it — but sign-in is complete without it,
and it is the part carrying the privacy question (FR-011/FR-012). Shipping it second keeps that decision
from blocking the correctness work.

**Independent Test**: Sign in to two organizations, return to the sign-in URL, confirm both are offered
and selecting one goes straight to that org's branch; clear the list and confirm the typed-slug path
still works.

**Acceptance Scenarios**:

1. **Given** a previous successful sign-in to `acme`, **When** the sign-in page is opened again, **Then**
   `acme` is offered as a choice showing its display name.
2. **Given** a recalled organization is selected, **When** the branch is resolved, **Then** it is resolved
   **fresh from the server**, never from the stored copy (an org that has since enabled SSO must not get
   a password form from a stale cache).
3. **Given** no prior sign-in, **When** the sign-in page is opened, **Then** the typed-slug path is
   offered with no empty-list UI dead end.
4. **Given** a recalled organization, **When** the person removes it from the list, **Then** it is gone
   after reload and nothing about it remains in browser storage.

---

### User Story 3 - Create a new organization, or join one you were invited to (Priority: P3)

A person with no organization can create one from the same screen. A person holding an invitation can
accept it from the same screen.

**Why this priority**: Both journeys already exist (onboarding creates orgs; feature 037 mints
incident-scoped invites). This story is about surfacing them at the new entry point, so it is genuinely
additive and last.

**Independent Test**: From the sign-in page, create a new organization and land signed in; separately,
redeem an invitation and land in the correct organization.

**Acceptance Scenarios**:

1. **Given** a person with no organization, **When** they choose "create an organization", **Then** they
   complete the existing onboarding flow and land signed in to it.
2. **Given** a valid invitation, **When** it is redeemed from this screen, **Then** they land in the
   inviting organization with the role the invitation carries.
3. **Given** a newly created organization, **When** it is created, **Then** it defaults to password
   sign-in — creating an organization never yields an internal or SSO-required one.

---

### Edge Cases

- **An owner whose IdP is broken.** See FR-006 — the sharpest problem in this feature.
- **A person who belongs to several organizations** and types the slug of one they are not a member of:
  the branch is a property of the *organization*, so it resolves normally and membership is enforced
  after authentication, not before. Sign-in must not become a membership oracle.
- **A slug that does not exist.** See FR-009.
- **An organization whose provider is configured but `status != 'active'`**: branch-resolver step 5
  yields password. The screen must not advertise a provider that would fail.
- **`TENANT_IDP_ENABLED` off** while an organization has an active provider: step 2 short-circuits to
  password. The platform switch wins, and the UI must reflect the resolver rather than the database.
- **Returning from a provider with a failed or cancelled authentication** — the person must land back on
  the org screen with a plain message, not a dead end or a raw callback error.
- **Two tabs, two organizations**, signing in concurrently: whatever holds the pending org must not let
  one tab complete into the other's organization.
- **A stored organization that has since been deleted, renamed, or lost the person's membership.**
- **Deep link with a `returnTo`** into an org-scoped page while signed out: after the round trip the
  person should arrive where they were going, and `returnTo` must not be an open redirect.

---

## Requirements *(mandatory)*

### Functional Requirements

**Resolving the branch**

- **FR-001**: The system MUST expose a way for a signed-out browser to learn how a named organization
  authenticates, before any credential is collected.
- **FR-002**: The offered methods MUST be produced by `resolveAuthBranch` and by nothing else. No second
  implementation, no UI-side inference from `is_internal` / `sso_required` / provider status.
- **FR-003**: When the resolver returns an empty list, the system MUST fail closed — show that sign-in
  is unavailable for that organization, surface `operatorError` to operators (log/audit), and **never**
  fall back to password.
- **FR-004**: The system MUST NOT render a credential input belonging to a branch the resolver did not
  offer.
- **FR-005**: The branch MUST be re-resolved server-side at the moment of use. A stored or previously
  fetched branch MUST NOT be trusted to decide how someone authenticates.

**Owner break-glass — the load-bearing one**

- **FR-006**: An organization owner MUST retain a password path even when `sso_required = true`, per
  043's FR-043 ("undisableable" break-glass). The tension is structural: `resolveAuthBranch` grants this
  by comparing `ctx.userId` to `org.ownerUserId`, but at an org-first screen **nobody is authenticated
  yet**, so a pre-auth resolution has no `userId` and will withhold the password branch from exactly the
  owner whose IdP has just broken.
  **RESOLVED (operator, 2026-08-02): operator intervention. No self-service break-glass path is built in
  this feature.** A locked-out owner contacts Landfall, and an operator restores access out of band.

  ⚠️ **This is a deliberate, recorded deviation from feature 043.** 043's FR-043 calls owner break-glass
  **"undisableable"** and its SC-009 requires an organization that misconfigures its IdP to be
  **"recoverable by its owner without operator intervention"**. This feature does not provide that. One
  of the two documents must therefore be reconciled before 043 can be considered fully satisfied — either
  043's FR-043/SC-009 is amended to permit an operator-assisted path, or this decision is revisited.

  **Why it is acceptable now, and exactly when it stops being:** the requirement only bites for an
  organization with `sso_required = true`. At the time of writing **no organization has it set**, only
  one organization exists, and Landfall is pre-customer — so "operator intervention" means the operator
  assisting themselves. **This MUST be revisited before the first customer organization sets
  `sso_required = true`**, because from that moment a broken IdP means a paying customer cannot reach
  their own incident-response tool, and the operator becomes a single point of failure during someone
  else's outage.

  Consequence for the sign-in screen: when the resolver offers no password branch, the screen offers no
  password affordance and no recovery link. It states that sign-in is unavailable and directs the person
  to contact support.
- **FR-007**: Any operator-assisted restoration of access MUST be audited, as 043 already requires of the
  break-glass path it replaces. An out-of-band recovery that leaves no record is worse than the
  self-service path it stands in for.

**Not becoming an enumeration oracle**

- **FR-008**: The organization lookup is unauthenticated by necessity. The system MUST NOT let it reveal
  more than the sign-in screen genuinely needs.
  **RESOLVED (operator, 2026-08-02): methods only, and an unknown slug is indistinguishable.**

  The response carries **the authentication methods and nothing else** — no organization name, no id, no
  provider display name, no issuer URL. A slug that does not exist returns **byte-identically** to a
  password-branch organization, and MUST do the same amount of work (the same number of queries, the
  second against a value that cannot match) so response timing does not separate the two either. This
  follows 029/040's precedent that a refusal must never act as an oracle.

  **Accepted residual, stated plainly:** for a slug the caller *already knows*, the response reveals that
  organization's authentication posture — including that it is Landfall-internal. That is unavoidable
  rather than a concession: redirecting a browser to Keycloak **is** the disclosure, and no design that
  routes correctly can hide it.

  **Consequence for the UI:** the org picker can only display the slug the person typed, not a friendly
  organization name, since the server will not return one to an anonymous caller. Recalled organizations
  (FR-011/FR-012) may still show a name the browser stored from a previous *authenticated* session.
- **FR-009**: A slug that does not exist MUST return the same body, status and shape as a password-branch
  organization, and MUST NOT be distinguishable by response timing.
- **FR-010**: The lookup MUST be rate-limited per-IP, consistent with the existing throttles on
  `/auth/login` (10/min) and `/auth/password-reset` (5/15min).

**Recalling organizations**

- **FR-011**: Previously used organizations MUST be recalled on the same browser and offered as choices.
- **FR-012**: Stored data MUST be the minimum needed to render the choice.
  **RESOLVED (operator, 2026-08-02): `{ slug, displayName, lastUsedAt }` — at most 5 entries, expiring
  after 90 days.**

  - **No email, ever.** A shared or stolen device may reveal *which organizations were used here*, but
    never *who used them*. That distinction is the whole point of the exclusion, and it costs only the
    convenience of a pre-filled email field.
  - **No user id, no organization id, no token, no credential** — consistent with 024/031, which forbid
    exposing raw identifiers to users at all.
  - `displayName` comes from a previous **authenticated** session, never from the public lookup, which
    returns no name (FR-008).
  - Entries MUST be bounded on both axes: the newest 5 are kept, and anything older than 90 days is
    dropped on read so the list cannot accumulate indefinitely on a long-lived device.
- **FR-013**: A person MUST be able to remove a recalled organization, and removal MUST leave nothing
  behind.
- **FR-014**: Recall MUST be a convenience only — never a credential, never a membership claim, and
  never a substitute for FR-005's fresh resolution.

**Entering and returning**

- **FR-015**: For a redirecting branch, the system MUST send the browser to that provider and accept the
  return, landing the person signed in to the organization they chose.
- **FR-016**: `libs/auth/src/branch-resolver.ts` MUST NOT be modified by this feature. Its policy is
  already correct and 043's SC-010 is verified by there being exactly one decision site; this feature
  adds a caller.
- **FR-017**: A person MUST be able to abandon a chosen organization and pick a different one without
  clearing browser state by hand.

- **FR-023**: **A returning person with a valid session MUST go straight into their organization — the
  picker is for signed-out people only.**
  **ADDED (operator, 2026-08-02):** *"After a user first logs in to his existing organization, by
  definition, when he reaches the application again it should be automatically logged to his last known
  organization. Only if he logs out, then he should see the picker."*

  **The session already carries the organization**, so nothing needs to be inferred. Feature 043 pins a
  session to one organization (`libs/auth/src/org-pin.ts`, FR-019/FR-030) and asserts that pin on every
  REST route and WebSocket handshake. A valid session therefore *is* the answer to "which organization",
  and the org-first screen MUST NOT be shown to someone who already has one.

  This is deliberately **not** driven by the recalled-organizations list (FR-011/FR-012). Browser storage
  is an unauthenticated convenience hint; it MUST NOT decide where an authenticated person lands. Session
  first, recall only when there is no session.

- **FR-024**: Signing out MUST be what returns a person to the picker. After sign-out the session is
  gone, so the next visit resolves to no organization and the org screen is shown — with the recall list
  (FR-011) making re-entry one click.

- **FR-025**: **Switching organization MUST be a distinct action from signing out.** Because the pin is
  one-organization-per-session, a person who belongs to several cannot be in two at once; changing
  organization means obtaining a differently-pinned session. That MUST be reachable without making them
  sign out and back in, and it MUST NOT weaken the pin — a session pinned to A never becomes valid for B.

- **FR-026**: A session that is expired, revoked, or whose organization is no longer accessible (removed
  membership, bumped `sessionGeneration`) MUST fall back to the picker rather than erroring. Losing
  access to one organization must not strand a person who still belongs to others.
- **FR-018**: `returnTo` MUST be confined to paths within this application.
- **FR-019**: The pending organization MUST be held so that concurrent sign-ins in different tabs cannot
  complete into each other's organization.

**Not regressing what works**

- **FR-020**: Direct password sign-in for an organization whose resolved branch includes password MUST
  keep working exactly as today.
- **FR-021**: Existing sessions MUST remain valid across this change; nobody is signed out by deploying
  it.
- **FR-022**: The `landfall` organization MUST end up genuinely authenticating through Keycloak in the
  browser — the concrete acceptance test for the defect described in "Why this exists".

### Key Entities

- **Organization sign-in posture**: how one organization authenticates — derived, never stored. Sourced
  from the existing `organizations` columns (`is_internal`, `sso_required`, `owner_user_id`) and its
  provider, evaluated by `resolveAuthBranch`.
- **Recalled organization**: a browser-local hint that a person has used an organization before. Not
  authoritative, not a credential, carries no membership.
- **Pending sign-in**: the organization chosen but not yet authenticated into, surviving a redirect to
  an external provider and back.

**No schema change is anticipated.** Every field the resolver needs already exists (043 migration
`0020_org_sso_policy`).

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: From one starting URL, three organizations configured three ways reach three different,
  correct authentication screens, and none renders another branch's credential field.
- **SC-011**: A request for a nonexistent slug and one for a password-branch organization are
  indistinguishable — identical body and status, and no timing signal that separates them.
- **SC-002**: The set of methods offered equals `resolveAuthBranch`'s output for every configuration in
  its existing unit-test matrix, asserted against the function itself.
- **SC-003**: An internal organization in a Keycloak-less environment fails closed, with the operator
  error recorded and no password form shown.
- **SC-004**: An organization whose provider is broken and which offers no password branch shows a clear
  "sign-in unavailable, contact support" state — never a dead end, a raw error, or a password field that
  cannot work. Operator-assisted restoration is audited (FR-006/FR-007).
- **SC-005**: `resolveAuthBranch` has at least one non-test caller in `apps/`, and still exactly one
  definition — 043's SC-010 continues to hold.
- **SC-006**: Signing in to the `landfall` organization goes through Keycloak, and disabling the password
  branch for it changes nothing about whether sign-in succeeds.
- **SC-007**: A returning person with a valid session reaches their organization's app with **no
  interaction at all** — no picker, no credential prompt (FR-023). A signed-out person reaches their
  organization's authentication screen in one interaction.
- **SC-013**: After signing out, the next visit shows the picker with the recall list populated, and
  re-entry to a recently used organization takes one click.
- **SC-014**: A session pinned to organization A never grants access to organization B — switching
  organization yields a differently-pinned session, and the old one is not silently reused (FR-025).
- **SC-015**: An expired or revoked session, or one for an organization the person can no longer access,
  lands on the picker rather than an error page (FR-026).
- **SC-008**: Browser storage after sign-in contains only `{ slug, displayName, lastUsedAt }` — asserted,
  not eyeballed. In particular it contains no email, no user or organization id, and no token.
- **SC-012**: The recall list never exceeds 5 entries, and an entry older than 90 days is gone on the
  next read.
- **SC-009**: A stale recalled organization whose posture has changed still authenticates by its current
  posture.
- **SC-010**: Password sign-in for a password-branch organization is unchanged, and no existing session
  is invalidated by the deploy.

---

## Assumptions

- Organization slugs are already semi-public (they appear in URLs, invitations and the connector's
  resource URLs), so asking for one before authenticating is not a new disclosure. **The authentication
  posture attached to a slug is new** — hence FR-008.
- `resolveAuthBranch` encodes the intended policy correctly. This feature is a caller, not a revision.
- The tenant-OIDC round trip (`/o/:slug/auth/sso/start` → `/callback` → `SsoCompletePage`) works as 043
  built it. A Keycloak browser round trip is **not** yet proven end-to-end and is the main unknown —
  the realm, issuer and JWKS are verified live, but no browser flow has ever exercised them.
- Only `landfall` is internal, and internal status stays operator-set via SQL, absent from every admin
  API (043 migration `0020`'s own note).
- `TENANT_IDP_ENABLED` remains the platform switch; when off, everyone gets password regardless of
  per-org configuration.
- No new external dependency and no schema change are expected. If planning finds otherwise, that is a
  finding worth recording rather than absorbing.

---

## Out of Scope

- Changing `resolveAuthBranch`'s policy (FR-016).
- Per-tenant IdP administration UI — 043 built it.
- SCIM, entitlements, and the premium gating of SSO — 043, unchanged here.
- Email-domain-based org discovery ("we recognise your domain, here is your org"). Tempting adjacent
  feature; it is a different disclosure question and belongs in its own spec.
- The MCP connector's authorization screen (042), which resolves its own branch server-side and does not
  use this UI.
- Removing the password branch from `POST /auth/login` for orgs that should not have it. That is the
  natural follow-on once this ships and is worth its own decision, since it is the step that can lock
  people out.

---

## Open Questions for `/speckit.clarify`

**None — every question is resolved** (2026-08-02). FR-006 (operator-assisted recovery, recorded as a
deviation from 043's FR-043/SC-009), FR-008 (methods only, unknown slug indistinguishable), FR-012
(`{slug, displayName, lastUsedAt}`, 5 entries, 90 days, never an email).

The spec is ready for `/speckit.plan`.

---

## Notes carried from the session that produced this spec (2026-08-01)

Verified live on `dev`, so the next session need not re-derive it:

- `resolveAuthBranch` has **zero** non-test callers. Confirmed by grep across `apps/` and `libs/`.
- `POST /auth/login` reads neither `isInternal` nor `ssoRequired` — `auth.service.ts` has no reference to
  either.
- `LoginForm.tsx` probes for an SSO method on email blur; both candidate endpoints
  (`/auth/sso/discover`, `/auth/discover`) return **404**, and the code comments that it "falls through
  to the password form" — which is what happens, always.
- `organizations` already has `is_internal`, `sso_required`, `jit_provisioning_enabled`,
  `default_role_id`, `session_generation` from migration `0020_org_sso_policy`.
- On `dev`: `landfall` is `is_internal = t`, `sso_required = f`; `jhonny@landfalls.ai` has an active
  membership, a usable password, **and** a linked `keycloak` identity.
- Keycloak is live and correct: issuer `https://api-dev.landfalls.ai/auth/realms/landfall`, JWKS 200,
  realm clients `landfall-core` / `landfall-cli` / `landfall-mobile` imported.
- **Caddy routes only Keycloak's own prefixes** — `/auth/realms/*`, `/auth/admin/*`, `/auth/resources/*`,
  `/auth/js/*`. A blanket `/auth/*` previously swallowed core-api's `/auth/login`, `/auth/register` and
  `/auth/password-reset` and broke native sign-in for every organization. **Any new sign-in route placed
  under `/auth/` must not collide with those four prefixes**, or it will be silently proxied to Keycloak.
- `MCP_GATEWAY_ENABLED=true` on `dev`; the connector's OAuth metadata serves and resolves its branch
  independently of this UI.
