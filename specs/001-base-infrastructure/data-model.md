# Data Model — Base Platform Infrastructure

**Feature**: `001-base-infrastructure` · **Date**: 2026-07-21

Derived from the spec's Key Entities and functional requirements. Storage is **PostgreSQL 16**, shared-DB/shared-schema, **tenant-isolated by Row-Level Security (RLS)** on a `tenant_id` column. Identity/credentials live in **Keycloak**; authorization relationships live in **OpenFGA**; payment records live in **Stripe** — Landfall stores only references/projections of those. All timestamps are UTC.

## Conventions

- Every tenant-scoped table has `tenant_id UUID NOT NULL` and an RLS policy `USING (tenant_id = current_setting('app.tenant_id')::uuid)`. The `persistence` lib sets `SET LOCAL app.tenant_id` per request transaction from `TenantContext`.
- Primary keys are UUID v7 (time-ordered) unless noted.
- "Ref" fields (e.g. `keycloak_sub`, `stripe_*`) are external identifiers, not FKs.
- Soft-delete via `archived_at` where lifecycle requires retention (e.g. on plan lapse, FR-019).

---

## Core tenancy & identity

### Organization  (1:1 Tenant)
The customer account created at onboarding. `Tenant` is the isolation boundary; `Organization` is its customer-facing record — modeled as one table.

| Field | Type | Notes |
|---|---|---|
| `id` (tenant_id) | UUID | PK; also the RLS tenant id |
| `slug` | citext | **UNIQUE**, stable; path-based workspace URL `…/o/{slug}` (FR-010) |
| `name` | text | display name |
| `owner_user_id` | UUID | FK → User (the creator/first admin, FR-009) |
| `keycloak_org_id` | text | ref to Keycloak Organization |
| `sso_enabled` | bool | enterprise OIDC brokering configured (FR-014) |
| `scim_enabled` | bool | inbound provisioning enabled (FR-014) |
| `created_at` / `archived_at` | timestamptz | |

- **Rules**: `slug` unique across the system, immutable after creation (or redirect-on-change, out of scope); creating an Organization provisions the tenant + default subscription (FR-008) and makes creator `owner` (FR-009).

### User / Identity
A person (authoritative credentials in Keycloak). A single person may belong to multiple organizations (Q2 clarification), so a User is **not** tenant-scoped; membership is.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `keycloak_sub` | text | UNIQUE; subject from Keycloak token |
| `email` | citext | UNIQUE; verified via magic link (FR-011) |
| `email_verified` | bool | must be true to create/use an org (edge case) |
| `created_at` | timestamptz | |

### Membership
Association of a User to an Organization with role(s). Tenant-scoped, isolated per org (FR-013).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `tenant_id` | UUID | FK → Organization; RLS |
| `user_id` | UUID | FK → User |
| `status` | enum | `active`, `invited`, `suspended`, `deprovisioned` |
| `source` | enum | `owner`, `invite`, `scim` |
| `created_at` / `updated_at` | timestamptz | |

- **Unique**: (`tenant_id`, `user_id`) — no duplicate membership (invitation edge case).
- **State transitions**: `invited → active` (accept), `active → suspended` (admin), `active/suspended → deprovisioned` (SCIM/admin; revokes access promptly, FR-025). A person's sessions are scoped to one membership/org at a time.

### Invitation
Pending offer to join an organization (FR-012). Tenant-scoped.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `tenant_id` | UUID | RLS |
| `email` | citext | invitee |
| `role_id` | UUID | role to grant on accept |
| `token_hash` | text | single-use, hashed |
| `status` | enum | `pending`, `accepted`, `revoked`, `expired` |
| `expires_at` | timestamptz | invitations expire (FR-012) |
| `invited_by` | UUID | FK → User (must be authorized inviter) |
| `created_at` | timestamptz | |

- **Rules**: accept requires magic-link verification if invitee has no account; blocked if it would exceed the plan seat limit (US3 scenario 6, FR-017); expired/revoked cannot be accepted.

### Session
Time-bounded authenticated context (token-backed). Primarily represented by the Keycloak-issued token + a server-side revocation/scoping record.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `user_id` | UUID | FK → User |
| `tenant_id` | UUID | the org this session is scoped to (one at a time) |
| `expires_at` | timestamptz | |
| `revoked_at` | timestamptz | set on deprovision/logout; blocks further protected actions (FR-025) |

### Role
Named permission bundle assignable to memberships; mappable from directory groups via SCIM.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `tenant_id` | UUID | RLS (roles may be system-default or per-org) |
| `key` | text | e.g. `owner`, `admin`, `billing_admin`, `responder`, `viewer` |
| `is_system` | bool | seeded defaults incl. distinct **billing-admin** (FR-020) |

- **Permission** is **not** a table: coarse permissions derive from Role; **fine-grained, resource-scoped permissions live in OpenFGA** as relationship tuples (e.g. `incident:Y#approver@user:X`). This satisfies FR-022 (role + resource context).

---

## Billing & entitlements

