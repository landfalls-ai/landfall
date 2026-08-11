# Feature Specification: CLI/API Key Authentication with IdP-Aware OAuth2

**Feature Branch**: `102-cli-api-key-auth`
**Created**: 2026-08-11
**Status**: Draft
**Input**: User description: "CLI/API key authentication with IdP-aware OAuth2 fallback: today `landfall login` mints a CLI-scoped session by opening a browser handoff page (`/cli-auth` → `POST /auth/cli-handoff` → loopback POST to the CLI). That backend route is currently gated behind `TENANT_IDP_ENABLED` (off by default) inside `TenantAuthController`, alongside unrelated SSO federation admin endpoints, so it 404s and CLI login is broken on any deployment where that flag is off — confirmed live against api.landfalls.ai and api-dev.landfalls.ai today (2026-08-11). Requested direction from the operator: redesign the CLI/API authentication mechanism around two paths, chosen by whether the organization has a tenant IdP connected (feature 043's tenant-idp federation): (1) No IdP connected: each user can mint their own long-lived API key from the web app, scoped to that user and organization, revocable, never shown again after creation. The CLI authenticates by presenting this key rather than going through the browser-handoff dance. (2) IdP connected: CLI authentication goes through OAuth 2.0 against that organization's own IdP."

## Context Established During Specification

This feature starts from a confirmed, reproduced defect, not a hypothesis: as of 2026-08-11,
`POST {api}/auth/cli-handoff` returns 404 on both `api.landfalls.ai` and `api-dev.landfalls.ai`
because the controller that owns it (`TenantAuthController`) is only mounted when
`TENANT_IDP_ENABLED=true` (default off) — a flag meant to gate customer SSO *federation admin*
surfaces, not the CLI handoff route that got swept into the same conditional. Every `landfall
login` attempt against the live deployment currently fails for every user, regardless of account
or organization.

