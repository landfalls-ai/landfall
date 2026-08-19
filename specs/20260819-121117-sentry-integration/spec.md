# Feature Specification: Sentry Integration

**Feature Branch**: `20260819-121117-sentry-integration`
**Created**: 2026-08-19
**Status**: Draft
**Input**: User description: "Sentry integration — connection adapter, inbound trigger source, error-telemetry read plugin. Mirrors the shape this codebase already uses for Datadog/CloudWatch/Coralogix (adapter -> inbound trigger -> read plugin), structurally the same, not a novel design. Three stories: (1) Sentry connection adapter with a real verify call; (2) Sentry as an inbound trigger source on the real POST /triggers ingest path; (3) Sentry error-telemetry read plugin (issues/events), raw passthrough, reaching the investigator agent through the existing dynamic discovery mechanism. Out of scope: performance/tracing data. This is a NEW integration under constitution v1.2.0's binding Integration requirements gate: docs guide, dynamic agent discovery, incident-triggering, and an Integrations Architecture page update are all required."

## Clarifications

### Session 2026-08-19

- Q: When a Sentry issue-alert webhook opens an incident, how should the affected service be identified for entity resolution? → A: Use the Sentry project slug directly as the `service:` entity hint (no admin-configured project→service mapping table). **Recommended and adopted** — matches the existing Coralogix/PagerDuty precedent (`application/subsystem name → service:` hint used as-is) rather than GitHub's `repoMappings` precedent, because Sentry projects are conventionally already named after the service they instrument (unlike GitHub repo names, which commonly diverge from service names — the reason `repoMappings` existed there). This keeps the MVP mapping-free while still resolving correctly in the common case; a project-to-service mapping table remains a clean future addition if real usage shows Sentry project slugs diverging from service names, but nothing in this feature blocks adding one later. **Amended during planning research** (`research.md` Decision 4/12.4, independently re-verified in the senior design review): Sentry's current, documented issue-alert webhook payload carries the project as a bare **numeric id**, not a slug — a slug is available only via Sentry's older, legacy webhook shape. This clarification's *intent* (no mapping table; use whatever the payload gives you) still stands, but "the Sentry project slug directly" is not literally achievable from the primary payload shape alone — see the amended FR-007 below for the actual, two-branch behavior this now resolves to.
- Q: Does opening a Sentry-sourced incident require an org to have an existing *connected* Sentry adapter, or is the webhook accepted purely on the shared trigger-ingest endpoint's existing org-scoped ingest-token authentication (independent of adapter/connection state)? → A: Independent of connection state, authenticated only by the existing per-org ingest token — identical to how Datadog/CloudWatch/Coralogix triggers already work today (their `normalizeAutomated` recognizers never consult a stored adapter's health). **Recommended and adopted** — this is the established, tested pattern (`ingest-token.guard.ts` gates the shared multi-source endpoint), and introducing a connection-state check for Sentry alone would be new, untested behavior no sibling source has, not a genuine requirement of the epic.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Connect Sentry with a verified credential (Priority: P1)

An org admin, on the Integrations settings page, adds a Sentry connection by supplying a Sentry auth token, the Sentry organization slug, and (optionally) a default project slug. The system immediately calls Sentry's own API with that token to confirm it actually authenticates before the connection is saved as "connected" — a token that cannot authenticate is refused outright, not stored in a "configured but unverified" state.

**Why this priority**: Every downstream story (trigger ingest, the read plugin) depends on a connection existing and being real. Without a verified adapter there is nothing for a webhook or the agent to use, and per this codebase's binding rule an unverifiable credential must never be silently accepted.

**Independent Test**: Can be fully tested by adding a Sentry connection with a valid token (verify call returns 200 with matching org) and with an invalid one (verify call returns 401/404), and confirming the connection is stored as `connected` only in the first case, `failed` in the second, and never partially saved in between.

**Acceptance Scenarios**:

1. **Given** an org admin on the Integrations page, **When** they submit a Sentry auth token, org slug, and (optionally) a project slug, **Then** the system calls Sentry's organization API with that token and, on a successful authenticated response, stores the connection as `connected`.
2. **Given** an org admin submits a Sentry auth token that Sentry rejects (401) or an org slug Sentry does not recognize (404), **When** the verify call returns that failure, **Then** the connection is stored as `failed` with a human-readable detail message, and no working credential is implied anywhere in the UI.
3. **Given** an org admin wants to test a self-hosted Sentry instance, **When** they supply an optional API base URL override, **Then** the verify call and all later reads target that base URL instead of `sentry.io`.

