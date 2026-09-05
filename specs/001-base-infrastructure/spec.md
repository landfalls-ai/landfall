# Feature Specification: Base Platform Infrastructure

**Feature Branch**: `001-base-infrastructure`
**Created**: 2026-07-21
**Status**: Draft
**Input**: User description: "I want you to create the base infrastructure for the application so you need to read all the documents you need to read the design and you need to create the plan to create the infrastructure in which in future we will create all the features"

## Overview

This feature establishes the **foundational platform** for **Landfall** (the situation-room incident-response product) — the shared skeleton on which every future feature is built. It is deliberately *not* an incident-response feature itself: no agent crew, no generative canvas, no observability adapters. It delivers the cross-cutting foundations those features will depend on: a place for services to live and ship, **self-service customer onboarding, per-organization tenancy, and subscription billing**, enterprise-grade identity and access, the event-sourced incident/state backbone, realtime propagation, audit, and a baseline that scales horizontally from day one.

A new customer must be able to onboard **out of the box**: sign up with a passwordless **magic link**, create their organization, receive their own dedicated, isolated tenant reachable at a unique workspace URL, start on a default plan, and invite teammates — with no manual or vendor-side setup. From there an organization can upgrade its subscription plan and optionally connect its enterprise identity provider (OIDC) and automated provisioning (SCIM).

Success for this feature means a future team can start a new feature (e.g. "Diagnosis Agent" or "generative canvas") on top of this foundation without first having to build onboarding, billing, authentication, tenancy, permissions, the event backbone, deployment, or observability plumbing.

## Clarifications

### Session 2026-07-21

- Q: How should each organization's unique workspace URL be addressed? → A: Path per org (single domain, org slug in the path, e.g. `landfall.app/o/acme`).
- Q: Can one person (same email) belong to more than one organization? → A: Yes — multiple orgs per person, each membership isolated, session scoped to one org at a time.
- Q: What is the default plan a new organization lands on at onboarding? → A: A free-forever starter tier plus a time-limited trial of a higher tier; on trial expiry the org reverts to the free starter tier.
- Q: What should subscription plans actually limit/enforce in this foundation? → A: Seats plus per-plan feature flags (feature gating), via a generic entitlement mechanism extensible to more quota dimensions later.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A developer can create and run a new service on the platform (Priority: P1)

A platform engineer scaffolds a new service in the shared codebase, runs the whole platform locally with one documented command, and sees their service start, register, pass a health check, and read its configuration from the environment. When they push, automated checks (build, lint, test) run and the service produces a deployable artifact.

**Why this priority**: This is the literal "infrastructure in which we will create all the features." Without a place for services to live, start, be configured, be tested, and be deployed, no other feature can be built. It is the minimum viable foundation and delivers value on its own (a running, extensible skeleton).

**Independent Test**: Clone the repository, run the documented bootstrap/run command, confirm a reference service starts and its health check reports healthy; add a trivial second service and confirm it runs alongside the first and shares common building blocks (config, logging, error handling); open a pull request and confirm automated build/lint/test checks execute and gate merge.

**Acceptance Scenarios**:

1. **Given** a clean checkout, **When** the developer runs the documented bootstrap command, **Then** the platform and a reference service start locally and the service's health check reports healthy.
2. **Given** the running platform, **When** the developer changes a configuration value via environment/config, **Then** the service picks up the value without code changes.
3. **Given** a proposed change, **When** it is submitted for review, **Then** build, lint, and automated tests run automatically and must pass before merge.
4. **Given** the shared codebase, **When** a developer generates a new service, **Then** it inherits the common foundations (config, health, logging, error handling, auth hooks) without re-implementing them.

---

### User Story 2 - A new customer onboards and creates their organization (out of the box) (Priority: P1)

A brand-new user arrives with no prior setup, signs up using a passwordless **magic link** sent to their email (a native onboarding sign-in that works before any enterprise identity provider is configured), and creates an organization. Doing so automatically provisions a **dedicated, isolated tenant** for that organization, reachable at a **unique workspace URL** belonging only to them, and places the organization on a **default plan**. The creating user becomes the organization's owner/first administrator. No manual step, sales hand-off, or vendor-side configuration is required.

**Why this priority**: Self-service onboarding is the front door to the product and an explicit out-of-the-box requirement. Every other tenant-scoped capability (identity, incidents, invites, billing, audit) presupposes that a tenant exists and was created by *someone* who owns it. Getting the tenant lifecycle and isolation boundary right at the foundation is what makes multi-tenant operation additive rather than a rewrite.

