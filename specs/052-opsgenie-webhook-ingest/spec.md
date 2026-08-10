# Feature Specification: Opsgenie Action Webhook Inbound

**Feature Branch**: `052-opsgenie-webhook-ingest`
**Created**: 2026-08-07
**Status**: Draft
**Input**: User description: "Opsgenie action webhook inbound → open/attach incident (GitHub issue #207, part of Epic #189 \"P0-1 · Alert ingest from paging tools\"). As a platform operator, I want Landfall to accept Opsgenie alert action webhooks (Create/Acknowledge/Close) so that an Opsgenie-paged alert opens or attaches to a Landfall incident, the same way the existing Datadog/CloudWatch trigger gateway does today — extending `apps/core-api/src/triggers/` and the `libs/triggers/src/normalize.ts` normalizer pattern."
**GitHub**: Story #207, Epic #189

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An Opsgenie "Create" action wakes Landfall (Priority: P1)

An organization runs its paging on Opsgenie. When Opsgenie fires a new alert, it calls a webhook the operator configured on the alert's integration. Today that webhook has nowhere to land — Landfall only accepts Datadog- and CloudWatch-shaped payloads. This story gives Opsgenie a landing spot: a Create action opens (or attaches to) a Landfall incident with the same title/severity/service fidelity the existing trigger gateway already gives Datadog and CloudWatch.

**Why this priority**: Without this, Opsgenie is entirely dark to Landfall — the "trigger → staffed room in seconds" promise (PRODUCT_PLAN) simply does not hold for the ~20-month population of teams still on Opsgenie before its 2027-04-05 EOL. This is the load-bearing half of the story; Acknowledge/Close (US2) only matters once a room already exists.

**Independent Test**: POST a realistic Opsgenie Create action-webhook payload at the new endpoint with a valid shared secret; verify a new Landfall incident is opened, correctly titled and severity-mapped, with a first timeline event that names Opsgenie as the trigger source.

**Acceptance Scenarios**:

1. **Given** an organization has configured an Opsgenie webhook secret, **When** Opsgenie POSTs a `Create` action payload signed with that secret, **Then** Landfall opens a new incident attributed to that organization, with title/entity/severity derived from the payload.
2. **Given** an OPEN incident already exists for the same Opsgenie alert (by Opsgenie's own alert id), **When** a second `Create` payload arrives for that same alert, **Then** Landfall attaches to the existing incident rather than opening a duplicate.
3. **Given** a payload is presented without a valid shared secret (missing, wrong, or for another organization), **When** it is POSTed to the endpoint, **Then** Landfall rejects it and creates no incident, no timeline event, and no partial record of any kind.

---

### User Story 2 - Acknowledge/Close actions update the room, never spawn a second one (Priority: P1)

Once an incident is open, Opsgenie continues to send action webhooks as the alert's state changes in Opsgenie itself (an on-call engineer acknowledges it there, or it gets closed). Those state changes should show up as timeline events on the *same* Landfall incident, not as new incidents.

**Why this priority**: Equal priority to US1 because a Create-only implementation is actively misleading — a room that never reflects "someone acknowledged this in Opsgenie" or "this got closed in Opsgenie" looks stale, and a state-change action that opens a *second* incident is a duplicate-incident bug, exactly the failure class Epic #189 calls out.

**Independent Test**: With an incident already open from a prior Create action, POST Acknowledge and then Close action payloads for the same Opsgenie alert; verify each appends a timeline event to the existing incident and neither opens a new one.

**Acceptance Scenarios**:

1. **Given** an open incident linked to Opsgenie alert id `X`, **When** an `Acknowledge` action payload for alert `X` arrives, **Then** a timeline event recording the acknowledgement is appended to that incident and no new incident is created.
2. **Given** an open incident linked to Opsgenie alert id `X`, **When** a `Close` action payload for alert `X` arrives, **Then** a timeline event recording the closure is appended to that incident; Landfall's own incident status is **not** automatically changed (resolution remains a human decision inside Landfall, consistent with every other trigger source).
3. **Given** an Acknowledge or Close payload arrives for an Opsgenie alert id Landfall has no record of, **When** it is processed, **Then** it is accepted without error but produces no incident and no timeline event (there is nothing to attach to, and nothing should be silently fabricated).

---

### User Story 3 - A misconfigured or malicious sender learns nothing (Priority: P2)

The webhook endpoint is reachable from the public internet (Opsgenie has no VPC-peering concept to reach into Landfall privately). Anyone can send it traffic. The endpoint must reject bad input in a way that never tells an outside caller *why* it was rejected, and never lets a flood of bad requests reach the database.

**Why this priority**: Security posture, not new capability — a P2 because the STRUCTURE this requires (fail-closed, byte-identical rejections, cheap checks before expensive ones) is a repo-wide convention (feature 040) that this story must not violate, rather than a fresh design question. Still necessary for the feature to be safe to enable in production.

**Independent Test**: Send payloads with a missing secret, a wrong secret, an unparseable body, and an unrecognized action name; verify all four produce the same shaped rejection and none reaches the incident-creation path.

**Acceptance Scenarios**:

1. **Given** no shared secret is presented, **When** any payload is POSTed, **Then** the response is indistinguishable in shape from a wrong-secret rejection (no information about which check failed).
2. **Given** a validly-authenticated but structurally unrecognized payload (unknown action, missing required fields), **When** it is POSTed, **Then** it is rejected without creating a partial incident or partial timeline event.
3. **Given** a burst of invalid requests, **When** they arrive, **Then** cheap checks (secret comparison) reject them before any database read is attempted.

### Edge Cases

- Opsgenie is configured for the EU region (`api.eu.opsgenie.com`) rather than US — the webhook payload shape is the same across regions, but this must not be assumed without checking against the existing `libs/integrations/src/opsgenie-adapter.ts` region handling, which already distinguishes `us`/`eu` for the read-side adapter.
- An action webhook arrives for an organization that has never configured an Opsgenie shared secret (i.e., Opsgenie integration configured for reads only, or not configured at all) — must be rejected the same fail-closed way as an unknown/wrong secret, not treated as a special case that leaks configuration state.
- Two Create payloads for the same Opsgenie alert id arrive close together (Opsgenie's own retry behavior) — must not race into two incidents.
- An action type this story doesn't explicitly handle (Opsgenie supports more than Create/Acknowledge/Close, e.g. Escalate, AddNote) arrives — must be accepted/ignored gracefully rather than treated as a hard error, since Opsgenie does not let an integration selectively subscribe to only some action types on one webhook.
- The shared secret is rotated by an organization mid-flight — in-flight requests signed with the old secret should fail closed, not be grandfathered.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST expose an inbound webhook endpoint that accepts Opsgenie alert action-webhook payloads (Create, Acknowledge, Close at minimum).
- **FR-002**: System MUST authenticate every request to that endpoint before parsing the payload body, using a per-organization shared secret; a request without a valid, matching secret MUST be rejected before any payload parsing or database read.
- **FR-003**: Every rejection (missing secret, wrong secret, malformed payload, unrecognized shape) MUST return a response indistinguishable in shape from every other rejection reason — no rejection may act as an oracle for which check failed.
- **FR-004**: A `Create` action for an Opsgenie alert with no existing linked Landfall incident MUST open a new incident, seeded on the timeline the same way every other trigger source is (title, entity, proposed severity, source attribution to Opsgenie).
- **FR-005**: A `Create` action for an Opsgenie alert that already has an OPEN linked Landfall incident MUST attach to (not duplicate) that incident.
- **FR-006**: `Acknowledge` and `Close` actions for an Opsgenie alert with an existing linked incident MUST append a timeline event to that incident and MUST NOT create a new incident.
- **FR-007**: `Acknowledge` and `Close` actions for an Opsgenie alert with **no** existing linked incident MUST be accepted (2xx) without creating any incident or timeline event — there is nothing to attach a state-change to.
- **FR-008**: A `Close` action MUST NOT automatically change the Landfall incident's own resolution status — recording that Opsgenie closed the alert is a timeline fact, not a Landfall status transition (resolution stays a human decision, consistent with every other trigger source).
- **FR-009**: The endpoint MUST correctly process payloads from both Opsgenie regions (`us` and `eu`), consistent with how the existing read-side Opsgenie adapter already distinguishes the two.
- **FR-010**: The system MUST NOT invent a sixth kind of "how was this incident opened" outcome distinguishable from the reader's perspective — an Opsgenie-triggered incident must look, to every existing downstream consumer (room, timeline, postmortem), like an ordinary trigger-sourced incident.
- **FR-011**: The endpoint MUST be resilient to Opsgenie's own retry behavior — a re-delivered action payload for an alert already reflected on the timeline MUST NOT append a second, duplicate timeline event for the same underlying action instance.

*Deferred to Story #208 ("Ingest hardening"), a sibling story in this same epic, rather than duplicated here: the Testcontainers integration-test suite proving the fail-closed/replay/flood posture across BOTH PagerDuty and Opsgenie, and the shared setup documentation for pointing either provider at Landfall.*

### Key Entities *(include if feature involves data)*

- **Opsgenie action webhook payload**: The untrusted, provider-shaped input — action type (Create/Acknowledge/Close/other), the Opsgenie alert id, alert attributes (message, priority, tags, source), and Opsgenie's own timestamps. Never interpreted as anything but data to be normalized.
- **Opsgenie ↔ Landfall incident link**: The durable association between an Opsgenie alert id and the Landfall incident it opened or attached to, keyed per organization, needed so a later Acknowledge/Close action for the same alert id finds the right incident (or correctly finds none).
- **Per-organization Opsgenie webhook secret**: The credential a specific organization's Opsgenie integration presents to authenticate its own webhook calls; distinct per organization so no organization's secret can attach events to another organization's incidents.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An Opsgenie Create action results in a correctly-attributed, correctly-titled Landfall incident with no manual intervention, end to end, in under 5 seconds from webhook delivery.
- **SC-002**: 100% of Acknowledge/Close actions for an alert with an existing linked incident land on that same incident — zero duplicate incidents created from a state-change action across a sustained test of repeated/out-of-order deliveries.
- **SC-003**: 100% of rejected requests (bad secret, malformed body, unknown org) return a byte-identical response shape to every other rejection reason, verified by an automated comparison across all rejection paths.
- **SC-004**: Every one of a burst of unauthenticated requests is rejected before any database query executes, verified by an automated test asserting zero DB calls on the invalid-secret path.

## Assumptions

- **Authentication mechanism**: A per-organization shared secret presented on each request (mirroring the sibling PagerDuty story #206's per-tenant webhook secret + signature approach, and the repo's existing `IngestTokenGuard` per-tenant bearer-token pattern for `POST /triggers`). Opsgenie's outgoing webhook integration supports a custom header, so the secret is expected to travel as a header rather than in the URL — the exact header name and whether it is a raw shared secret vs. an HMAC signature is an implementation decision for `/speckit.plan`, not a product-scope question; either satisfies FR-002/FR-003 as written here.
- **Scope boundary vs. sibling story #208**: The full integration-test suite (Testcontainers: valid payloads, bad signature, replay, unknown shape) and setup documentation are explicitly the responsibility of story #208 ("Ingest hardening"), which spans both the PagerDuty (#206) and Opsgenie (#207) inbound paths. This spec's own acceptance criteria (US3) still requires the *behavior* to be fail-closed; #208 is where that behavior gets its shared, cross-provider test coverage.
- **Trigger source vocabulary**: The existing `TriggerSource` type (`libs/triggers/src/types.ts`) currently enumerates `datadog | coralogix | grafana` and does not yet include `opsgenie` or `pagerduty`. Story #320 ("One trigger-source vocabulary — the two TriggerSource enums disagree") is tracked separately as the story that reconciles the two disagreeing enums repo-wide; this feature adds `opsgenie` wherever the vocabulary needs to be extended for it to compile and normalize correctly, without attempting #320's full reconciliation.
- **Existing incident open/attach mechanics are reused, not reinvented**: "Open or attach" reuses the same `TriggersService` ingest core (incident creation + `incident.triggered` + `severity.proposed` seed events) that every other automated trigger source already goes through, per `apps/core-api/src/triggers/triggers.service.ts`. The Opsgenie-alert-id ↔ incident link needed for FR-005/FR-006/FR-007 is new state this feature introduces (there is no existing generic "external alert id" attachment key), not a reuse of an existing table.
- **Region handling**: `us` vs `eu` is a per-organization configuration value, consistent with how `libs/integrations/src/opsgenie-adapter.ts` already models it for the read-side (`GET /v2/account`) adapter; this feature does not introduce a new region model.
- **Rate limiting**: The endpoint sits behind the same layered rate limiting every other public trigger endpoint does (Caddy per-IP + the global NestJS throttler), consistent with feature 040's posture; this spec does not require a bespoke per-endpoint limit beyond what SC-004 already demands (reject-before-DB-read).
