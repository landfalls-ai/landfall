# Feature Specification: Webhook URL + Ingest-Token Surface for Alert Sources

**Feature Branch**: `098-webhook-url-token-surface`
**Created**: 2026-08-11
**Status**: Draft
**Input**: GitHub Story landfalls-ai/landfall#323, "Show the administrator the webhook URL and token for each connected alert source" (Epic #319, story 4 of 4 — "The alert ingest front door accepts two payload shapes").

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See which connected providers can open an incident (Priority: P1)

**As an** administrator, **I want** the integrations surface to tell me, per connected provider,
whether it can send alerts into Landfall, **so that** I know which of my connected tools can
actually open a war room versus which ones are read-only or paging-out only.

**Why this priority**: Without this, an administrator has no way to discover that, say,
PagerDuty pages out through Landfall but a PagerDuty incident cannot open one — this is the exact
confusion the source story documents (`PagerDuty` declares `paging`/`oncall-read`, not inbound
alerting, while Coralogix declares only `telemetry` despite having a normalizer sitting unused).

**Independent Test**: View the integrations page for an organization with several connected
providers and verify the alert-source indicator matches exactly the set of providers with a
registered ingest normalizer — checked against the real registry, not a hand-maintained list.

**Acceptance Scenarios**:

1. **Given** a provider with a registered ingest normalizer (e.g., Datadog, CloudWatch, PagerDuty,
   Opsgenie, and — once story #321 lands — Coralogix/Grafana), **When** an administrator views the
   integrations page, **Then** that provider is shown as able to open an incident.
2. **Given** a provider with no registered ingest normalizer (e.g., a purely read-only telemetry
   source), **When** an administrator views the integrations page, **Then** that provider is shown
   as unable to open an incident, with no manual override anywhere in the codebase.

---

### User Story 2 - Mint and see the ingest token exactly once (Priority: P1)

**As an** administrator connecting an alert source, **I want** to generate the webhook URL and
credential from the integrations page and see the raw credential exactly once, **so that**
connecting a provider is a copy-paste action instead of an undocumented API call.

**Why this priority**: This is the story's core deliverable — the credential already exists
server-side (`POST /o/:slug/triggers/ingest-token`) but has no UI anywhere; this closes that gap
using the endpoint as-is.

**Independent Test**: As an admin, mint a token from the UI, verify it is shown once with explicit
"cannot be retrieved again" copy, then verify the displayed webhook URL — pasted into a real HTTP
client — is accepted by the tenant's actual ingest endpoint.

**Acceptance Scenarios**:

1. **Given** an admin on the integrations page, **When** they choose to connect an alert source,
   **Then** they see the destination webhook URL and can mint a token, which is displayed exactly
   once with copy stating it cannot be shown again.
2. **Given** the token has just been minted and dismissed, **When** the admin looks for it again
   anywhere in the UI, **Then** it is nowhere retrievable — only re-issuance is offered.
3. **Given** the displayed webhook URL, **When** it is posted to exactly as shown (with a valid
   provider payload and the minted token), **Then** the request is accepted by
   `POST /triggers` — the same endpoint the surface's own copy names, not a different one.

---

### User Story 3 - Rotation is gated and its consequence is stated up front (Priority: P2)

**As an** administrator, **I want** re-issuing the ingest token to warn me that every already-
configured provider stops working until updated, **so that** I don't silently break live alert
ingestion.

**Why this priority**: Lower than US1/US2 because minting for the first time is the common path;
rotation is a real but less frequent action whose main risk is a self-inflicted outage of alert
ingestion if done carelessly.

**Independent Test**: As an admin with an already-issued token, trigger rotation and verify the
consequence is stated before the action is confirmed, not only after.

**Acceptance Scenarios**:

1. **Given** a token has already been issued, **When** an admin starts the re-issue flow, **Then**
   they see explicit warning copy that the previous token stops working immediately and every
   already-configured provider must be updated, before they can confirm.
2. **Given** a non-admin member, **When** they view the same integrations page, **Then** they see
   the connection instructions and the "can open an incident" indicator but have no mint/rotate
   control, and an attempt to call the mint/rotate endpoint directly is refused and audited.

---

### Edge Cases

- No raw tenant id, organization id, or incident UUID appears anywhere in the displayed URL or
  surrounding copy (Principle II / feature 024 / feature 031's identity guardrail) — the webhook
  URL is tenant-resolved from the token at request time, not from a path segment, so this holds
  structurally rather than needing UI-layer scrubbing.
- An organization that has never minted a token sees the connection instructions and a clear
  call-to-action to mint one, not an error state.
- A provider capability list served with zero configured providers still renders correctly (no
  empty-state crash).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST derive, for every registered provider, whether it can send alerts
  inbound, from the existence of a registered ingest normalizer for that provider's source — never
  from a hand-maintained per-provider flag.
- **FR-002**: The integrations listing MUST expose this derived value per provider alongside the
  existing capability/configuration fields, with zero new database column and zero new store.
- **FR-003**: An owner or admin MUST be able to mint the per-tenant ingest token from the
  integrations UI, reusing the existing `POST /o/:slug/triggers/ingest-token` endpoint verbatim —
  no new endpoint, no new credential-issuance code path.
- **FR-004**: The raw token value MUST be displayed exactly once, immediately after minting, with
  explicit copy stating it cannot be retrieved again; the UI MUST NOT cache or persist it anywhere
  client-side beyond that single display.
- **FR-005**: The displayed webhook URL MUST be the literal, real ingest endpoint URL — computed
  once from the app's own base URL configuration, never hand-typed or duplicated as a second
  literal that could drift from the real route.
- **FR-006**: A non-admin member MUST be able to see the connection instructions and the
  per-provider alert-source indicator, but MUST NOT be able to mint or rotate a token; an attempt
  MUST be refused with the existing permission-guard behavior and audited.
- **FR-007**: Re-issuing an existing token MUST present the consequence (every already-configured
  provider stops working until updated) before the action is confirmed, not only in a post-action
  toast.
- **FR-008**: No raw tenant id, organization id, or any UUID MUST appear in the displayed webhook
  URL or its surrounding copy.
- **FR-009**: The webhook URL shown by the surface MUST be provably the same URL an external
  posting client would use to reach `POST /triggers` — verified end-to-end, not asserted by
  inspection alone.

### Key Entities

- **Provider Alert-Source Capability** *(derived, not persisted)*: A boolean per registered
  provider, computed at read time from whether an ingest normalizer is registered for that
  provider's trigger source. Not a new database field.
- **Ingest Token** *(existing)*: Unchanged — the per-tenant credential already minted by
  `POST /o/:slug/triggers/ingest-token`, stored only as a SHA-256 hash. This feature adds no new
  storage for it, only a UI to reach the existing endpoint.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: The alert-source indicator shown for every provider matches the real registered
  normalizer set with zero discrepancies, verified against the actual registry rather than a
  maintained list.
- **SC-002**: An administrator can go from "provider not yet connected for alerts" to "webhook URL
  and token both visible" in the UI without leaving the integrations page or making an
  out-of-band API call.
- **SC-003**: A payload posted to exactly the URL the surface displays, with the token the surface
  just minted, is accepted by the real ingest endpoint.
- **SC-004**: A non-admin member's attempt to mint or rotate a token is refused 100% of the time
  and produces an audit entry every time.
- **SC-005**: Zero raw tenant ids, organization ids, or UUIDs appear anywhere in the rendered
  webhook-URL surface, verified by a structural check across every rendered string.

## Assumptions

- This story depends on story #321 (`specs/096-route-ingest-door/`, itself dependent on #320) only
  for the alert-source indicator to be non-empty for Coralogix/Grafana; the mint/display/rotate
  flow for the existing sources (Datadog, CloudWatch, PagerDuty, Opsgenie) has zero dependency on
  either and is fully buildable and testable today.
- The provider-capability derivation in this story extends `libs/integrations`'s existing
  `Capability` vocabulary with one new derived value (its exact name — e.g. `alerting` — is an
  implementation detail for `/speckit.plan`) computed from `libs/triggers`'s registered normalizer
  set, distinct from and not a replacement for the separate `TriggerSource` persistence vocabulary
  stories #320/#321 reconcile — this story reads that set, it does not change it.
- "Reuse the existing GET integrations listing and the existing token route" (the source story's
  own design constraint) means no new Prisma model, no new migration, and no new secret-storage
  path; this is treated as a hard constraint, not a suggestion.
- Rotation UX (a confirming step with consequence copy) follows this codebase's existing
  destructive-action confirmation pattern rather than inventing a new one.