Prior art this feature must not contradict: feature 043 deliberately moved the CLI **away** from
speaking OAuth 2.1 directly to an identity provider, specifically because a customer's own OIDC
provider (e.g. Google Workspace) issues the same `iss` value to every one of ITS customers —
so a token cannot identify which Landfall organization it belongs to without something else
pinning it first. 043's fix was to make the *browser* — which already knows its signed-in
organization — hand a Landfall-minted, org-pinned session to the CLI over a loopback listener.
This is why "OAuth2 when an IdP is connected" (this feature's second path) is scoped as reuse of
that already-solved browser hand-off, not a new CLI-native OIDC client — see Clarification Q1.

## Clarifications

### Session 2026-08-11

- Q: For an organization with a tenant IdP connected, should CLI sign-in reuse the existing
  browser-handoff flow (the browser, already signed in via the tenant's IdP, hands an org-pinned
  session to the CLI — once the 404 defect above is fixed), or should the CLI speak OAuth 2.1 /
  OIDC directly to the tenant's IdP as its own native client? → A: Reuse the browser-handoff flow.
  A CLI-native OIDC client would reintroduce the exact multi-tenant issuer-collision problem
  feature 043 was built to eliminate (Google Workspace, Okta-with-shared-tenant, etc. do not
  produce a globally unique `iss`/`sub` per Landfall organization). The browser already resolves
  "which organization, authenticated how" before anything is minted; the CLI keeps not knowing or
  caring which branch was used, exactly as 043 intended.
- Q: Can a user hold more than one active API key at a time (e.g., one per machine or CI job), or
  exactly one that a new key silently replaces? → A: Multiple named keys, independently revocable.
  A single shared key forces every CLI-connected machine and CI job to break the moment any one of
  them needs to rotate, and gives no way to tell from an audit trail which machine made a given
  call — both unacceptable for a product whose own selling point is trustworthy incident audit
  trails (Principle II).
- Q: Does shipping API keys retire the browser-handoff session flow for no-IdP organizations, or
  do both remain available? → A: Both remain available. Browser-handoff stays the path `landfall
  login` uses interactively (a human at a terminal, once); API keys are for the cases
  browser-handoff structurally cannot serve — a CI job, a script, a headless machine with no
  browser to open. Removing either would regress a currently-working use case for no added
  clarity.
- Q: Should an organization's `sso_required` setting also block creation of, or revoke, personal
  API keys? → A: No — API keys are a deliberately separate credential class, unaffected by
  `sso_required`. That setting governs interactive human sign-in; a personal API key is a
  developer/machine credential, the same separation many comparable products already draw between
  "humans must use SSO to sign in" and "service/API credentials are managed independently."
- Q: What is the cap on active API keys per user per organization? → A: 10.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Fix broken interactive CLI sign-in (Priority: P1)

A person in an organization with no tenant IdP connected runs `landfall login` from their
terminal. Today this fails unconditionally (the defect above). After this feature, it succeeds:
their browser opens, they sign in the way they already do on the web (native password), and the
CLI receives a working, org-pinned credential — restoring the flow to the state its own design
already describes, on every deployment regardless of the `TENANT_IDP_ENABLED` flag's value.

**Why this priority**: This is the currently-broken baseline case. Every other story in this
feature is additive; this one is a regression fix and must land first — nothing else in this spec
matters if the most common sign-in path stays broken.

**Independent Test**: On a deployment with `TENANT_IDP_ENABLED` left at its default (off), run
`landfall login` for a user in an organization with no tenant IdP connected. Sign in via the
browser. Confirm the CLI reports success and subsequent commands (e.g. `landfall instance`, `note
"test"`) succeed using the cached credential.

**Acceptance Scenarios**:

1. **Given** a deployment with `TENANT_IDP_ENABLED` unset (its default), **When** a user runs
   `landfall login` and completes sign-in in the browser with their organization's native
   password, **Then** the CLI receives and caches a working credential and reports success.
2. **Given** the same setup, **When** the user runs any read command that requires
   authentication, **Then** it succeeds using the cached credential, with no dependency on
   `TENANT_IDP_ENABLED`.

---

### User Story 2 - Mint and use a personal API key for headless/non-interactive use (Priority: P1)

A person wants to use the Landfall CLI from a place with no browser to open — a CI pipeline, a
cron job, a remote headless machine — where the interactive browser-handoff flow cannot run at
all. They go to the web app, create a new named API key (e.g. "ci-nightly-report"), and the app
shows them the key's full value exactly once. They configure the CLI or a script with that key,
and it authenticates as that person, scoped to that organization, without ever opening a browser.

**Why this priority**: This is the feature's core new capability and the reason the operator asked
for it — the browser-handoff flow, even once fixed, structurally cannot serve any unattended or
headless caller, which is a real and currently-unserved need.

**Independent Test**: Create an API key via the web app for a test user. Configure a script or the
CLI to present only that key (no browser, no cached session). Confirm authenticated calls succeed
and are attributed to the key's owning user and organization, and that a fresh browser session was
never involved.

**Acceptance Scenarios**:

1. **Given** a signed-in user, **When** they create a new named API key from the web app, **Then**
   the full key value is displayed exactly once, and every later view of that key shows only a
   truncated, non-reversible reference (e.g. its name and last few characters).
2. **Given** a valid API key, **When** a script presents it as CLI/API credentials with no browser
   session available, **Then** authenticated requests succeed and are correctly attributed to the
   key's owning user and organization.
3. **Given** an organization with a tenant IdP connected and `sso_required` enabled for that
   organization, **When** a user attempts to create a new API key, **Then** the system honors
   whatever the organization has decided about non-SSO credentials for that org (see FR-011) rather
   than silently allowing a bypass of its SSO requirement.

---

### User Story 3 - Revoke a compromised or retired API key (Priority: P1)

A person who created an API key for a machine that is being decommissioned, or that they suspect
is compromised, goes to the web app, finds that specific named key in their list, and revokes it.
Every future request presenting that key is refused immediately; the person's other keys and
sessions are unaffected.

**Why this priority**: An API key is a long-lived bearer credential with no built-in expiry in the
common case — the ability to kill one immediately, without collateral impact, is inseparable from
being willing to issue one in the first place. Shipping key creation without revocation is not a
smaller version of this feature; it is a different, unacceptable feature.

**Independent Test**: Create two API keys for the same user. Revoke one. Confirm requests
presenting the revoked key are refused immediately and requests presenting the other key continue
to succeed.

**Acceptance Scenarios**:

1. **Given** a user with two active API keys, **When** they revoke one from the web app, **Then**
   requests presenting that key are refused from that point forward.
2. **Given** the same setup, **When** requests present the still-active key, **Then** they
   continue to succeed, unaffected by the other key's revocation.
3. **Given** a revoked key, **When** its owner views their key list, **Then** it is clearly shown
   as revoked (including when it was revoked), not silently removed from the list.

---

### User Story 4 - Sign in against a connected tenant IdP (Priority: P2)

A person in an organization that has connected its own IdP (feature 043) runs `landfall login`.
Their browser opens, redirects them through their organization's own identity provider exactly as
the web app already would, and the CLI receives an org-pinned credential — with the CLI itself
never learning or needing to know that a third-party IdP was involved.

**Why this priority**: Important for organizations that have adopted tenant IdP federation, but
scoped (per Clarification Q1) as making the already-designed browser-handoff mechanism actually
work end-to-end for these organizations too, rather than new CLI-side protocol work — so it rides
along with User Story 1's fix rather than requiring independent new plumbing.

**Independent Test**: On an organization with a tenant IdP connected, run `landfall login`.
Confirm the browser redirects through that organization's IdP (not a Landfall password form), and
that the CLI ends up with a working, org-pinned credential afterward.

**Acceptance Scenarios**:

1. **Given** an organization with a tenant IdP connected, **When** a user runs `landfall login`,
   **Then** their browser is taken through that organization's own sign-in, and the CLI ends up
   holding a working, org-pinned credential.
2. **Given** the same organization also has `sso_required` enabled, **When** a user who
   authenticated via the tenant IdP uses their CLI credential, **Then** the credential correctly
   reflects that it was obtained via the organization's IdP (for any policy that reads how the
   caller authenticated).