### Plan
A subscription tier definition (config-seeded, few rows). Entitlements = seat limit + feature flags (Q4).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `key` | text | `starter` (free), `team`, `business`, … |
| `is_default_starter` | bool | the free-forever tier orgs revert to (FR-015/019) |
| `seat_limit` | int | null = unlimited |
| `feature_flags` | jsonb | set of enabled feature keys for the tier |
| `stripe_price_id` | text | ref (null for $0 starter or managed in Stripe) |

### Subscription
An organization's association to a plan + Stripe state (FR-015–FR-019). Tenant-scoped (1 per org).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `tenant_id` | UUID | RLS; UNIQUE (one active subscription per org) |
| `plan_id` | UUID | FK → Plan (current effective plan) |
| `state` | enum | `trialing`, `trial_expired`, `active`, `past_due`, `canceled` |
| `stripe_customer_id` | text | ref |
| `stripe_subscription_id` | text | ref |
| `trial_ends_at` | timestamptz | drives trial→starter revert (FR-019) |
| `current_period_end` | timestamptz | |

- **State transitions** (driven by Stripe webhooks): `trialing → active` (paid) / `trialing → trial_expired → (effective plan = starter)`; `active → past_due` (failed payment; grace/dunning) → `active` (recovered) or `canceled`. No raw card data stored (SC-007). Data retained on lapse (FR-019).
- **Entitlement resolution**: effective entitlements = `Plan(seat_limit, feature_flags)` of the current effective plan; enforced by the `entitlements` lib on seat-adding and feature-gated actions (FR-017).

---

## Incident event backbone

### Incident
Tenant-scoped record; current state is a **projection** of its events (FR-016).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `tenant_id` | UUID | RLS |
| `created_at` | timestamptz | |
| *(read-model columns)* | | projected fields (status, severity, title…) — rebuilt from events, not authoritative |

### TimelineEvent  (append-only event store)
The source of truth (FR-014–FR-018). Immutable, totally ordered per incident.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `tenant_id` | UUID | RLS |
| `incident_id` | UUID | FK → Incident (the stream) |
| `seq` | bigint | per-incident monotonic sequence |
| `type` | text | typed event name |
| `actor_type` | enum | `human`, `system`, `agent` |
| `actor_id` | text | user id or system/agent id |
| `payload` | jsonb | typed event payload |
| `occurred_at` | timestamptz | |

- **Constraints**: `UNIQUE (incident_id, seq)` enforces total order + **optimistic concurrency** (append at expected next `seq`, else retry) → consistent under concurrent appends (FR-018). Table is **append-only** (no UPDATE/DELETE; enforced by grants/trigger).
- **Projections**: `@nestjs/cqrs` handlers subscribe (via outbox → NATS) and update Incident read-model rows. **Replay** (FR-017/031) = fold events `WHERE incident_id=? AND seq<=?` in order.

---

## Audit & platform

### AuditLogEntry
Immutable record of every security-relevant/state-changing action (FR-030), incl. onboarding, org creation, invitations, billing/subscription changes, role/identity-config changes.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `tenant_id` | UUID | RLS (nullable for platform-level actions) |
| `actor_type` / `actor_id` | enum/text | who acted |
| `action` | text | e.g. `org.created`, `invitation.sent`, `subscription.changed`, `permission.denied` |
| `target_type` / `target_id` | text | what was acted on |
| `outcome` | enum | `allowed`, `denied` |
| `metadata` | jsonb | contextual detail |
| `occurred_at` | timestamptz | |

- **Tamper-evidence** (FR-031, SC-015): append-only (no UPDATE/DELETE grants) plus a **hash chain** (`prev_hash`, `entry_hash`) so silent alteration/deletion is detectable. Queryable by tenant/actor/time range.

### Service (deployment unit)
Not persisted data — a **build/deploy artifact** produced by the Nx generator (FR-002). Recorded here for completeness: each generated NestJS service inherits config/health/logging/auth/tenant-context/observability from `libs/`.

---

## Entity relationship overview

```text
User ──< Membership >── Organization(=Tenant) ──1:1── Subscription ──> Plan
  │                          │  │
  │                          │  └──< Invitation
  └──< Session (scoped to one Organization)
Organization ──< Incident ──< TimelineEvent (append-only, ordered)
Organization ──< AuditLogEntry (append-only, hash-chained)
Role: seeded per system/org; fine-grained perms → OpenFGA tuples (incident:*#relation@user:*)
Credentials/SSO → Keycloak;  Payments → Stripe   (Landfall stores refs/projections only)
```

## Mapping to requirements (traceability)

- FR-007–FR-014 → Organization, User, Membership, Invitation, Session, (Subscription default).
- FR-015–FR-020 → Plan, Subscription, entitlements lib; audit of billing events.
- FR-021–FR-027 → Keycloak (auth/SSO/SCIM users), Role + OpenFGA (authz), RLS + `tenant_id` (isolation).
- FR-028–FR-032 → Incident, TimelineEvent (append-only, seq, projections, replay).
- FR-030–FR-031 → AuditLogEntry (append-only + hash chain).
- SC-005 → RLS + tenant GUC + gateway tenant resolution; SC-007 → Stripe refs only; SC-015 → hash-chained audit.