**Independent Test**: From a clean state, request a magic link, complete sign-up, and create an organization; confirm a dedicated tenant is provisioned, a unique workspace URL resolves to it, the creating user is signed in as owner/admin, the organization is on a default plan, and its data is isolated from any other organization's.

**Acceptance Scenarios**:

1. **Given** a new visitor with no account, **When** they request a magic link and follow it, **Then** their email is verified and they are signed in without setting a password.
2. **Given** a verified new user, **When** they create an organization, **Then** a dedicated isolated tenant is provisioned automatically, they become its owner/administrator, and it starts on the free starter tier with a time-limited trial of a higher tier active.
3. **Given** a newly created organization, **When** its workspace URL is opened, **Then** it resolves to that organization's tenant and only that tenant's data is accessible through it.
4. **Given** onboarding before any enterprise SSO is configured, **When** the user signs up via magic link, **Then** they can create and use the organization immediately.
5. **Given** two organizations created independently, **When** each is used, **Then** neither can see or affect the other's data, users, incidents, or audit log.
6. **Given** an organization owner, **When** they later enable enterprise SSO (OIDC) and/or automated provisioning (SCIM) for their tenant, **Then** existing members retain access and the change requires no code deployment.

---

### User Story 3 - An organization owner invites teammates to the workspace (Priority: P1)

An organization owner or admin invites colleagues by email. Each invitee receives an invitation, accepts it (verifying via magic link if they have no account yet), and joins **that organization's tenant** with an assigned role — without an administrator manually creating accounts. Invitations can be revoked and expire.

**Why this priority**: Onboarding a single owner has little value until the team is in the room. Invitations are the self-service growth path for a workspace and are distinct from enterprise auto-provisioning (SCIM). This completes the "create org → build the team" out-of-the-box loop.

**Independent Test**: As an org admin, invite a teammate by email; confirm the invitee can accept (via magic link) and become an active member of the correct tenant with the assigned role; revoke a pending invitation and confirm it can no longer be accepted; let an invitation expire and confirm the same.

**Acceptance Scenarios**:

1. **Given** an org admin, **When** they invite a teammate by email with a chosen role, **Then** the teammate can accept and become an active member of that organization's tenant with that role.
2. **Given** an invited teammate who accepts, **When** they enter the workspace, **Then** they land only in the inviting organization's tenant and nowhere else.
3. **Given** a pending invitation, **When** the admin revokes it or it expires, **Then** it can no longer be accepted.
4. **Given** a user who is not an authorized inviter, **When** they attempt to invite someone, **Then** the action is denied and recorded.
5. **Given** a person invited to a second organization, **When** they accept, **Then** they hold a separate, isolated membership per organization and each session is scoped to one organization at a time.
6. **Given** an invitation that would exceed the organization's plan seat limit, **When** it is sent or accepted, **Then** the platform blocks it with a clear upgrade path.

---

### User Story 4 - A user signs in with enterprise SSO and is authorized by role (Priority: P1)

Once an organization has connected its identity provider, its users authenticate through standards-based single sign-on. In every organization (whether using magic-link onboarding auth or enterprise SSO), every protected action is checked against the user's roles and fine-grained permissions before it is allowed.

**Why this priority**: Security is a first-class, day-one requirement (not a later hardening pass). Every future feature acts on behalf of an authenticated, authorized identity within a tenant. The event backbone, incident actions, and admin functions are all meaningless without knowing *who* is acting and *whether they may*.

**Independent Test**: Configure a test identity provider for an organization, complete an SSO login, receive an authenticated session scoped to that tenant; attempt a protected action with a role that lacks the required permission and confirm it is denied; grant the permission and confirm it is allowed.

**Acceptance Scenarios**:

1. **Given** an organization configured with an OIDC identity provider, **When** a user completes the SSO flow, **Then** they receive an authenticated session scoped to that organization's tenant.
2. **Given** an authenticated user without the required permission, **When** they attempt a protected action, **Then** the action is denied and the denial is recorded.
3. **Given** an authenticated user with a role granting the required permission, **When** they attempt the same action, **Then** it is allowed.
4. **Given** two different organizations, **When** each configures a different identity provider, **Then** each organization's users authenticate against their own provider (configuration, not code).
5. **Given** a resource-scoped permission (e.g. "may approve a remediation in *this* incident"), **When** the check runs, **Then** authorization considers both the role and the specific resource/context, not roles alone.