---

### User Story 5 - A CLI auth page that feels like Landfall (Priority: P3)

**Scope correction (2026-08-11):** the operator clarified, after seeing the first
implementation, that this story is about the CLI's OWN auth surface — specifically the browser
page rendered mid-`landfall login` (the OAuth2-style browser handoff) — and explicitly NOT the
general web app sign-in page (the org-first picker / password / SSO form ordinary members use to
enter the war room). The first pass over-applied the redesign to both; it was reverted from the
general sign-in page and kept only on the CLI handoff page. That page is a one-off, technical
"you're bridging to your terminal" moment, which is what makes a branded flourish fit there in a
way it wouldn't on the page most members see many times a day for an unrelated purpose.

Today's CLI browser-handoff page (`CliAuthHandoff.tsx`, rendered by `/cli-auth`) is a bare,
undecorated card. It's redesigned to be clean and uncluttered, crowned by Beacon (the brand's pixel
lighthouse mascot, already used across the marketing site) standing watch above the same
storm-to-shore animation already used on the marketing site's "How it works" section, paired with a
short, warm line in the product's existing voyage vocabulary ("Every incident is a voyage.", "storm
to shore") rather than a generic status message alone.

**Why this priority**: Purely visual/brand polish on a page that already functions — it must not
block or complicate any of the authentication mechanics in Stories 1-4, which is why it is
sequenced last and independently. A person must be able to complete `landfall login` successfully
whether or not this story ships.

**Independent Test**: Load `/cli-auth?port=…&nonce=…`. Confirm Beacon and the storm-to-shore
animation render above a clean, uncluttered card with a voyage-themed line, without changing how
the handoff itself behaves — the same acceptance scenarios from Stories 1 and 4 still pass
unmodified. The general sign-in page (org-first picker / password / SSO form) is explicitly
unchanged by this story.

**Acceptance Scenarios**:

1. **Given** a person's browser opens `/cli-auth` mid-`landfall login`, **When** the page loads,
   **Then** they see Beacon positioned above a storm-to-shore animation, a short voyage-themed
   line, and an otherwise clean handoff card — with no functional change to how the handoff itself
   behaves.
2. **Given** the redesigned page, **When** the handoff completes (success, needs-signin, or error
   phase), **Then** every existing acceptance scenario from Stories 1 and 4 still passes — this
   story changes only what the page looks like.
3. **Given** the page on a small/mobile viewport, **When** it renders, **Then** the animation and
   mascot scale or reflow rather than pushing the card below the fold or off-screen.
4. **Given** a person using a screen reader or with reduced-motion preferences set, **When** they
   load the page, **Then** the animation is announced/skipped appropriately (meaningful alt text,
   no motion forced on someone who has asked their system not to show it) and the card remains
   fully usable without the animation ever loading.
5. **Given** the general web app sign-in page (org-first picker / password / SSO form, used to
   enter the war room), **When** it renders, **Then** it is byte-for-byte unchanged from before this
   story — no Beacon, no animation, no punchline. This is an explicit non-goal, not an oversight.

---

### Edge Cases

