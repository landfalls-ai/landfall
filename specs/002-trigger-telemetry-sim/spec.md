# Feature Specification: Incident Trigger Gateway + Read-Only Telemetry & Simulation Harness

**Feature Branch**: `002-trigger-telemetry-sim`
**Created**: 2026-07-22
**Status**: Draft
**Input**: User description: "Incident trigger gateway and read-only telemetry integration layer for the Phase 0 spike … normalized common signal model with read-only Datadog and CloudWatch/AWS adapters against LocalStack … deterministic scenario engine + telemetry simulator driving the CloudFront 5xx / origin-rollback story from PRODUCT_PLAN §13 … replayable, double as the eval suite. Strictly read-only."

## Overview

This feature delivers the **Phase 0 "prove the magic" substrate** (`docs/strategy/PRODUCT_PLAN.md` §9 Phase 0, §13): the path from a **trigger** to a populated incident, a **normalized, read-only telemetry layer** the future Diagnosis Agent will query, and a **deterministic simulation harness** that drives the canonical **CloudFront 5xx / origin-rollback** story end-to-end **without any production infrastructure**. It builds directly on the base platform (feature 001): tenancy, auth, the event-sourced incident backbone, realtime, and audit.

It is deliberately **read-only**: no remediation or write actions against any system (those are later phases behind approval gates). The deliverable makes it possible to (a) fire a realistic alert and watch a war room assemble with context on its timeline, and (b) query real-shaped metrics/logs/changes for the incident's entity through one **credential-proxied** abstraction — so the later features have something real to build on: the **dynamic dashboard engine (feature 003)** — a sandbox that runs agent-generated custom code behind a typed UI widget library (the hybrid canvas) — and the **Diagnosis Agent** that drives it. Scenarios also double as a deterministic **eval/regression suite** for that agentic system.

**Explicitly out of scope** (later features): the **dynamic dashboard engine** (the sandbox that runs agent-generated custom code + the real-time codegen that builds the grid) — that is the dedicated **feature 003**, which *consumes* this feature's data-access substrate; the **Diagnosis Agent** that drives it (later still); any **write/remediation** actions; and adapters beyond Datadog + CloudWatch/AWS (Coralogix, Grafana/Prometheus come later per §11 decision 2). This feature provides the **trigger, the read-only credential-proxied data access, and the simulation harness** those later features build on.

## Clarifications

### Session 2026-07-22

- Q: How is the generative canvas / telemetry engine structured, and what belongs in this feature? → A: **Hybrid canvas** — a typed **UI widget library** renders the grid, but the **code behind each widget (data fetch + transform + logic) is dynamic, agent-generated, and executed in a sandbox**. That sandbox + real-time codegen dashboard engine is a **dedicated later feature (003)**. **This feature (002)** provides only the substrate it consumes: the trigger gateway, **read-only, credential-proxied data access** to the sources (Datadog/CloudWatch via LocalStack), and the simulation harness. `docs/strategy/PRODUCT_PLAN.md` §4.2 is updated from the pure validated-widget-tree model to this hybrid (typed widget shells + dynamic sandboxed code behind them).
- Q: Does the trigger gateway handle alert deduplication / correlation? → A: **No.** Landfall spins up and runs the war room and aids investigation; it is **not an alert manager** — dedup/correlation of alerts is an upstream/alerting-system concern and is out of scope. (Removed the dedup requirement, alert-storm handling, and the related success criterion.)
- Q: How do alert sources authenticate to the trigger gateway? → A: Automated sources present a **per-tenant ingest token** (hashed, following the existing SCIM-token pattern); manual (human) triggers use the logged-in user's session.
- Q: Should the data layer normalize provider data into a common model, or pass it through raw? → A: **RAW, not normalized.** Per-source **plugins** return the provider's raw native response wrapped only in a thin provenance envelope (`{ source, operation, params, fetchedAt, raw }`); **no cross-provider normalization**. Rationale: normalization is brittle — a provider changing its metric/log shape would break it — whereas passing raw through lets the agent's generated code (feature 003) adapt to whatever shape returns and self-debug. A **plugin registry** lets the agent enumerate connected plugins and pick relevant ones by trigger context. (Supersedes the earlier "normalized common signal model" framing and PRODUCT_PLAN §11 decision 2, which is updated.)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A trigger assembles a war room with context (Priority: P1)