---

### User Story 2 - Open an incident from a Sentry alert (Priority: P1)

Sentry is configured (via a Sentry "Internal Integration" or an issue-alert rule's webhook action) to POST to Landfall's public trigger-ingest endpoint whenever a new or regressed error issue crosses an alert threshold. Landfall recognizes this payload shape, extracts a title, severity signal, and affected service/project, and opens a real incident through the same pipeline every other automated trigger source (Datadog, CloudWatch, Coralogix) already uses.

**Why this priority**: This is the actual incident-response value of the integration — most real incidents start as an application exception, and Sentry is the system best positioned to say so first. Equal priority to Story 1 because a connection with no way to trigger an incident is only half the epic's stated goal, but this specifically needs a *verified* connection's org/project scoping to resolve the source correctly, so it is sequenced after Story 1 in delivery even though it is equally critical in value.

**Independent Test**: Can be fully tested by POSTing a fixture Sentry issue-alert webhook body to the trigger-ingest endpoint and asserting a new incident is created with a title derived from the issue, a source of `sentry`, and the raw payload preserved — independent of whether a live Sentry connection exists (ingest authenticates the delivery, not the org's stored adapter state).

**Acceptance Scenarios**:

1. **Given** the public trigger-ingest endpoint, **When** it receives a body matching Sentry's issue-alert webhook shape (a `data.event` or `data.issue` object with Sentry's characteristic fields), **Then** it is recognized as a Sentry trigger and a new incident is opened with a title derived from the issue's title/culprit, `source: sentry`, and the full raw payload retained on the incident timeline for provenance.
2. **Given** the same endpoint, **When** it receives a Datadog, CloudWatch, or Coralogix payload, **Then** behavior is completely unchanged — the new Sentry recognition is checked only after those three, and cannot swallow a payload that already matches one of them.
3. **Given** a Sentry webhook payload that matches none of the four known automated shapes, **When** it is posted, **Then** the endpoint rejects it (422) exactly as it does today for any other unrecognized body — no incident is partially created.
4. **Given** a Sentry issue references a project, **When** the incident is opened, **Then** the project is carried as an entity hint the same way Datadog tags and CloudWatch dimensions already are: a `service:<slug>` hint when the delivered payload carries a project slug, or a non-resolving, provenance-only project hint when it carries only a numeric Sentry project id (never a fabricated or guessed slug — no org-configured project→service mapping table is consulted either way, per Clarification #1).

---

### User Story 3 - Investigator agent reads Sentry issues and events during an investigation (Priority: P2)

While investigating an incident (including one opened by a Sentry trigger, per Story 2), the AI investigator agent can query the connected org's Sentry data — a project's list of issues and the events within a specific issue — through the same dynamic tool-discovery mechanism it already uses for Datadog and CloudWatch, with no Sentry-specific code added to the agent itself. Results are returned in Sentry's own raw shape, not translated into a made-up common format.

**Why this priority**: High value but strictly additive once Stories 1-2 exist — the agent already has a place to look (an incident opened by or related to Sentry); this story makes that lookup possible. Lower priority than opening the incident because an incident that names Sentry as its source is still useful without deep read access, whereas the reverse (read access with no way to ever get to a Sentry-sourced incident) is not.

**Independent Test**: Can be fully tested by registering the plugin for an org with a connected Sentry adapter, calling the catalog discovery operation and confirming a `sentry` source with its issues/events operations appears without any code change outside the plugin's own registration, then invoking each operation against a fixture Sentry API response and confirming the response is returned verbatim.

**Acceptance Scenarios**:

1. **Given** an org with a connected Sentry adapter, **When** the investigator agent asks for the org's available signal sources, **Then** `sentry` appears in that catalog automatically, listing its issues/events read operations, with zero Sentry-specific branching added anywhere in the agent's own tool-calling code.
2. **Given** the agent calls the "list issues for a project" operation with a project slug, **When** Sentry's API responds, **Then** the response is returned to the agent exactly as Sentry sent it (raw passthrough), not normalized or reshaped.
3. **Given** the agent calls the "list events for an issue" operation with an issue ID, **When** Sentry's API responds, **Then** that response is likewise returned verbatim.
4. **Given** an org with no Sentry connection, **When** the catalog is requested, **Then** `sentry` does not appear at all — the same behavior every other optional source plugin already has.

---

### User Story 4 - A prospective admin can self-serve the setup, and a support engineer can find the architecture (Priority: P3)

Anyone visiting the public docs site can find a Sentry setup guide (how to create the auth token, where the org/project slugs come from, how to wire the issue-alert webhook) without asking anyone, and anyone reading the site's single Integrations Architecture page sees Sentry described there alongside every other connected source, not in a separate, forked description.

**Why this priority**: Required by this repository's binding constitution gate for any new integration, and genuinely load-bearing for adoption, but it does not block Stories 1-3 functioning correctly — it is the discoverability layer on top of already-working capability.

**Independent Test**: Can be fully tested by building the docs site and confirming the new guide page renders at its route, is linked from the integrations index card and the site nav, and that the Integrations Architecture page's rendered output includes a Sentry-specific passage.

**Acceptance Scenarios**:

1. **Given** the public docs site, **When** a visitor opens the integrations index, **Then** a Sentry card is present linking to a dedicated setup guide page, matching the layout every other source's card already uses.
2. **Given** the Sentry setup guide page, **When** it is read, **Then** it documents obtaining a Sentry auth token, the org/project slug fields, the optional self-hosted base URL, and — under its own "Triggering Integrations" subsection — how to configure a Sentry issue-alert webhook to open Landfall incidents.
3. **Given** the docs site's single Integrations Architecture page, **When** it is read after this feature ships, **Then** it names Sentry among the connection adapters, trigger sources, and read plugins it documents, without a second, parallel architecture page being created.

---

### Edge Cases

- What happens when Sentry's verify API call times out or the network is unreachable? The connection is stored as `failed` with the underlying error message surfaced, exactly like the existing Datadog adapter's `catch` branch — never as `connected`.
- What happens when a Sentry issue-alert webhook is replayed (Sentry's own retry behavior) for an issue that already opened an incident? Out of scope for this feature to deduplicate — this matches the existing behavior of the Datadog/CloudWatch/Coralogix paths, none of which deduplicate retries either; each accepted delivery opens (or would open) its own incident under the same pipeline they already use.
- What happens when a self-hosted Sentry base URL is supplied but is unreachable? Same as the timeout case above — `failed`, with detail.
- What happens when the read plugin is invoked for a project/issue that does not exist? Sentry's own 404 response is surfaced verbatim through the raw passthrough, not swallowed or reshaped into a Landfall-specific error.
- What happens when an org has a Sentry connection whose stored token has since been revoked, and the agent tries to read through it? The read call fails with Sentry's own auth error, returned raw; this feature does not add proactive re-verification beyond what Datadog/CloudWatch plugins already do (none re-verify on every read).
- What happens when a Sentry webhook payload carries only a numeric project id (the current, documented default shape) and no project slug? The incident still opens normally with a correct title/severity/timestamp; the entity hint degrades to a non-resolving, provenance-only hint rather than a fabricated `service:<number>` — the incident lands as an otherwise-unattributed entity, exactly like any other trigger source's payload that names no resolvable service.

## Requirements *(mandatory)*

### Functional Requirements

**Connection adapter**

- **FR-001**: The system MUST let an org admin create a Sentry connection by supplying an auth token, a Sentry organization slug, and an optional default project slug and optional API base URL override (for self-hosted Sentry).
- **FR-002**: The system MUST perform a real authenticated call against Sentry's own API using the supplied token and org slug before a Sentry connection is ever stored as connected/healthy.
- **FR-003**: The system MUST store the connection as `failed` (never `connected`) when that call does not succeed (auth rejected, org not found, network/timeout error), and MUST surface a human-readable detail message for the failure.
- **FR-004**: The system MUST support re-verifying an existing Sentry connection on demand, matching the existing verify/health-check pattern other adapters (Datadog, CloudWatch, Coralogix) already expose.

**Inbound trigger source**

- **FR-005**: The system MUST accept a Sentry issue-alert webhook payload on the existing, real trigger-ingest endpoint used by other automated sources (not a session-only preview path).
- **FR-006**: The system MUST structurally recognize a Sentry issue-alert webhook payload as distinct from a Datadog webhook, a CloudWatch alarm, and a Coralogix webhook, and MUST check for it only after those three existing recognizers, so that adding Sentry recognition cannot change what any existing source accepts.
- **FR-007**: The system MUST open a new incident from a recognized Sentry trigger through the same normalization/ingest pipeline every other automated trigger source uses, carrying a derived title, `source: sentry`, an occurrence timestamp, and the complete raw payload for provenance. The entity hint MUST be `service:<project-slug>` whenever the delivered payload carries a project slug (no admin-configured project→service mapping table — see Clarifications), and MUST degrade to a provenance-only, non-resolving hint (never a fabricated or guessed slug) when the payload carries only a numeric Sentry project id. **Amended during planning research** (`research.md` Decision 4/12.4): Sentry's primary, currently-documented issue-alert webhook shape (the "Integration Platform" payload) carries the project as a bare numeric id, not a slug — the slug appears only in Sentry's older, legacy "WebHooks" plugin shape. The normalizer MUST accept both shapes (FR-006's discriminator covers both) so the slug-based hint is used whenever available, without requiring it.
- **FR-008**: The system MUST reject (422, no partial incident) any payload that does not structurally match Sentry's issue-alert shape nor any other known automated source, identical to today's behavior for an unrecognized payload.

**Read plugin**

- **FR-009**: The system MUST provide a read-only Sentry source plugin exposing at minimum: listing issues for a project, and listing events for a specific issue.
- **FR-010**: The read plugin MUST return Sentry's API response verbatim (raw passthrough) — no normalization into a Landfall-specific common shape.
- **FR-011**: The read plugin MUST perform no mutating Sentry API calls (issues/events are read-only for this feature; no state changes such as resolving or assigning issues).
- **FR-012**: The system MUST register the Sentry plugin through the existing dynamic signal-plugin catalog mechanism, so that once an org has a connected Sentry adapter, the investigator agent's existing catalog-discovery and query tools can find and call it with zero Sentry-specific code added to the agent's own tool-calling logic.
- **FR-013**: The system MUST NOT list `sentry` in an org's signal catalog when that org has no connected Sentry adapter, matching the existing behavior of every other optional source plugin. "The org's signal catalog" here means the per-connection enumeration (`listFor(tenantId)`/`configuredConnections()`) that the investigator agent actually consumes — an org with two Sentry connections still lists both there; only the separate single-source-name enumeration (`configuredSources()`, used elsewhere for a coarser "is this provider configured at all" check) collapses to `ambiguous` for a multi-connection provider, matching AWS/Coralogix's existing behavior and not a new gap this feature introduces.

**Docs & architecture (constitution v1.2.0 Integration requirements gate)**

- **FR-014**: The public docs site MUST include a dedicated Sentry setup guide page (route + nav entry + integrations-index card), following the same structure as the existing AWS/Coralogix guide pages, including at least one figure/screenshot placeholder illustrating the connection flow (actual screenshots are an accepted, previously-recorded gap given no live Sentry org is available in this environment).
- **FR-015**: The Sentry setup guide MUST document, under its own "Triggering Integrations" subsection, how to configure a Sentry issue-alert webhook so it opens Landfall incidents via the pipeline described in FR-005-FR-008.
- **FR-016**: The docs site's single Integrations Architecture page MUST be updated to describe Sentry's adapter, trigger, and read-plugin roles, rather than a second, parallel architecture page being created.

### Key Entities

- **Sentry Connection**: An org-scoped stored integration record — auth token (secret), organization slug, optional default project slug, optional API base URL override, and a health status (`connected`/`failed`/detail). **Amended during planning research** (`research.md` Decision 2): this codebase's actual default for a new adapter is multi-connection-capable (only Datadog is deliberately restricted to a single connection, an explicit operator scoping choice recorded on that one provider, not a structural limit every provider inherits) — Sentry follows that default rather than being newly restricted, so an org may hold more than one Sentry connection (e.g. more than one Sentry organization) via the existing `connectionId` mechanism, exactly like Coralogix/AWS/GitHub already do.
- **Sentry Trigger Payload**: The externally-supplied webhook body from a Sentry issue-alert action; read-only input to normalization, never persisted except as the incident's raw provenance payload.
- **Sentry Signal Plugin**: The read-only capability registered per org once a Sentry connection exists; exposes issue-list and issue-event-list operations against Sentry's real API, scoped to the connected org/project.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An org admin can go from "no Sentry connection" to a verified, connected Sentry integration in under 2 minutes, with no successful save possible on an invalid token.
- **SC-002**: 100% of automated Datadog/CloudWatch/Coralogix trigger-ingest test fixtures continue to produce identical results after this feature ships (zero regression in existing trigger recognition).
- **SC-003**: A real Sentry issue-alert webhook fixture, posted to the trigger-ingest endpoint, results in a new incident within the same request/response cycle used by every other automated source (no added asynchronous step).
- **SC-004**: Once a Sentry connection exists for an org, the investigator agent's signal catalog includes Sentry with zero additional agent-side code changes beyond the plugin's own registration — verified structurally, not just by code review.
- **SC-005**: A visitor to the public docs site can locate the Sentry setup guide from the integrations index within one click, and the guide alone (without external help) is sufficient to describe every field needed to connect.

## Assumptions

- Sentry authentication uses a bearer auth token (Sentry "Internal Integration" token or a legacy user auth token) sent as an `Authorization: Bearer <token>` header — the mechanism Sentry's own public API documents — rather than OAuth; this matches the token-based pattern every other adapter in this codebase (Datadog, Coralogix) already uses, and avoids introducing this feature's own OAuth flow.
- The verify call targets Sentry's organization-details endpoint (`GET /api/0/organizations/{org_slug}/?detailed=0`) since it both confirms the token authenticates and confirms the org slug is correct in one call, mirroring Datadog's single-call `validate` verify; `detailed=0` is used because the default response embeds every project and team, none of which the verify call needs.
- Sentry Cloud's base URL (`https://sentry.io`) is the default; a self-hosted/on-premise Sentry base URL is supported as an optional override field, matching the existing `apiBase`-override precedent already established by the Datadog adapter (per its own recorded feature-046 rationale) and reused rather than re-invented.
- **Corrected during planning research** (`research.md` Decision 4/12.4, 12.6): the webhook shape primarily targeted is Sentry's current, documented **Integration Platform issue-alert webhook** (`Sentry-Hook-Resource: event_alert`, a JSON body with `action`/`actor`/`installation` and a nested `data.event` object carrying a *numeric* project id) — this, not a separate mechanism, is Sentry's real "Webhook"/"Internal Integration" alert-rule action shape. Sentry's older, deprecated per-project "WebHooks" plugin sends a second, flatter shape (`data.issue`-adjacent, with a top-level `project_slug`) that this feature also recognizes defensively as a fallback, since it is the only shape that carries a project slug directly (see amended FR-007). Signature verification (`Sentry-Hook-Signature`) is documented but deliberately not used by this feature (Clarification #2 — authentication is the existing per-org ingest token).
- "Events for an issue" reads the issue's error events (stack traces, tags, breadcrumbs), not Sentry performance/span/transaction events — consistent with the epic's explicit performance/tracing exclusion.
- No new database migration is necessary — the existing per-org integration-connection storage (used by Datadog/CloudWatch/Coralogix) is schema-flexible enough for Sentry's field set. **Confirmed during planning research** (`research.md` Decision 9), not merely assumed.
- The read plugin's "list issues for a project" operation targets Sentry's project-scoped issues endpoint even though Sentry's docs mark it deprecated in favor of an organization-scoped equivalent (`research.md` Decision 6/12.5) — chosen because it matches this spec's own "list issues for a project" wording and the connection's per-project scoping with no extra id-resolution step, recorded here as a deliberate, revisitable choice rather than an oversight.
- `rawPayload` on a Sentry-triggered incident retains the complete, unredacted webhook body, matching every other automated trigger source in this codebase (none of which redact) and preserving the integration's investigative value; this is a deliberate choice recorded here, not a silently accepted risk (`research.md` Decision 4). **Corrected during senior design review**: the issue-alert webhook body itself carries little beyond issue metadata (title, level, culprit, tags) — the real unredacted-PII surface this feature opens is the read plugin's `listIssueEvents` operation with `full: true`, which Sentry documents as including the complete event payload (stack traces, breadcrumbs, request/user context). The same "do not redact, raw passthrough is the point" decision applies there too (FR-010), and is called out explicitly in the docs guide's field/operation reference rather than only in this Assumptions section.