- What happens when a user presents an API key that has been revoked? → Refused with the same
  shape as an invalid/missing credential (no distinct "revoked" signal is exposed to the caller,
  to avoid giving an attacker probing feedback about a specific key's history).
- What happens when a user presents an API key belonging to an organization the key's own user is
  no longer a member of (e.g., removed from the org after the key was created)? → Refused; a key's
  authority never outlives its owner's active membership in the organization it was scoped to.
- What happens when someone tries to create an API key while not signed in? → Refused; key
  creation requires an already-authenticated web session, exactly like any other account-settings
  action.
- What happens when the organization's `sso_required` policy is enabled after an API key already
  exists? → Governed by the same decision as FR-011; existing keys are not silently
  grandfathered around a policy the organization just turned on.
- What happens when a user creates many API keys? → Bounded (see FR-013) so the list stays
  reviewable and an abandoned/compromised account cannot mint unbounded long-lived credentials.
- What happens when `landfall login`'s browser-handoff flow is used against an organization that
  has since connected a tenant IdP mid-session, or an org that has none? → The browser always
  reflects the organization's *current* sign-in method at the moment of handoff — this feature
  introduces no caching of that decision beyond what the existing org-first sign-in screen (045)
  already does.
- What happens to a request authenticated by an API key when the presenting caller also carries an
  unrelated browser session cookie? → The API key is evaluated on its own; it never inherits or is
  widened by an unrelated session.
- What happens when the CLI browser-handoff page's animation asset fails to load, or the visitor
  has reduced-motion set? → The handoff card remains fully visible and usable regardless; the
  animation is decorative and never gates or delays completing `landfall login` (FR-020).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The CLI browser-handoff sign-in flow (`landfall login`) MUST succeed for a user in
  an organization with no tenant IdP connected, on any deployment, regardless of the state of any
  flag gating unrelated tenant-IdP-federation admin features.
- **FR-002**: A signed-in user MUST be able to create a new, named API key for themselves, scoped
  to exactly one organization they are an active member of.
- **FR-003**: The full value of a newly created API key MUST be shown to its creator exactly once,
  at creation time. No later view (list, detail, or any other surface) may display or allow
  recovery of the full value.
- **FR-004**: A user MUST be able to list their own API keys, showing at minimum: the name given
  at creation, a non-reversible truncated reference, creation time, last-used time (if ever used),
  and revocation status.
- **FR-005**: A user MUST be able to hold more than one active API key at a time, each
  independently creatable, usable, and revocable (Clarification Q2).
- **FR-006**: A user MUST be able to revoke any of their own API keys. Revocation MUST take effect
  for the next request presenting that key — no meaningful grace window.
- **FR-007**: A request authenticating with an API key MUST be attributed to the exact user and
  organization the key was created for, with the same authority that user's other credentials
  (session, browser-handoff) carry within that organization — not more, not less.
- **FR-008**: An API key's authority MUST be void the moment its owning user is no longer an
  active member of the organization it was scoped to, even if the key itself was never explicitly
  revoked.
- **FR-009**: A request presenting a revoked, expired, or otherwise invalid API key MUST be
  refused with a response indistinguishable from a request presenting no credential at all — it
  must not reveal whether the key ever existed, was revoked, or belonged to someone else's
  account.
- **FR-010**: For an organization with a tenant IdP connected, `landfall login` MUST authenticate
  the user through that organization's own IdP by reusing the existing browser-handoff mechanism
  (the browser resolves the IdP sign-in; the CLI receives an org-pinned credential afterward) —
  the CLI itself MUST NOT implement a direct OIDC/OAuth client against the tenant's IdP
  (Clarification Q1).
- **FR-011**: An organization's `sso_required` setting MUST NOT block creation of, or revoke,
  personal API keys — API keys are a deliberately separate credential class from interactive
  human sign-in, and `sso_required` governs only the latter.
- **FR-012**: Every use of an API key to authenticate a request MUST be auditable to that specific
  key (not merely to the user), so a compromised-key investigation can distinguish its activity
  from the same user's other credentials.
- **FR-013**: A single user MUST NOT hold more than 10 active API keys per organization. An
  attempt to create an 11th while 10 are active MUST be refused with a message telling the user to
  revoke an existing key first, not a silent failure.
- **FR-014**: Requests authenticated by an API key MUST be subject to rate limiting, consistent
  with the protections already applied to other authenticated request paths.
- **FR-015**: The existing browser-handoff session flow MUST remain available for interactive
  sign-in after this feature ships (Clarification Q3) — API keys are additive, not a replacement.
- **FR-016**: Every "every new integration ships with docs" commitment (constitution v1.1.0)
  applies here: the public docs site MUST gain a customer-facing guide covering both creating/
  revoking a personal API key and, for organizations with a tenant IdP, what `landfall login`
  does differently.
- **FR-017**: The CLI browser-handoff page ONLY (`CliAuthHandoff.tsx`, `/cli-auth`) MUST be
  redesigned to a clean, uncluttered layout crowned by Beacon (the existing brand lighthouse
  mascot) positioned above the existing storm-to-shore animation already used on the marketing
  site, with a short, warm line drawn from the product's existing voyage vocabulary in place of a
  generic status message alone. The general web app sign-in page (org-first picker / password /
  SSO form) is explicitly OUT of scope and MUST remain unchanged — a corrected scope, after the
  first implementation over-applied this to both (Clarification, 2026-08-11).
- **FR-018**: The redesign MUST reuse the already-established brand assets and visual language
  (Beacon, the storm-to-shore animation, the existing voyage/storm/shore color and copy vocabulary)
  rather than introducing a new, one-off visual identity for this page alone.
- **FR-019**: The redesign MUST NOT change any sign-in mechanics — every acceptance scenario in
  User Stories 1 and 4 MUST continue to pass unmodified; this story is visual only.
- **FR-020**: The animation MUST degrade gracefully: it MUST honor the visitor's reduced-motion
  preference, MUST carry meaningful alt/text description for screen readers, and its failure to
  load MUST never block or visually break the underlying handoff card.

### Key Entities *(include if feature involves data)*

- **API Key**: A long-lived credential belonging to exactly one user within exactly one
  organization. Has a human-chosen name, a creation time, an optional last-used time, and a
  revocation state (active, or revoked at a specific time). Its full secret value exists outside
  the system's own storage the instant after creation — only enough is retained to recognize a
  presented key and to show a truncated reference, never enough to reconstruct or redisplay it.
- **(Existing) Principal / credential family**: This feature adds "API key" as a new member of
  the set of ways a request can already be authenticated (native session, browser-handoff session,
  Keycloak/tenant-OIDC) — it does not change how any existing family is verified or scoped.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: `landfall login` succeeds for a fresh user on a default (no-IdP,
  `TENANT_IDP_ENABLED` unset) deployment, with zero manual operator intervention required — closing
  the defect this feature started from.
- **SC-002**: A person can go from "no API key" to "a script authenticating successfully with a
  new API key" in under two minutes, with no browser interaction required by the script itself.
- **SC-003**: Revoking an API key takes effect for the very next request that presents it — no
  request succeeds using a key that has already been revoked.
- **SC-004**: 100% of requests authenticated by an API key are traceable, in an audit record, to
  the specific key that authenticated them (not just the owning user).
- **SC-005**: A user in an organization with a tenant IdP connected completes `landfall login`
  through that organization's own sign-in with no more manual steps than a user in a no-IdP
  organization signing in with a password.
- **SC-006**: The existing (pre-feature) browser-handoff interactive sign-in continues to work
  exactly as before for every organization type, with zero regression in the automated suite that
  already covers it.
- **SC-007**: The redesigned CLI browser-handoff page (Beacon, storm-to-shore animation,
  voyage-themed line) renders correctly on both desktop and mobile viewports, with zero change to
  `landfall login` success rate — and the general web app sign-in page renders byte-identically to
  before this feature.

## Assumptions

- The browser-handoff mechanism itself (loopback listener, nonce, org-pinned session minting) is
  sound in design — feature 043's own header explains why it exists — and this feature's P1 fix
  is to correct its deployment gating, not to redesign it.
- "OAuth 2.0 against the organization's own IdP" for a tenant-IdP-connected organization is
  satisfied by that organization's browser sign-in already going through its configured IdP
  (feature 043) — the browser-handoff page inherits whatever authentication the browser session
  used, with no separate CLI-side OAuth client needed (Clarification Q1).
- API keys are a *personal* credential (tied to one user), not an organization-wide service
  account — a distinct future capability if ever needed, out of scope here.
- API keys, once issued, do not expire on a fixed schedule by default — they remain valid until
  explicitly revoked or their owner's membership ends — mirroring how most developer-facing API
  key systems behave, and consistent with this being a human-managed, human-revocable credential
  rather than a short-lived token.
- The currently-installed public `landfall-cli` (v0.3.1) does not yet know how to present an API
  key; CLI-side support for consuming an API key (e.g. a new `--api-key` flag or config field, or
  a non-interactive `landfall login --token`) is in scope for this feature's implementation but is
  a change to the separate public `landfalls-ai/landfall-cli` repository (feature 050's extraction),
  sequenced like any other cross-repo dependency this project has handled before.
- Rate limiting and audit logging for API-key-authenticated requests reuse the product's existing
  `@nestjs/throttler` and audit-interceptor infrastructure rather than introducing new mechanisms.
- The sign-in page redesign (Story 5) reuses assets and copy voice already established on the
  public marketing site (`apps/marketing`) — Beacon the lighthouse mascot, the storm-to-shore
  animation, and the existing "voyage" vocabulary ("Every incident is a voyage.") — rather than
  commissioning new artwork or a new tagline. The exact punchline wording is a design-review detail
  left to `/speckit.plan`, not fixed here.