---

### User Story 5 - An organization manages its subscription plan and billing (Priority: P2)

An organization starts, at onboarding, on a default plan (free or time-limited trial) that is immediately usable without payment details. An authorized billing administrator can view the current plan, compare tiers, upgrade or downgrade, and manage the payment method through a secure third-party payment provider. The organization's entitlements and limits reflect its active plan, and the platform responds gracefully to subscription changes and failed payments.

**Why this priority**: Landfall is a SaaS product that must monetize, and plan/entitlement wiring is cross-cutting — it gates seats and quotas across every future feature, so it is far cheaper to build into the tenant lifecycle now than to retrofit later. It depends on onboarding/tenancy (US2) and roles (US4), and it is independently testable and valuable.

**Independent Test**: Create an organization and confirm it is on a default plan and immediately usable without payment details; as a billing admin, upgrade to a paid tier via the provider's flow and confirm entitlements/limits update; attempt an action beyond the plan's limits and confirm it is blocked with an upgrade path; simulate a failed payment and confirm the defined grace behavior; confirm the platform stores no raw payment-card data.

**Acceptance Scenarios**:

1. **Given** a newly onboarded organization, **When** it is created, **Then** it is on the free starter tier with an active time-limited trial of a higher tier, and immediately usable without entering payment details.
2. **Given** a billing administrator, **When** they upgrade or downgrade the plan, **Then** the organization's seat limit and enabled feature flags update accordingly.
3. **Given** an action that would exceed the active plan's entitlements (a seat beyond the limit, or a feature not enabled for the tier), **When** it is attempted, **Then** it is blocked with a clear upgrade path.
4. **Given** an organization whose trial expires without a paid subscription, **When** the trial ends, **Then** the organization reverts to the free starter tier and its entitlements adjust accordingly without data loss.
5. **Given** a paid plan, **When** payment is processed, **Then** it is handled by a third-party payment provider and the platform stores no raw payment-card data.
6. **Given** a failed payment, **When** the subscription enters a dunning/grace state, **Then** the platform applies the defined grace behavior before restricting access, and the change is audited.
7. **Given** a user who is not a billing administrator, **When** they attempt to change the plan or payment method, **Then** the action is denied and recorded.

---

### User Story 6 - An administrator provisions and deprovisions users automatically (Priority: P2)

A tenant administrator connects their identity provider's user-lifecycle automation so that when an employee is added, changed, or removed in the company directory, their access to Landfall is created, updated, or revoked automatically — without manual account management inside Landfall.

**Why this priority**: Enterprise buyers require automated provisioning (joiners/movers/leavers) and it is a stated day-one requirement. It depends on the identity, org, and role foundations (US2, US4) but is a distinct, independently valuable capability that complements self-service invites (US3).

**Independent Test**: Using a standards-based provisioning (SCIM) client, create a user and confirm they can sign in with the expected roles/groups; update the user's group and confirm their permissions change; deprovision the user and confirm their access is revoked and active sessions can no longer act.

**Acceptance Scenarios**:

1. **Given** a connected provisioning client, **When** a user is created in the directory, **Then** a corresponding Landfall user exists in that organization's tenant with mapped roles/groups.
2. **Given** an existing user, **When** their group membership changes in the directory, **Then** their effective permissions in Landfall change accordingly.
3. **Given** an existing user, **When** they are deprovisioned in the directory, **Then** their Landfall access is revoked and they can no longer perform protected actions.
4. **Given** the provisioning capability, **When** an organization does not enable it, **Then** the platform still functions with self-service invited and manually managed users (the capability is configurable per tenant).

---

### User Story 7 - The platform records an incident as an immutable, replayable event trail (Priority: P2)

The platform can create an incident record and append an ordered, immutable stream of events to it (something happened, someone acted, a status changed). Current incident state is derived from that stream, and the full ordered history can be read back and replayed to any point in time. This is the spine that future features (agent findings, canvas changes, actions, postmortems) attach to.

**Why this priority**: `docs/strategy/PRODUCT_PLAN.md` designates the event-sourced timeline as the source of truth and the seed of the postmortem. Building this correctly at the foundation avoids a costly rewrite; every later feature emits into or projects from it. It is infrastructure, not an end-user incident feature.