An alert source (NOC automation) or a human sends an incident trigger. The system creates an incident in the correct organization/tenant, identifies the affected entity from the trigger, proposes a severity, and seeds the incident's timeline with the trigger event — so responders arrive to a room that already knows what fired and where.

**Why this priority**: This is the entry point of the whole product loop (§3, §9 Phase 0). Nothing downstream (investigation, canvas) exists without an incident created from a trigger and seeded with initial context. It is independently valuable and demonstrable on its own.

**Independent Test**: Send a Datadog/CloudWatch-alarm-shaped payload (and separately, a manual trigger) to the trigger endpoint; confirm an incident is created in the right tenant with the trigger recorded as the first timeline event, an identified entity, and a proposed severity.

**Acceptance Scenarios**:

1. **Given** a valid alert payload for a tenant, **When** it reaches the trigger gateway, **Then** an incident is created in that tenant with the trigger as its first, ordered timeline event.
2. **Given** the trigger payload, **When** the incident is created, **Then** the affected entity (e.g. a CloudFront distribution → origin → service) and a proposed severity are derived from the payload and recorded.
3. **Given** a human-initiated manual trigger, **When** it is submitted, **Then** an incident is created the same way (same downstream path as an automated alert).
4. **Given** an automated source with a valid per-tenant ingest token (or a manual trigger from an authenticated user), **When** a trigger arrives, **Then** it is accepted and scoped to that tenant; a trigger with a missing/invalid token or wrong tenant is rejected and recorded (no cross-tenant incident creation).

---

### User Story 2 - Fetch RAW provider data through read-only, credential-proxied plugins (Priority: P1)

