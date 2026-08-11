# Feature Specification: Route the Multi-Source Normalizers to the Ingest Door

**Feature Branch**: `096-route-ingest-door`
**Created**: 2026-08-11
**Status**: Draft
**Input**: User description: "Route the multi-source normalizers to the ingest door, with the source named rather than sniffed." (GitHub issue #321, part of Epic #319, "The alert ingest front door accepts two payload shapes"). Depends on story #320 (the `TriggerSource` vocabulary reconciliation, already spec-planned as `specs/095-trigger-source-vocab/`, not yet implemented).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A Grafana or Coralogix alert opens a war room (Priority: P1) 🎯 MVP

An SRE whose alerting runs on Grafana or Coralogix points their alert webhook at Landfall's
ingest endpoint, naming their provider explicitly (in the path or a header — the administrator's
choice when they configure the webhook, not guessed from the payload body). When their alerting
system fires, Landfall opens exactly one war room with a resolved entity and a proposed severity
that carries its provenance — the same instant-assembly experience a Datadog customer already
gets, without first migrating to Datadog.

**Why this priority**: This is the actual defect closing (#321) — the feature has no value at
all until at least one non-Datadog, non-CloudWatch source can open a real incident through the
real ingest door. Everything else in this spec protects or hardens this path.

**Independent Test**: POST a real, captured Coralogix alert payload (from provider documentation
or a live provider, not hand-synthesized) to the ingest endpoint with the source named and a
valid ingest token — exactly one incident is created, with a resolved entity and a
`severity.proposed` timeline event whose basis names the Coralogix-specific provenance. Repeat
for a real captured Grafana payload.

**Acceptance Scenarios**:

1. **Given** a valid per-tenant ingest token and a real captured Coralogix alert payload, **When**
   it is POSTed to the ingest endpoint with `coralogix` named as the source, **Then** exactly one
   incident is created with `incident.triggered.source = 'coralogix'` and a `severity.proposed`
   event whose basis attributes to Coralogix's own severity vocabulary.
2. **Given** the same setup with a real captured Grafana unified-alerting payload and `grafana`
   named as the source, **Then** the equivalent incident is created with `source = 'grafana'`.
3. **Given** a named source that has no registered normalizer, **When** it is POSTed, **Then** no
   incident and no partial timeline is created, and the response is indistinguishable from any
   other rejection (see User Story 3).

---

### User Story 2 - Existing Datadog and CloudWatch webhooks keep working unchanged (Priority: P1)

An administrator who already pointed a Datadog monitor or an SNS-to-HTTP CloudWatch alarm at
Landfall's ingest endpoint, with no source named, must not need to reconfigure anything. The
unnamed-source request is structurally sniffed exactly as it is today, and produces the identical
incident, the identical timeline events, and the identical `source` value it always has.

**Why this priority**: Equal to User Story 1 — this is the one thing this feature must never
break. It is also what makes this change additive rather than a rewrite: the story's whole design
constraint set exists to protect this path.

**Independent Test**: POST an existing Datadog webhook body and an existing CloudWatch-alarm body,
each with no source named, before and after this feature ships, and confirm byte-identical
outcomes (same incident shape, same timeline events, same `source` value, same HTTP status).

**Acceptance Scenarios**:

1. **Given** a Datadog webhook body with no source named in the path or a header, **When** it is
   POSTed to the ingest endpoint, **Then** the outcome (incident created, `source = 'datadog'`,
   entity/severity resolution) is identical to today's behavior.
2. **Given** a CloudWatch-alarm-shaped body with no source named, **When** it is POSTed, **Then**
   the outcome is identical to today's behavior (`source = 'cloudwatch'`).
3. **Given** the existing core-api trigger integration test suite (unmodified), **When** it is run
   against this feature's implementation, **Then** it passes with zero changed assertions.

---

### User Story 3 - Every rejection looks the same, whatever the reason (Priority: P2)

An attacker probing the ingest endpoint — with an unknown source name, a malformed body, or a
body that doesn't match the shape its named source expects — learns nothing from the response
that distinguishes one failure reason from another. The endpoint fails closed: no incident, no
partial timeline, ever, on any rejection.

**Why this priority**: A security/consistency property established as precedent by feature 040
for this same class of endpoint (public, credential-bearing, incident-creating). Not gating on
User Story 1's value, but load-bearing for the endpoint's trust posture.

**Independent Test**: POST three different kinds of bad request — an unknown source name, a
syntactically malformed body, and a well-formed body that doesn't match its named source's
expected shape — and confirm all three produce the same HTTP status and the same response body.

**Acceptance Scenarios**:

1. **Given** a source name with no registered normalizer, **When** POSTed with a valid token,
   **Then** the response status and body are identical to Scenario 2 below.
2. **Given** a syntactically malformed body for a real, registered source, **When** POSTed with a
   valid token, **Then** the response status and body are identical to Scenario 1.
3. **Given** any of the above, **When** the request is rejected, **Then** no incident and no
   partial timeline entry exists afterward — verified by checking the incident table/timeline, not
   only the HTTP response.

---

### User Story 4 - A flood of alerts from one tenant cannot overwhelm the ingest endpoint (Priority: P2)

An operator running the platform needs the ingest endpoint to survive a misbehaving or
flapping alert source without degrading service for other tenants. Requests from one tenant
beyond a sustained rate are rejected, not queued or silently dropped in a way that hides the
problem.

**Why this priority**: Operational safety property, not customer-visible value — but the story's
own design constraints name it explicitly and it protects every other story's endpoint from abuse.

**Independent Test**: Send requests from one tenant's ingest token past the configured rate limit
and confirm the excess requests are rejected (not silently accepted, not silently dropped) while a
different tenant's requests continue to succeed.

**Acceptance Scenarios**:

1. **Given** a tenant's ingest token, **When** requests from that token exceed the configured
   rate within the configured window, **Then** the excess requests receive a rate-limit rejection.
2. **Given** one tenant is being rate-limited, **When** a different tenant's valid request arrives
   at the same time, **Then** it is processed normally.

---

### User Story 5 - The preview endpoint and the real ingest door never drift apart (Priority: P3)

A maintainer adding a future provider extends exactly one normalization implementation. The
existing session-authenticated preview endpoint (used by an administrator to test a payload
before pointing their provider at production) and the new named-source ingest path call the same
underlying normalization function — never two independently-maintained copies that can silently
diverge.

**Why this priority**: A maintainability property named explicitly in the story's design
constraints, lowest priority because it has no independent user-facing test beyond "the code is
structured this way" — verified by inspection/a structural test, not a behavioral scenario.

**Independent Test**: Inspect (or structurally test) that both the preview endpoint's handler and
the ingest endpoint's named-source handler call the identical normalization function — not two
functions with the same behavior maintained separately.

**Acceptance Scenarios**:

1. **Given** the implementation, **When** the preview endpoint and the named-source ingest path
   are each traced from their controller down to the per-provider normalizer, **Then** both paths
   resolve to the same function call, not a duplicated implementation.

---

### Edge Cases

- What happens when a source is named but is one of the already-registered PagerDuty/Opsgenie
  sources that already have their **own** dedicated ingest routes (`/triggers/pagerduty/:slug`,
  `/triggers/opsgenie`) with different authentication (HMAC signature, shared secret) rather than
  the ingest token? Naming `pagerduty` or `opsgenie` on the generic named-source path is out of
  scope for this story — those sources keep their existing dedicated routes and authentication;
  this story's named-source door serves the sources `libs/triggers`'s `normalizeTrigger` actually
  handles today plus Datadog (`datadog`, `coralogix`, `grafana`), see Assumptions.
- How does the system handle a source named that IS `datadog` (already handled by the unnamed
  sniffing path)? Naming `datadog` explicitly must produce the identical outcome as the sniffed
  path — the two are not allowed to diverge for the one source both paths cover.
- What happens when the request names a source but supplies no body at all, or a body that is
  valid JSON but an empty object? Treated as a malformed body for that source — rejected
  uniformly (User Story 3), not as a distinct "empty body" case.
- What happens to an unnamed-source request whose body structurally resembles neither Datadog nor
  CloudWatch (today's 422 case)? Unchanged — same rejection as today (though the response body's
  exact wording may need to converge with the uniform-rejection body from User Story 3; see
  FR-011).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The ingest endpoint MUST accept an explicitly named source (Datadog, Coralogix, or
  Grafana) supplied by the caller — in the URL path or a request header, not inferred from the
  request body's structure.
- **FR-002**: A named-source request whose body matches its source's expected shape MUST create
  exactly one incident, with a resolved entity and a proposed severity carrying provenance
  (`severityBasis`), through the same core incident-creation path every other trigger source
  already uses.
- **FR-003**: The existing unnamed-source request (structurally sniffed as Datadog or CloudWatch)
  MUST continue to behave identically to its pre-feature behavior — same incident, same timeline
  events, same `source` value, same HTTP status — for every existing caller who supplies no
  source name.
- **FR-004**: The ingest endpoint MUST continue to authenticate exclusively via the existing
  per-tenant ingest token (`IngestTokenGuard`), unchanged. The tenant is resolved from the token;
  no organization slug is introduced into the ingest path.
- **FR-005**: An unknown/unregistered source name, a malformed body, and a well-formed body that
  does not match its named source's expected shape MUST all produce an identical HTTP status and
  an identical response body — indistinguishable to the caller.
- **FR-006**: No rejection of any kind MUST leave a partial timeline entry or a partially-created
  incident — a rejected request creates nothing.
- **FR-007**: The ingest endpoint MUST be rate-limited per tenant (per ingest token), using the
  platform's already-adopted rate-limiting mechanism. Requests from one tenant exceeding the limit
  MUST NOT affect another tenant's ability to ingest.
- **FR-008**: The existing session-authenticated preview endpoint (`POST
  /o/:slug/triggers/:source/normalize`) MUST continue to exist and function, and MUST call the
  same underlying per-provider normalization implementation the named-source ingest path calls —
  not a second, independently-maintained copy.
- **FR-009**: Every incident created through the named-source ingest path MUST carry the correct
  `source` value in its `incident.triggered` timeline event, using the reconciled vocabulary from
  story #320/spec 095 (this story cannot ship coralogix/grafana-sourced incidents until that
  vocabulary reconciliation lands, since the event store would reject the payload otherwise).
- **FR-010**: Real, captured provider payloads (from official documentation or a live provider)
  MUST be used to prove Grafana and Coralogix ingestion work — not hand-synthesized payloads
  shaped to fit the normalizer, since the normalizers have never been exercised against a real
  payload before this story.
- **FR-011**: Every response from a rejection (named or unnamed path) MUST be reviewed for
  consistency with the uniform-rejection posture; where the existing unnamed-source path's 422
  message today names the expected shapes (a minor informational leak by comparison to the new
  uniform posture), a deliberate decision on whether to also uniform-ize that message MUST be
  recorded (not silently left inconsistent) — see Assumptions.

### Key Entities

- **Named source**: An explicit identifier (`datadog`, `coralogix`, `grafana`) an administrator
  supplies when configuring their webhook, carried in the ingest request's path or a header.
- **CanonicalTrigger**: The existing normalized shape (`libs/triggers`) a per-provider normalizer
  produces — entity, severity, title, signal, already resolved by that provider's own normalizer.
- **NormalizedTrigger**: The existing timeline-facing shape (`apps/core-api/src/triggers`) the
  shared incident-creation core consumes — entity/severity **hints**, resolved deterministically
  by the existing `resolveTrigger` function. A named-source `CanonicalTrigger` is adapted into
  this shape before reaching incident creation (mirroring the existing `NormalizedOpsgenieAction`
  → `NormalizedTrigger` adapter precedent).
- **Rejection response**: The single, reason-free shape returned for every kind of ingest failure.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A real captured Grafana alert and a real captured Coralogix alert, each POSTed with
  a valid ingest token and their source named, each open exactly one war room with a resolved
  entity and a severity proposal carrying provenance — verified end to end, not mocked at the
  normalizer boundary.
- **SC-002**: 100% of existing Datadog-webhook and CloudWatch-alarm ingest behavior is unchanged —
  the pre-existing core-api trigger integration test suite passes with zero modified assertions.
- **SC-003**: Every distinct rejection reason (unknown source, malformed body, shape mismatch)
  produces byte-identical HTTP status and response body across 100% of tested cases.
- **SC-004**: A sustained request rate above the configured per-tenant limit is rejected within
  the same request cycle it would otherwise have been processed in — verified by an automated
  test that exceeds the limit and observes rejections, not a manual/timed check.
- **SC-005**: The preview endpoint and the named-source ingest endpoint are verified (structurally
  or by an automated trace) to invoke the identical normalization function for a given source.

## Assumptions

- **Scope of "named source" for this story is `datadog | coralogix | grafana`** — the set
  `libs/triggers`'s `normalizeTrigger` actually normalizes via a stateless per-provider mapping
  function, matching the epic's own framing ("SRE whose alerting runs on Grafana or Coralogix").
  `pagerduty` and `opsgenie` already have their own dedicated, differently-authenticated ingest
  routes (HMAC signature, shared secret respectively) built in stories #206/#207, and are
  explicitly out of scope for the generic named-source door this story adds.
- **The source is carried in the URL path**, mirroring the existing session-authenticated preview
  endpoint's own `POST /o/:slug/triggers/:source/normalize` convention, rather than a header — a
  path segment is simpler for an administrator to configure in a third-party webhook UI that only
  accepts a URL. (A header-based alternative is not ruled out at the plan stage if research finds
  a concrete reason to prefer it; this is a default, not a locked decision.)
- **Naming `datadog` explicitly is supported** and must produce output identical to today's
  sniffed Datadog path — this story does not create two divergent code paths for the one source
  both mechanisms already cover.
- **Rate limiting reuses `@nestjs/throttler`**, the platform's already-adopted mechanism (per the
  story's own design constraint and constitution §14.1) — no new dependency.
- **This story depends on story #320 / spec 095 (the `TriggerSource` vocabulary reconciliation)
  landing first.** Without it, a `coralogix`- or `grafana`-sourced trigger cannot be persisted to
  the timeline at all (the event-store schema rejects the value) — SC-001 is unreachable until
  #320 ships. This story's own spec/plan may proceed in parallel, but its implementation cannot.