**Independent Test**: Create an incident, append a sequence of typed events, read back the timeline in correct order, confirm current state matches the projection of those events, and confirm replaying to an earlier point yields the state as of that moment.

**Acceptance Scenarios**:

1. **Given** the platform, **When** an incident is created, **Then** it has a unique identity, a tenant, and an empty ordered timeline.
2. **Given** an incident, **When** events are appended, **Then** they are stored immutably, in a total order, each with a timestamp and an actor (human or system).
3. **Given** an incident with events, **When** current state is requested, **Then** it is returned as a projection of the event stream (not an independently mutated record).
4. **Given** an incident with events, **When** the state as of an earlier point is requested, **Then** the platform reconstructs that historical state from the stream.

---

### User Story 8 - State changes propagate to all connected clients in real time, across instances (Priority: P2)

When incident state changes, every connected participant sees the update in real time — regardless of which server instance their session happens to be connected to. This lets multiple people (and, later, agents) share one live view.

**Why this priority**: The product is a shared, live, collaborative room; realtime is core to the experience and must work across horizontally scaled instances from the start (retrofitting multi-node fan-out later is expensive). It depends on the event backbone (US7).

**Independent Test**: Connect two clients to two *different* running instances of the platform, cause a state change originating from one, and confirm both clients receive the update within the expected latency budget.

**Acceptance Scenarios**:

1. **Given** a client subscribed to an incident, **When** an event is appended, **Then** the client receives the corresponding update without polling.
2. **Given** two clients connected to two different server instances, **When** a state change occurs, **Then** both receive it (multi-node fan-out).
3. **Given** a client that temporarily disconnects, **When** it reconnects, **Then** it can resynchronize to the current state without loss.

---

### User Story 9 - Every significant action is audited and the platform is observable (Priority: P3)

Every security-relevant and state-changing action is recorded in an immutable audit log capturing who did what, when, in which tenant/incident, and whether it was allowed or denied. Independently, the platform exposes its own operational health, metrics, and traces so operators can run it reliably.

**Why this priority**: Audit-by-default and self-observability are stated foundations and enterprise/compliance requirements, but they build on identity (US4) and the event backbone (US7). They are essential for production but not for the first demonstrable slice.

**Independent Test**: Perform an allowed action and a denied action, then confirm both appear in the audit log with actor, tenant, target, outcome, and timestamp; scrape the platform's health and metrics endpoints and confirm liveness/readiness and basic operational metrics are reported.

**Acceptance Scenarios**:

1. **Given** any state-changing or security-relevant action, **When** it occurs, **Then** an immutable audit entry is written with actor, action, target, tenant, outcome, and timestamp.
2. **Given** the audit log, **When** an operator queries it by tenant, actor, or time range, **Then** matching entries are returned and cannot be silently altered or deleted.
3. **Given** a running instance, **When** an operator queries its health, **Then** it reports liveness and readiness distinctly.
4. **Given** a running instance, **When** operational telemetry is collected, **Then** metrics and request traces are available for the platform's own components.

---

### User Story 10 - The platform runs and scales horizontally with no single-node assumptions (Priority: P3)

The platform runs as stateless, containerized services that can be scaled to multiple replicas behind a load balancer. No durable or session-critical state lives in a single process, so instances can be added or removed and individual instances can fail without losing incident state or breaking active work.

**Why this priority**: "Built for scale from day one" is a binding decision. Proving the baseline (statelessness, horizontal scale, resilience) early prevents architectural debt, but it is validated after the core slices exist.

**Independent Test**: Run two or more replicas of a service behind a balancer, exercise the platform through it, terminate one replica mid-use, and confirm requests continue to be served and no incident state is lost.

**Acceptance Scenarios**:

1. **Given** multiple replicas of a service, **When** requests are distributed across them, **Then** any replica can serve any request (no sticky, in-process state required for correctness).
2. **Given** multiple replicas, **When** one is terminated, **Then** in-flight and subsequent work continues on the others without loss of committed incident state.
3. **Given** increased load, **When** replicas are added, **Then** throughput increases without code changes.

---

### Edge Cases