A caller (later, the Diagnosis Agent's sandboxed code) fetches data from a connected source **plugin** (Datadog, CloudWatch/AWS) and receives the provider's **raw native response** wrapped only in a thin provenance envelope (`source, operation, params, fetchedAt, raw`). There is **no cross-provider normalization** — the raw shape is passed through so a provider changing its metric/log format can never break the platform (the agent's generated code adapts to the raw shape and self-debugs). A **plugin registry** lets a caller enumerate the connected plugins and their supported read operations.

**Why this priority**: The agent's investigation (feature 003) depends on fetching real provider data via connected plugins and building a dashboard from whatever comes back. Fetching **raw** (not normalized) is the deliberate resilience choice: no fragile normalization layer to break when a source changes. This feature makes the plugins + credential-proxy + read-only guarantees exist so the agent can safely fetch.

**Independent Test**: Against the running harness, invoke a plugin read operation (a CloudWatch metric fetch, a log fetch, and a Datadog query) and confirm each returns the provider's **raw** response wrapped in the envelope (`source, operation, params, fetchedAt, raw`) — un-normalized — with no write capability exposed and no source credentials reachable by the caller.

**Acceptance Scenarios**:

1. **Given** a connected plugin, an operation, and params, **When** a read is invoked, **Then** the **provider's raw response** is returned inside `{ source, operation, params, fetchedAt, raw }` — not mapped to any common model.
2. **Given** the registry, **When** a caller lists plugins, **Then** it can enumerate the connected plugins (e.g. `cloudwatch`, `datadog`) and their supported read operations, to pick relevant ones by context.
3. **Given** a plugin, **When** the caller attempts any state-changing operation, **Then** it is impossible — plugins expose read operations only.
4. **Given** a plugin invocation, **When** it runs, **Then** the caller never receives or holds source/provider credentials — the credential-proxy holds them internally.
5. **Given** a source that is unavailable or rate-limited, **When** a read runs, **Then** it degrades gracefully and reports the failure/missing source rather than throwing, and never returns a "healthy-looking" empty result silently.

---

### User Story 3 - Drive the CloudFront 5xx story on the simulation harness (Priority: P1)

An operator/developer runs a deterministic scenario that drives the environment through **baseline → fault → recovery**, backed by mocked AWS (LocalStack) and a telemetry simulator — no production AWS or real outage. The scenario fires the trigger from a simulated alert and shapes telemetry to tell the canonical story, so the whole loop can be built and demoed safely.

**Why this priority**: §9 says Phase 0 is *built and demoed entirely* on this harness, and §13 makes it the mechanism for development, demo, and eval. Without it there is nothing realistic to trigger on or investigate.

**Independent Test**: Start the harness and run the CloudFront 5xx scenario; confirm the baseline series are normal, the fault phase produces the story's signals (5xx ramps to ~6%, origin p99 steps ~4×, origin target group shows 2/6 healthy, errors concentrated in eu-west-1, a "14:32 deploy" change is present), a trigger fires, and the recovery phase returns signals to baseline — all queryable through the US2 signal model.

**Acceptance Scenarios**:

1. **Given** the harness at baseline, **When** telemetry is queried, **Then** it shows normal series (low 5xx, healthy origin, high cache-hit).
2. **Given** the scenario advances to the fault phase, **When** it injects the story, **Then** the seeded signals match §13 (5xx ~6%, origin p99 ~4×, ALB target group 2/6 healthy, eu-west-1 concentration) and a correlated deploy change appears, and a trigger is fired through the real trigger path.
3. **Given** the recovery phase, **When** it runs, **Then** the signals return to baseline so recovery can be observed.
4. **Given** the same scenario run twice with the same inputs, **When** telemetry is queried at equivalent points, **Then** the results are deterministic/repeatable.
5. **Given** the harness, **When** it runs, **Then** no production AWS account or credentials are required (all AWS calls target the local mock).

---

### User Story 4 - Scenarios double as a deterministic eval/regression suite (Priority: P2)

A golden scenario is replayable and its expected facts are asserted automatically, so the (future) agentic system can be regression-tested and the trigger/telemetry substrate is protected from silent breakage.

**Why this priority**: §13 stresses that a non-deterministic multi-agent system needs deterministic evals to avoid silent regression. Establishing the scenario-as-eval pattern now (even before the agent) protects the substrate and seeds the eval harness the agent feature will extend.

**Independent Test**: Run the eval suite over the golden CloudFront scenario; confirm it asserts the expected facts (correct entity identified from the trigger, the root-cause signals present in the fault window, recovery observed) and reports pass/fail deterministically.

**Acceptance Scenarios**:

1. **Given** the golden scenario, **When** the eval runs, **Then** it verifies the trigger produced an incident with the correct entity and proposed severity.
2. **Given** the fault window, **When** the eval inspects telemetry via the signal model, **Then** it confirms the root-cause signals (unhealthy hosts since the deploy, 5xx/latency in eu-west) are present.
3. **Given** the recovery phase, **When** the eval runs, **Then** it confirms signals returned to baseline.
4. **Given** a regression that breaks trigger normalization or an adapter, **When** the eval runs, **Then** it fails with a clear indication of what expectation was violated.

---

### User Story 5 - Trigger and threshold events enrich the live timeline (Priority: P2)

As the scenario progresses, meaningful signal events (the trigger, a metric crossing a threshold, a correlated change, severity re-proposal) are appended to the incident's event-sourced timeline and propagate to connected clients in real time — reusing the base platform's timeline and realtime, still strictly read-only.

**Why this priority**: The auto-built timeline (§4.4) is the trail responders watch and the seed of the postmortem; making the trigger/telemetry layer emit into it (and over realtime) is what makes the assembling room feel alive. It depends on US1–US3 and on feature 001's backbone.

**Independent Test**: Run the scenario with a subscribed realtime client; confirm the trigger and subsequent threshold-crossing/change events appear as ordered timeline entries and are delivered to the client live.

**Acceptance Scenarios**:

1. **Given** an incident from a trigger, **When** a monitored signal crosses a defined threshold during the scenario, **Then** a corresponding, attributed timeline event is appended.
2. **Given** a subscribed client, **When** such events are appended, **Then** they are delivered in real time and in order.
3. **Given** all such events, **When** they are recorded, **Then** every one carries provenance linking it to the query/signal it came from (no unsourced entries).

### Edge Cases

- **Malformed / unknown trigger payload**: rejected with a clear error; no partial incident created.
- **Trigger for an unknown entity/tenant**: handled deterministically (reject, or create with an "unidentified entity" flag) without cross-tenant leakage.
- **Adapter down / rate-limited / slow**: graceful degradation — partial data returned with a clear indication of what is missing; the query does not hang or fail wholesale.
- **Attempted write via an adapter or the signal model**: not possible by construction (read-only surface).
- **LocalStack not running / mock endpoint unreachable**: the harness reports a clear setup error rather than silently returning empty "healthy" data.
- **Scenario advanced out of order or re-run**: deterministic and idempotent per phase; re-running yields the same observable telemetry.
- **Time-window query spanning phase boundaries**: returns the correct blended series across baseline/fault/recovery.

## Requirements *(mandatory)*

### Functional Requirements

#### Trigger gateway
- **FR-001**: The system MUST accept an incident trigger from a Datadog/CloudWatch-alarm-shaped payload and from a manual (human-initiated) trigger, both following the same downstream path.
- **FR-002**: On a valid trigger, the system MUST create a tenant-scoped incident and record the trigger as the first, ordered event on that incident's timeline.
- **FR-003**: The system MUST derive and record the affected entity (e.g. CloudFront distribution → origin/ALB → service) and a proposed severity from the trigger payload.
- **FR-004**: The system MUST authenticate triggers — automated sources via a **per-tenant ingest token** (hashed, per the existing SCIM-token pattern); manual triggers via the authenticated user's session — and scope every created incident to the correct tenant; a missing/invalid token or wrong-tenant trigger MUST be rejected and audited. (Landfall does NOT deduplicate or correlate alerts — that is an upstream/alerting-system concern and is out of scope.)

#### Read-only, credential-proxied source plugins (RAW data)
- **FR-005**: The system MUST expose data through per-source **plugins** that return the provider's **raw native response** wrapped only in a thin provenance envelope (`{ source, operation, params, fetchedAt, raw }`). There MUST be **no cross-provider normalization** — the raw shape is passed through so a provider changing its data format cannot break the platform.
- **FR-006**: The system MUST provide **read-only** plugins for **Datadog** and **CloudWatch/AWS**, each exposing that source's read operations (e.g. metric fetch, log fetch), and a **plugin registry** that lets a caller enumerate the connected plugins and their supported operations (so the agent can pick relevant plugins by incident context). Adding a plugin is additive.
- **FR-007**: The data-access layer and every adapter MUST be strictly **read-only** — no operation that mutates any external system is exposed or reachable.
- **FR-008**: The data-access layer MUST **proxy source credentials** and be least-privilege, so callers — including the future sandboxed dashboard-engine code (feature 003) — **never hold source or production credentials**; all source access goes through this proxied layer (PRODUCT_PLAN §4.5).
- **FR-009**: Adapters MUST target configurable endpoints so they can run against local mocks (LocalStack) with **no production credentials**; switching to real backends is configuration, not code change.
- **FR-010**: Queries MUST degrade gracefully when a source is unavailable/rate-limited — returning partial results with an explicit indication of missing data rather than failing entirely.
- **FR-011**: Data access MUST be tenant-scoped, least-privilege, and recorded/auditable consistent with the base platform.

#### Simulation harness (scenario engine + telemetry simulator)
- **FR-012**: The system MUST provide a **scenario engine** that drives an environment through **baseline → fault → recovery** phases deterministically and repeatably.
- **FR-013**: The system MUST run against **mocked AWS (LocalStack)** for the relevant services (CloudFront, CloudWatch, ELBv2/ALB, ECS, WAF, CloudTrail, S3) so no production AWS account is needed; the AWS adapter reaches the mock via endpoint configuration only.
- **FR-014**: The system MUST include a **telemetry simulator** that publishes time-shaped metric series and serves logs on a timeline, so the read-only adapters return real-shaped data for the scenario.
- **FR-015**: The system MUST implement the canonical **CloudFront 5xx / origin-rollback** scenario from §13: baseline (5xx ≈ 0.2%, cache-hit ≈ 92%, origin p99 ≈ 40 ms), fault at t=0 (seeded "14:32 deploy" change, origin ALB target group → 2/6 healthy, origin p99 ~4×, 5xx ramps to ~6%, CloudFront/WAF logs seeded with the matching error pattern concentrated in eu-west-1), and recovery back to baseline.
- **FR-016**: Firing the scenario's alert MUST go through the **real trigger gateway path** (FR-001) — war-room creation is not faked.
- **FR-017**: Scenarios MUST be replayable and parameterizable, and running the same scenario with the same inputs MUST yield the same observable telemetry.

#### Evals / regression
- **FR-018**: The system MUST support running a golden scenario as an **automated eval** that asserts expected facts (correct entity from the trigger, root-cause signals present in the fault window, recovery observed) and reports deterministic pass/fail.
- **FR-019**: A regression that breaks trigger normalization, the signal model, or an adapter MUST cause the eval to fail with a clear indication of the violated expectation.

#### Timeline enrichment & realtime (read-only)
- **FR-020**: When a monitored signal crosses a defined threshold, or a correlated change is detected, or severity is re-proposed during a scenario, the system MUST append a corresponding, attributed event to the incident's timeline.
- **FR-021**: Such timeline events MUST propagate to subscribed clients in real time and in order (reusing the base platform's realtime), and MUST carry **provenance** linking each to the signal/query it derived from.

#### Guardrails
- **FR-022**: The feature MUST NOT expose or perform any write, remediation, or state-changing action against any monitored system (read-only investigation only; remediation is a later phase).

### Key Entities *(include if feature involves data)*

- **Trigger**: An inbound incident signal (automated alert payload or manual), carrying source, entity hints, severity indicators, and tenant. Normalized into an incident + first timeline event.
- **Entity / Service reference**: The thing an incident is about (e.g. CloudFront distribution `E123` → origin ALB → service `web-edge`), resolvable from a trigger and used to scope telemetry queries.
- **Signal query**: A normalized request for metrics, logs, or changes — parameters: source-agnostic, entity, time window, filters/transforms.
- **Signal result**: The normalized response — a metric time-series, a set of log entries, or a set of change events — with provenance (which adapter/source, which query).
- **Change event**: A recent deploy/config/infra event correlated to an entity and time (e.g. the seeded "14:32 deploy").
- **Scenario**: A named, versioned, deterministic definition of baseline → fault → recovery phases and the signals/changes each phase produces (e.g. the CloudFront 5xx story).
- **Scenario run / eval result**: An execution of a scenario and, for evals, the assertion outcomes (facts expected vs observed) with pass/fail.
- **Incident / TimelineEvent** (from feature 001): the incident created by a trigger and the ordered events (trigger, threshold crossings, changes) appended to it.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A trigger (automated or manual) results in a tenant-scoped incident with the trigger recorded as its first timeline event within 5 seconds of receipt.
- **SC-002**: For a triggered incident, the affected entity and a proposed severity are derived and recorded automatically for 100% of valid canonical-scenario triggers.
- **SC-003**: A caller can retrieve normalized metrics, logs, and recent changes for an incident's entity through one read interface, with results sourced via both the Datadog and CloudWatch adapters — demonstrated for the canonical scenario.
- **SC-004**: The read-only guarantee holds — there is no reachable operation that mutates an external system (verified by test/inspection over the adapter + data-access surface).
- **SC-005**: Callers of the data-access layer never hold source/production credentials — source access is credential-proxied and least-privilege (verified: no source credentials are reachable from a caller/sandbox context).
- **SC-006**: The entire loop (trigger → assembled incident → queryable telemetry) runs with **no production AWS account or credentials** — only the local mock.
- **SC-007**: The canonical CloudFront 5xx scenario reproduces the §13 story's key facts in the fault window (5xx ≈ 6%, origin p99 ≈ 4× baseline, origin target group 2/6 healthy, eu-west-1 concentration, a correlated "14:32 deploy"), all queryable through the data-access layer.
- **SC-008**: Running the same scenario twice yields identical observable telemetry at equivalent points (deterministic/replayable) — 100% agreement in the repeatability test.
- **SC-009**: The golden scenario runs as an automated eval that asserts entity, root-cause signals, and recovery, and reports pass/fail; a deliberately introduced regression makes it fail with a clear reason.
- **SC-010**: Trigger and threshold/change events appear on the incident timeline and reach a subscribed realtime client within 2 seconds, each with provenance.

## Assumptions

- **Scope boundary**: This feature builds the trigger gateway, the read-only **credential-proxied source plugins** (Datadog/CloudWatch, returning **raw** provider data + a thin envelope — no normalization), and the LocalStack simulation harness (scenario engine + telemetry simulator + evals) for the canonical CloudFront 5xx scenario. It **excludes** the **dynamic dashboard engine** (sandbox + agent-generated code + real-time grid — feature 003), the **Diagnosis Agent** (later), any **write/remediation**, and adapters beyond Datadog + CloudWatch (Coralogix, Grafana/Prometheus are later per §11 decision 2). It also excludes **alert dedup/correlation** (not Landfall's job). The data-access layer is designed so feature 003's sandboxed code consumes it through the proxy.
- **Builds on feature 001**: incidents, the event-sourced timeline, tenancy, auth, realtime, and audit already exist and are reused; this feature adds the trigger/telemetry/simulation layer on top.
- **Read-only, always**: consistent with §9 Phase 0 ("no write actions") and §11 decision 3; remediation lands in a later, approval-gated phase.
- **Mocking approach**: LocalStack emulates the AWS services behind real AWS endpoints (Moto acceptable for lighter unit-level mocking); the AWS adapter makes real SDK-shaped calls against the mock, validating the actual integration path, not a stub.
- **Canonical scenario is the reference**: the CloudFront 5xx / origin-rollback story is the one demo/mockup/eval story (§13), matching `DESIGN_PROMPT.md`.
- **Hybrid canvas (from clarification)**: the generative dashboard uses a **typed UI widget library** for rendering (the grid of widget shells), while the **data-fetch/transform/logic behind each widget is dynamic, agent-generated code executed in a sandbox** — built in feature 003, which calls this feature's credential-proxied read layer. `docs/strategy/PRODUCT_PLAN.md` §4.2 is being updated from the pure validated-widget-tree model to this hybrid. The heavy design (sandbox isolation, real-time data pipe, self-debug loop, security model) is deferred to feature 003's plan.
- **Data-access surface for the engine**: how feature 003's sandboxed code calls this read layer (exact interface) is a planning concern; this spec requires only that a tenant-scoped, read-only, credential-proxied, auditable query capability for metrics/logs/changes exists.
- **Severity/entity heuristics**: initial auto-severity and entity resolution use simple deterministic rules derived from the trigger payload (blast-radius/ML refinement is later); this suffices for the canonical scenario.