- **Magic-link security**: Magic links must be single-use, expire quickly, be bound to the requesting context, and resist replay/interception; a used or expired link cannot authenticate.
- **Duplicate organization name / workspace URL collision**: Two organizations requesting the same workspace identifier must resolve deterministically; each workspace URL must be unique and stably mapped to exactly one tenant.
- **Sign-up abuse**: Self-service onboarding must resist automated/spam organization creation (e.g. email verification and rate limiting) without blocking legitimate users.
- **Unverified identity creating an organization**: A user who has not completed magic-link verification must not be able to create a usable organization.
- **Invitation edge conditions**: An expired or revoked invitation cannot be accepted; an invitation to someone already a member of that organization must not create a duplicate membership.
- **Person in multiple organizations**: A single person (by email identity) may be a member of several organizations; each membership is isolated and a session is scoped to one organization at a time; switching organizations must not leak context.
- **Plan limit boundaries**: Actions that would exceed the active plan's entitlements (seat limit or a disabled feature) are blocked with a clear upgrade path; downgrading to a plan the org already exceeds must be handled with a defined rule rather than silent data loss.
- **Trial expiry**: When a time-limited trial ends without a paid subscription, the organization reverts to the free starter tier; entitlements (seats, feature flags) tighten to the starter tier under a defined rule, with no destruction of organization data.
- **Failed / lapsed payment**: A failed payment triggers a defined dunning/grace period before access is restricted; the organization's data is retained per the defined policy and is not destroyed on lapse.
- **Enabling enterprise SSO/SCIM after onboarding**: Turning on OIDC/SCIM for an existing organization must not lock out or orphan members already created via magic-link onboarding or invites.
- **Identity provider unavailable**: When an organization's SSO provider is unreachable, users cannot obtain new sessions; the platform must fail closed (deny access) with a clear message, not fall back to unauthenticated access.
- **Deprovisioned user with a live session**: Access must be revoked promptly; an already-issued session must not continue to authorize protected actions after deprovisioning.
- **Permission missing vs. explicitly denied**: Absence of a required permission is treated as denial (default-deny), and both are auditable.
- **Concurrent appends to the same incident**: Two actors appending events at once must both be recorded in a consistent total order without loss or corruption.
- **Cross-tenant access attempt**: A user or token scoped to one tenant must never read or write another tenant's incidents, users, billing, or audit log.
- **Client connected during an instance shutdown**: A graceful shutdown must let connected clients reconnect to another instance and resynchronize.
- **Replay request for a point before the incident existed**: The platform must return a well-defined empty/initial state rather than an error that leaks internals.

## Requirements *(mandatory)*

### Functional Requirements

#### Codebase, service skeleton & delivery
- **FR-001**: The system MUST provide a single shared codebase (monorepo) that houses all platform services, shared libraries, the frontend, and infrastructure configuration, enabling atomic cross-cutting changes.
- **FR-002**: The system MUST allow a developer to generate a new service that inherits common foundations (configuration, health checks, structured logging, error handling, authentication/authorization hooks) without re-implementing them.
- **FR-003**: The system MUST be runnable locally end-to-end via a documented command, starting a reference service that demonstrates the foundations.
- **FR-004**: Each service MUST read its configuration from the environment/config source (no hard-coded environment-specific values) and expose distinct liveness and readiness health checks.
- **FR-005**: The system MUST provide an automated continuous-integration pipeline that builds, lints, and tests changes and gates merges on their success.
- **FR-006**: The system MUST produce containerized, deployable artifacts for its services.

#### Customer onboarding & tenant lifecycle
- **FR-007**: The system MUST let a new user self-onboard out of the box — sign up and create an organization — with no manual, sales, or vendor-side setup step.
- **FR-008**: The system MUST automatically provision a dedicated, isolated tenant when an organization is created, with no shared data between organizations, and place the new organization on a default plan (see FR-015).
- **FR-009**: The system MUST make the creating user the organization's owner/first administrator, with the rights to manage members, roles, billing, and the organization's identity configuration.
- **FR-010**: The system MUST assign each organization a unique, stable workspace slug and a dedicated **path-based** workspace URL on a single shared domain (e.g. `landfall.app/o/<slug>`), and MUST route/scope requests arriving via that path to the correct tenant. Slugs MUST be unique and stably mapped to exactly one tenant.
- **FR-011**: The system MUST provide a passwordless **magic-link** email verification/sign-in as the native onboarding authentication path, working before any enterprise identity provider is configured. Magic links MUST be single-use, time-limited, and resistant to replay.
- **FR-012**: The system MUST allow authorized organization roles to invite teammates by email with a chosen role; an invitee who accepts (verifying via magic link if they have no account) becomes an active member of that organization's tenant, and invitations MUST be revocable and expire.
- **FR-013**: The system MUST place invited/accepted users only in the inviting organization's tenant, and MUST support a single person holding isolated memberships in multiple organizations with each session scoped to one organization at a time.
- **FR-014**: The system MUST allow an organization to later enable enterprise SSO (OIDC) and/or automated provisioning (SCIM) for its tenant as configuration, without disrupting existing members' access and without a code deployment.

#### Billing & subscription plans
- **FR-015**: The system MUST associate every organization with a subscription plan and MUST place a newly onboarded organization on a **free-forever starter tier plus a time-limited trial of a higher tier**, without requiring payment details up front. When the trial expires without a paid subscription, the organization MUST revert to the free starter tier (see FR-019).
- **FR-016**: The system MUST support multiple plan tiers whose entitlements are expressed as a **seat limit plus a set of per-plan feature flags**, and MUST let an authorized billing administrator view the current plan and upgrade or downgrade it. The entitlement mechanism MUST be generic enough to add further quota dimensions later without rework.
- **FR-017**: The system MUST enforce each plan's entitlements — the **seat/member limit** and **per-plan feature gating** — blocking actions that exceed the active plan (e.g. adding a seat beyond the limit, or using a feature not enabled for the tier) and presenting a clear upgrade path.
- **FR-018**: The system MUST collect and process payment for paid plans through a proven third-party payment/billing provider and MUST NOT store raw payment-card data itself (minimizing PCI scope).
- **FR-019**: The system MUST keep an organization's entitlements synchronized with its subscription lifecycle (created, **trialing, trial-expired**, upgraded, downgraded, renewed, payment failed, canceled), reverting to the free starter tier when a trial expires without a paid subscription, applying a defined dunning/grace behavior on failed payment before access is restricted, and retaining organization data per a defined policy rather than destroying it on lapse.
- **FR-020**: The system MUST expose a billing-administrator role/permission distinct from general organization administration, and MUST record all billing-relevant events (plan change, payment-method change, subscription state change) in the audit log.

#### Identity, access & tenancy
- **FR-021**: The system MUST authenticate users via standards-based single sign-on (OIDC), with the identity provider configurable per organization/tenant without code changes, in addition to the magic-link onboarding authentication (FR-011).
- **FR-022**: The system MUST enforce role-based access control plus fine-grained, resource-scoped permissions, checked on every protected action before it is performed.
- **FR-023**: The system MUST default to deny: any action for which the acting identity lacks a required permission is rejected.
- **FR-024**: The system MUST support automated user lifecycle provisioning and deprovisioning via a standards-based mechanism (SCIM), configurable/enableable per organization/tenant, mapping directory groups to roles.
- **FR-025**: The system MUST revoke access promptly upon deprovisioning such that a previously issued session can no longer perform protected actions.
- **FR-026**: The system MUST isolate tenants so that no identity, token, or request scoped to one tenant can read or modify another tenant's data.
- **FR-027**: The system MUST thread a tenant identity through all data, authentication, and authorization, so that multi-tenant operation is inherent rather than retrofitted.

#### Incident & state backbone
- **FR-028**: The system MUST represent an incident as a uniquely identified, tenant-scoped record with an ordered timeline of events.
- **FR-029**: The system MUST append events immutably in a total order, each carrying a timestamp, an actor (human or system), and a typed payload.
- **FR-030**: The system MUST derive current incident state as a projection of the event stream rather than as an independently mutable record.
- **FR-031**: The system MUST support reconstructing (replaying) incident state as of any past point in the timeline.
- **FR-032**: The system MUST preserve consistency and total ordering when multiple actors append to the same incident concurrently.

#### Realtime
- **FR-033**: The system MUST push state changes to subscribed clients in real time without client polling.
- **FR-034**: The system MUST fan out realtime updates across multiple server instances so clients on different instances receive the same updates.
- **FR-035**: The system MUST allow a reconnecting client to resynchronize to current state without loss.

#### Audit & observability
- **FR-036**: The system MUST record every security-relevant and state-changing action (including onboarding, organization creation, invitations, billing/subscription changes, role changes, and identity-configuration changes) in an immutable audit log capturing actor, action, target, tenant, outcome (allowed/denied), and timestamp.
- **FR-037**: The system MUST allow authorized operators to query the audit log by tenant, actor, and time range, and MUST prevent silent alteration or deletion of audit entries.
- **FR-038**: The system MUST expose its own operational metrics and distributed traces for the platform's components (distinct from any customer telemetry ingested by future features).

#### Scale, resilience & security posture
- **FR-039**: The system's services MUST be stateless with respect to correctness, holding durable and shared state in external stores so any instance can serve any request.
- **FR-040**: The system MUST support running multiple replicas of each service behind a load balancer and MUST continue serving requests and preserve committed incident state when an individual instance fails.
- **FR-041**: The system MUST manage secrets and integration credentials via a dedicated secret store, never in source or plaintext configuration, applying least privilege.
- **FR-042**: The system MUST communicate between services asynchronously via a message bus for work that should buffer under load (e.g. bursts of events), rather than relying solely on synchronous fan-out.

#### Engineering-approach constraints (from PRODUCT_PLAN §14)
- **FR-043**: For any capability that is not part of Landfall's differentiated core (onboarding/identity, provisioning, billing/payments, messaging, workflow orchestration, secret storage, self-observability, container orchestration), the delivered design MUST adopt a proven open-source or third-party component (CNCF-preferred where infra-shaped; a proven payment provider for billing) rather than a bespoke build, and MUST record which options were evaluated and why the chosen one was selected.

### Key Entities *(include if feature involves data)*

- **Organization**: The customer-facing account a user creates during onboarding. Represented one-to-one by a **Tenant** (the isolation boundary). Has a unique workspace identifier/URL, an owner, members, roles, a subscription, incidents, audit entries, and optional enterprise identity/provisioning configuration.
- **Tenant**: The technical isolation boundary owning all tenant-scoped data. Every other entity is scoped to a tenant; nothing crosses the boundary.
- **User / Identity**: An authenticated principal. Originates from magic-link onboarding auth and/or an organization's enterprise identity provider. A single person may be a member of multiple organizations.
- **Membership**: The association of a user with an organization, carrying that user's role(s) within it. Isolated per organization.
- **Invitation**: A pending, expiring, revocable offer for an email address to join a specific organization with a specified role.
- **Session**: A time-bounded authenticated context for a user, scoped to one organization at a time, revocable, used to authorize actions.
- **Role**: A named bundle of permissions assignable to memberships; mappable from directory groups (via SCIM) where enabled. Includes distinct organization-admin and billing-admin roles.
- **Permission**: A fine-grained, possibly resource-scoped, right to perform a specific action (e.g. approve a remediation in a specific incident).
- **Plan**: A subscription tier whose entitlements are a seat/member limit plus a set of feature flags. Multiple tiers exist, including a free-forever **starter** tier and paid higher tiers; the entitlement model is extensible to further quota dimensions.
- **Subscription**: An organization's association to a plan, with lifecycle state (trialing, trial-expired → reverted to starter, active, past-due/dunning, canceled) and a link to the external payment provider; drives the organization's enforced entitlements (seat limit + feature flags).
- **Incident**: A tenant-scoped record with a unique identity and an ordered, immutable event timeline; current state is a projection of that timeline.
- **TimelineEvent**: An immutable, ordered entry on an incident, with type, timestamp, actor (human or system), and payload; the source of truth for incident state.
- **AuditLogEntry**: An immutable record of a security-relevant or state-changing action: actor, action, target, tenant, outcome, timestamp.
- **Service (deployment unit)**: A generated, independently deployable component that inherits the platform's common foundations and is horizontally scalable.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A developer can go from a clean checkout to the platform and a reference service running locally, health-check green, using the documented command in under 15 minutes.
- **SC-002**: A developer can generate and run a new service that inherits all common foundations (config, health, logging, error handling, auth hooks) in under 30 minutes and without copying boilerplate between services.
- **SC-003**: Every code change is automatically built, linted, and tested before it can merge, with 100% of merges to the main line having passed these checks.
- **SC-004**: A brand-new user can self-onboard — request a magic link, verify, create an organization, and reach their usable workspace as owner on the free starter tier (with a trial of a higher tier active) — in under 5 minutes with no manual or vendor-side intervention and no payment details.
- **SC-005**: Every organization is reachable only via its own unique workspace URL, and 100% of cross-organization access attempts are blocked (zero data leakage across tenants, verified by isolation tests).
- **SC-006**: An invited teammate can accept and become active in the correct organization in under 5 minutes, and invited/manually managed users work without any enterprise SSO or SCIM configured.
- **SC-007**: A billing administrator can upgrade, downgrade, or change the payment method and see the organization's seat limit and feature flags reflect the new plan within 1 minute; actions exceeding plan entitlements (seat limit or a disabled feature) are blocked with a clear upgrade path; the platform stores no raw payment-card data (verified by tests).
- **SC-008**: A user can complete enterprise SSO login and reach an authorized state in under 10 seconds under normal conditions.
- **SC-009**: 100% of protected actions are authorization-checked, and 100% of security-relevant and state-changing actions (including onboarding, org creation, invitations, billing/subscription changes, and role/identity-config changes) produce an audit entry (verified by test coverage over the action surface).
- **SC-010**: A user created, modified, or removed via automated provisioning is reflected in Landfall access within 1 minute of the directory change.
- **SC-011**: For any incident, current state and the state as of any past point are both reconstructable from the event stream, with 100% agreement between projected state and the event history in tests.
- **SC-012**: A state change is visible to a subscribed client — including one connected to a different server instance — within 2 seconds under normal conditions.
- **SC-013**: The platform serves requests continuously while running at least 2 replicas per service and while any single replica is terminated, with zero loss of committed incident state (demonstrated by a resilience test).
- **SC-014**: The platform scales to at least a target baseline of concurrent connected participants across incidents (target set during planning) without degradation of the realtime latency budget in SC-012.
- **SC-015**: Audit entries cannot be silently modified or deleted; tamper-evidence is demonstrable.

## Assumptions

- **Multi-tenant from day one, self-service**: The platform is multi-tenant out of the box. Each **Organization** created during onboarding maps one-to-one to an isolated **Tenant**. (This supersedes any earlier "single-tenant now" stance.)
- **Onboarding authentication**: Native onboarding uses **passwordless magic-link** email verification/sign-in (optionally augmented by social sign-in later), so a new organization works before enterprise SSO is configured. Enterprise OIDC and SCIM are opt-in per organization, configured after onboarding.
- **Billing is in scope**: Subscription plans are part of this foundation. A new organization starts on a **free-forever starter tier plus a time-limited trial of a higher tier**, usable without payment details; on trial expiry it reverts to the starter tier. Plan entitlements are a **seat limit plus per-plan feature flags** (a generic mechanism extensible to further quotas). Paid tiers and payment are handled via a proven third-party payment/billing provider (buy-over-build per FR-043). The concrete tier names, prices, seat counts, trial length, and which features each tier unlocks are defined at planning/product time; this feature builds the plan/entitlement/enforcement and payment-provider integration mechanism.
- **Scope boundary**: "Base infrastructure" means the cross-cutting platform foundation, the customer-onboarding/tenant lifecycle, subscription billing, and the event-sourced incident/state backbone (the spine `docs/strategy/PRODUCT_PLAN.md` designates as the source of truth). It explicitly **excludes** incident-response *features* — the agent crew (Diagnosis/Remediation/Comms/Scribe), the generative canvas/widget renderer, observability/infra adapters (Datadog, CloudWatch, etc.), the `warroom` CLI/MCP surfaces, comms integrations, and the simulation/eval harness scenarios. Those are built as later features on top of this foundation.
- **Workspace URL form**: Each organization is addressed by a unique, stable slug on a **path-based** URL on a single shared domain (e.g. `landfall.app/o/<slug>`); uniqueness and stable tenant mapping are required. (Subdomain-per-org is explicitly not used for this foundation.)
- **Multi-organization membership**: A single person may belong to multiple organizations; each membership is isolated and sessions are scoped to one organization at a time. Cross-organization identity linking beyond shared email is out of scope for this feature.
- **Binding engineering decisions apply**: The platform is a monorepo of NestJS (TypeScript) services, built for scale from day one, security-first, and CNCF-first per `docs/strategy/PRODUCT_PLAN.md` §14. Concrete technology selections (message bus, secret store, identity/onboarding component, payment provider, orchestration) are made in the plan, honoring the "adopt proven OSS/third-party over build" constraint (FR-043).
- **Deployment target**: Containerized services orchestrated on Kubernetes are the intended production runtime; local development runs the same services via a documented, container-based workflow.
- **Approval-gated actions**: The always-on human approval gate for state-changing remediation (a product decision) is enforced at the feature layer; this foundation provides the permission, audit, and event mechanisms those gates rely on.
- **Data stores**: Off-the-shelf datastores (a relational event/record store, an in-memory store for realtime/ephemeral state, and a vector store for future similarity search) are assumed available; their selection and provisioning are planning concerns.
