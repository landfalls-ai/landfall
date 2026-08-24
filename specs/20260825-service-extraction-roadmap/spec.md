# Feature Specification: Service Extraction Roadmap

**Feature Branch**: `20260825-service-extraction-roadmap`
**Created**: 2026-08-25
**Status**: Draft
**Input**: User description: "Service extraction roadmap: decompose core-api's correlated-load hot spots into dedicated deployable services for scalability and redundancy. Tier 1: diagnosis-worker, trigger-ingest, realtime-gateway. Tier 2: background scheduler/worker consolidation (outbox relay + nine cron sweeps), presigned-URL uploads bypassing the API, MCP gateway promotion when it gains real traffic. Out of scope: auth/tenancy/RLS persistence kernel, incidents event-store write path with its advisory-lock invariants, anything billing."

## The problem this roadmap solves

Landfall's platform API is one process whose load sources are correlated: inbound alerts, AI investigation runs, realtime war-room fan-out, background sweeps, and human traffic all spike at the same moment, because that moment is a customer's incident. Today a single deploy, crash, or overload of that one process simultaneously (a) drops every open war-room connection, (b) kills every in-flight investigation, (c) makes inbound alerts undeliverable, and (d) slows the humans trying to respond. For an incident-response product, peak load is by definition someone's outage; the platform must degrade in parts, not as a whole.

This feature decomposes the identified hot spots into independently deployable, independently scalable services, in priority order, without adding new infrastructure components (the existing message bus and cache/pub-sub layers are the seams).

## Clarifications

### Session 2026-08-25

- Q: How much of the roadmap does this feature branch implement? → A: Everything non-deferred (US1 through US5) in this one branch; US6 remains deferred behind its recorded activation trigger.
- Q: Which deploy paths gate Done for the new services? → A: The AWS dev stack and local development are gating (full wiring plus live verification); Fly.io and K8s/Helm manifests are updated best-effort and are not gating.
- Q: How many new deployable apps? → A: Three. One background worker app hosting diagnosis run consumption, the event relay, and the scheduled sweeps behind role flags (so diagnosis-only replicas remain possible later), plus trigger-ingest and realtime-gateway as separate public-facing apps.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Investigations survive restarts and scale with incident volume (Priority: P1)

An incident responder triggers (or auto-triggering starts) an AI investigation. The investigation is long-running relative to a web request. Today it executes inside the platform API process: a routine deploy or a crash of that process silently kills the run, and a burst of simultaneous investigations degrades API latency for every user. After this story, investigation runs execute in a dedicated worker fleet: a platform API deploy no longer interrupts them, a crashed run is automatically retried or resumed, and investigation capacity scales by adding workers, independent of API capacity.

**Why this priority**: Highest payoff of the whole roadmap. The investigation is the product's core value moment, it is the heaviest single workload in the process, and its load spikes exactly when humans need the API most. An in-repo precedent for the worker shape already exists (the sandbox worker), so risk is the lowest of the tier-1 items.

**Independent Test**: Start an investigation, restart the platform API mid-run, and observe the investigation continue to a normal conclusion with its steps appearing on the incident timeline. Separately, start N concurrent investigations and observe API request latency remain within its normal band.

**Acceptance Scenarios**:

1. **Given** an investigation is in progress, **When** the platform API restarts (deploy or crash), **Then** the investigation reaches a terminal state (conclusion or its existing timeout) without human intervention, and its timeline record is complete and correctly ordered.
2. **Given** an investigation worker crashes mid-run, **When** the job system redelivers the run, **Then** the investigation resumes or restarts without duplicating timeline entries in a way that misleads the room (at-least-once delivery with idempotent effects).
3. **Given** many incidents open at once, **When** investigations queue beyond current worker capacity, **Then** runs are processed in order without being lost, and adding workers increases throughput without touching the API deployment.
4. **Given** the existing run-deadline behavior, **When** a run exceeds its configured timeout, **Then** the same timeout semantics apply as today (the incident never sticks in "investigating" indefinitely).

---

### User Story 2 - Alert ingestion survives platform outages and deploys (Priority: P2)

A monitoring provider (paging service, source-control platform, alerting stack, or the platform's own self-monitoring) delivers an alert webhook while the platform API is mid-deploy, overloaded, or down. Today that delivery fails against the monolith and the incident may never open. After this story, a thin, stateless, independently deployed ingest surface accepts and durably queues the alert, and the incident opens as soon as processing capacity is available.

**Why this priority**: This is the redundancy-critical path. Alerts arrive precisely when the customer's world is on fire; alert intake must be more available than the rest of the platform, not exactly as available. Second only to US1 because provider retries partially mask today's gap, whereas nothing masks a killed investigation.

**Independent Test**: Stop the platform API entirely, deliver signed webhooks from each supported provider to the ingest surface, restart the API, and verify every alert opened (or deduplicated into) the correct incident.

**Acceptance Scenarios**:

1. **Given** the platform API is unavailable, **When** a validly signed alert webhook arrives, **Then** the ingest surface accepts it durably and acknowledges the provider within its retry-timeout window.
2. **Given** queued alerts exist, **When** the platform API recovers, **Then** every queued alert is processed to the same outcome (open incident, append to existing, or circuit-breaker append) it would have had synchronously, including the existing per-provider deduplication guarantees.
3. **Given** an unsigned, malformed, or oversized payload, **When** it arrives at the ingest surface, **Then** it is refused with the same fail-closed posture and byte caps the routes enforce today, and nothing is queued.
4. **Given** a burst of deliveries far above normal rate, **When** the burst hits the ingest surface, **Then** intake remains available and the burst is absorbed by the isolated ingest service (its own process, caps, and rate limits), never as load on the platform API's event loop.

---

### User Story 3 - War-room connections survive rolling deploys (Priority: P3)

A responder is in a live war room over a realtime connection. Today every rolling deploy of the platform API severs every open connection in every war room, mid-incident. After this story, realtime connections terminate on a dedicated gateway service that deploys on its own cadence, so routine API deploys no longer disconnect any room, and connection capacity scales independently of REST capacity.

**Why this priority**: Directly felt by users mid-incident, but mitigated today by client auto-reconnect; the harm is a visible blip rather than lost work. The cross-instance fan-out layer and shared session verification already exist, so the seam is clean.

**Independent Test**: Hold open realtime sessions in multiple war rooms, deploy the platform API, and verify zero disconnections and no missed events; then deploy the gateway itself and verify clients reconnect and recover missed events.

**Acceptance Scenarios**:

1. **Given** open war-room connections, **When** the platform API deploys, **Then** no realtime connection drops and events published during the deploy are delivered.
2. **Given** the gateway itself deploys, **When** clients reconnect, **Then** they re-authenticate and resume the room without losing timeline consistency (existing catch-up semantics apply).
3. **Given** a member's session is revoked, **When** they attempt to connect or remain connected to the gateway, **Then** authorization is enforced identically to today (same token verification, same tenant isolation).
4. **Given** the routing edge in front of the platform, **When** the gateway ships, **Then** the realtime path is routed to it and verified end to end in every environment as part of this story, not as a follow-up (this is the lesson of the previously deleted gateway scaffold: a service without verified routes is worse than no service).

---

### User Story 4 - Background work runs once, not once per replica (Priority: P4)

An operator scales the platform API horizontally. Today each added replica also runs the event-relay tick and nine scheduled sweeps, each of which has its own ad-hoc answer to duplication (a cluster-wide single-flight, a cache lock, or documented "duplicate ticks are harmless"). After this story, relay and scheduled work run in one dedicated background worker service with a single, consistent execution-dedup policy, so API replica count no longer multiplies background load, and background work survives independently of API deploys.

**Why this priority**: Correctness is currently preserved case by case, so this is cost, consistency, and operational-clarity value rather than an active defect. It also gives tier-1 workers a natural home if they share a deployable.

**Independent Test**: Run multiple API replicas plus the background worker, observe each scheduled job and each relay pass execute exactly once per tick cluster-wide, and verify API replicas no longer execute any of them.

**Acceptance Scenarios**:

1. **Given** N platform API replicas, **When** a scheduled sweep's tick fires, **Then** the sweep body executes once cluster-wide, and its per-sweep behavior (cadence, scope, fail-safe posture) is unchanged.
2. **Given** committed domain events awaiting relay, **When** the relay runs in the background worker, **Then** events reach the bus with at-least-once semantics and no higher duplication rate than a single-replica deployment today.
3. **Given** the background worker is down, **When** it recovers, **Then** relay and sweeps catch up without data loss, and the outage's blast radius did not include the request-serving API.

---

### User Story 5 - Large uploads stop transiting the API (Priority: P5)

A responder shares a large artifact or records voice audio during an incident. Today those bytes are buffered through the platform API process (large encoded request bodies on the same event loop that serves everyone). After this story, clients upload bytes directly to object storage via short-lived, pre-authorized upload grants, and the API handles only metadata and policy, so a large upload no longer competes with incident traffic for API memory and bandwidth.

**Why this priority**: Real scalability win with no new service required, but the current caps make it a pressure point rather than an active failure.

**Independent Test**: Upload a near-cap artifact and a long voice recording via the new path; verify the API process's memory and request latency are unaffected by the transfer, and that every existing policy check (size caps, type policy, tenant scoping, audit) still holds.

**Acceptance Scenarios**:

1. **Given** an authorized member, **When** they request to share an artifact, **Then** they receive a short-lived upload grant scoped to exactly one object, and the server-side size/type policy is enforced before the artifact becomes visible to the room.
2. **Given** an upload grant, **When** it expires or is replayed, **Then** it is refused; grants are single-use within their validity window.
3. **Given** the existing artifact and voice retention/deletion behavior, **When** uploads move to the direct path, **Then** retention, deletion, and audit semantics are unchanged.

---

### User Story 6 - Public connector surface isolated when it earns it (Priority: P6, conditional)

The hosted remote-connector surface (for mobile/desktop AI clients) is a public, OAuth-fronted endpoint that is currently a module inside the platform API, default-off. When it gains real production traffic, it becomes its own deployable so that abuse, load, or compromise pressure on the public surface cannot degrade the core API. This story is explicitly deferred until a traffic threshold defined below is met; the roadmap only records the seam and the trigger.

**Why this priority**: Blast-radius isolation for a surface that is currently disabled by default; extracting it before it has traffic would violate the repo's own no-service-without-a-route rule.

**Independent Test**: Not testable until activated; the deliverable in this feature is the documented activation trigger and the confirmed module-boundary cleanliness (the module already mounts nothing when disabled).

**Acceptance Scenarios**:

1. **Given** the connector remains below its activation threshold, **When** this roadmap ships, **Then** no new service exists for it and the module boundary remains extraction-ready (no new cross-module entanglement is introduced by the other stories).

---

### User Story 7 - Observability stack on its own instance (added 2026-08-25, operator directive)

The operator directed mid-feature that the observability stack (collector, metrics store, alerting, log aggregation, dashboards) leave the platform's app instance for a dedicated instance, so telemetry storage and incident response can never take each other down and the app instance regains its headroom. The log shipper stays with the app containers it ships for and pushes across the private network. Nothing becomes internet-reachable that was not already; every address the platform publishes uses the canonical `api.` origin, never `api-dev.`.

**Why now**: the operator recalled this from another session; the cross-check (quickstart-results.md) proved it existed nowhere in git, so it lands here, with this feature's deploy work, rather than as unwritten institutional memory.

**Acceptance**: the five services run on the dedicated instance with their existing log groups, retention, and alarms; the app instance's services export telemetry to it and logs reach it; the alerting webhook targets the canonical public API origin; no observability port is publicly reachable; the whole change is Terraform-applied, no hand-provisioning.

---

### Edge Cases

- Queue/bus unavailability: if the durable queue is down, US1 falls back to today's behavior (synchronous, in-process start) rather than silently dropping runs, and US2's ingest surface fails closed with a retryable error so providers keep retrying; neither path may acknowledge work it has not durably accepted.
- Duplicate delivery: every queue consumer must be idempotent; the existing per-provider dedup locks and the timeline's append semantics define what "duplicate-safe" means per story.
- Partial rollout: during migration each story must support both paths (old in-process and new extracted) behind its own kill switch, matching the house default-off convention, so a rollback is a flag flip, not a redeploy.
- Ordering: investigation steps and relayed events must appear on the timeline in an order that never misleads a viewer, even under redelivery (the timeline is the product's source of truth).
- Reconnect storms: a realtime-gateway deploy causes all clients to reconnect at once; session verification at reconnect must not overwhelm the platform API.
- Split-brain scheduling: the background worker's dedup mechanism must fail toward "one late execution", never "zero executions forever" (a lease that is never released must expire).
- Tenant isolation: every extracted service enforces the same tenant-scoping guarantees the monolith enforces today; extraction must not create any path that reads or writes across organizations.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Investigation runs MUST execute outside the platform API's request-serving process, consumed from a durable queue with at-least-once delivery and automatic redelivery on consumer crash.
- **FR-002**: A platform API deploy or crash MUST NOT terminate an in-flight investigation; the run MUST reach the same terminal states (conclusion or timeout) it can reach today.
- **FR-003**: Investigation timeline output MUST remain complete, correctly attributed, and duplicate-safe under redelivery.
- **FR-004**: Inbound alert webhooks (all currently supported providers, including self-monitoring notifications) MUST be accepted and processed by an ingest surface that runs and deploys independently of the platform API process, validates authenticity and size before any effect, and remains available through platform API deploys and outages. (Wording amended per research R3: the durable record is the incident event store itself; an intermediate queue was evaluated and rejected because authenticity checks already require the same datastore.)
- **FR-005**: Alerts processed by the ingest surface MUST produce the same incident outcomes (open, append, dedupe, circuit-break) as today's in-API processing, including under provider redelivery.
- **FR-006**: The ingest surface MUST preserve every existing fail-closed behavior: signature verification, exact-match pinning, byte caps, and refusal of malformed payloads, with nothing queued on refusal.
- **FR-007**: Realtime war-room connections MUST terminate on a service that deploys independently of the platform API; API deploys MUST NOT drop realtime connections.
- **FR-008**: The realtime service MUST enforce the same session authentication and tenant isolation as today, and MUST deliver events published by any platform instance (cross-instance fan-out preserved).
- **FR-009**: The realtime extraction MUST ship with verified edge routing and health checks in every gating environment (the AWS dev stack and local development, per Clarifications) within the same story (no unrouted service may exist).
- **FR-010**: Scheduled sweeps and the event relay MUST execute in a dedicated background worker with a single cluster-wide execution-dedup policy: exactly one execution per tick under normal operation, failing toward late execution rather than no execution.
- **FR-011**: Platform API replicas MUST NOT execute background sweeps or relay ticks once the background worker owns them; scaling API replicas MUST NOT change background workload.
- **FR-012**: Artifact bytes (web upload path) MUST be uploadable directly to object storage via short-lived, single-object, single-use upload grants, with all existing size, type, tenancy, retention, and audit policies enforced with no weakening; the CLI/edge upload path is unchanged. Voice audio is excluded: its shipped ledger-first and API-proxied invariants (feature 051 FR-006/FR-013) deliberately preclude presigned transfer, and revisiting that is its own future spec (research R5).
- **FR-013**: Each extraction MUST be independently reversible during rollout via its own default-off switch, with the in-process path remaining functional until the extracted path is verified in production.
- **FR-014**: Every extracted service MUST expose liveness/readiness probes, participate in the existing observability (tracing, logging, audit) exactly as the monolith does, and be included in deploy automation for every gating environment (AWS dev + local) in the same story that creates it; Fly.io and K8s manifests are updated best-effort without gating Done.
- **FR-015**: No extraction may alter the authentication/tenancy/persistence kernel, the incident event-store write path and its concurrency invariants, or anything billing-related; these are out of scope by directive.
- **FR-017** (US7): The observability services MUST run on a dedicated instance provisioned entirely by Terraform, keeping their existing log groups and internal-only posture (ingress only from the app instance's security group; administrative access via SSM only).
- **FR-018** (US7): The app instance MUST keep only the log shipper, pushing over the private network; its services' telemetry export and the alerting webhook MUST use, respectively, the dedicated instance's private address and the canonical public `api.` origin.
- **FR-016**: The remote-connector surface MUST NOT be extracted in this feature; the roadmap MUST record its activation trigger (sustained real production traffic on the enabled surface) and keep its module boundary extraction-clean.

### Key Entities

- **Investigation run job**: a queued unit of work representing one diagnosis run for one incident; carries incident identity, tenant scope, and run parameters; has states pending, running, concluded, timed out, failed-redeliverable.
- **Inbound alert envelope**: a durably queued, authenticity-verified webhook delivery; carries provider identity, raw payload, receipt time, and verification outcome; consumed exactly-once in effect (at-least-once in delivery).
- **Realtime session**: an authenticated, tenant-scoped, long-lived connection between a member and a war room, terminated on the gateway service and fed by cross-instance event fan-out.
- **Background job execution**: one cluster-wide occurrence of a named scheduled job or relay pass, with a lease/ownership record that guarantees single execution and expiry on holder failure.
- **Upload grant**: a short-lived, single-use authorization to place exactly one object into storage under a tenant/incident-scoped key, issued only after policy checks.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An investigation started before a platform API restart concludes normally, with a complete timeline, in 100% of test runs; today's expected result is 0%.
- **SC-002**: With investigations running at N-times normal concurrency, human-facing API latency stays within its normal operating band (no cross-degradation), where today the same load measurably degrades it.
- **SC-003**: Alerts delivered during a full 5-minute platform API outage open their incidents within 2 minutes of recovery, with zero alerts lost, across all supported providers.
- **SC-004**: Routine platform API deploys cause zero realtime disconnections (measured over a week of normal deploy cadence), versus 100% of open connections dropped per deploy today.
- **SC-005**: Doubling API replica count produces no increase in background job executions per tick (relay passes and sweep bodies each execute once cluster-wide).
- **SC-006**: A maximum-size artifact upload causes no measurable change in API process memory or in concurrent request latency.
- **SC-007**: Every newly created service is deployed, routed, health-checked, and observable in both gating environments (AWS dev + local) on the day its story completes (no service exists without a verified route).
- **SC-008**: Each extraction can be disabled by a single configuration change, restoring today's in-process behavior, verified by rollback drill.

## Assumptions

- The existing durable message bus (already part of the platform's event backbone) and the existing cache/pub-sub layer are available in every deployment environment and are the only queueing/fan-out mechanisms used; this roadmap adds no new infrastructure component classes (constitution: buy/adopt over build).
- The existing separate worker app is the accepted precedent for the "queue-consuming worker" service shape, and the deploy paths (compose-on-VM and the Fly/Vercel path) can each host additional service processes.
- Each user story is an independently shippable slice, and per Clarifications this branch implements US1 through US5 itself (US6 deferred); story order remains the delivery order within the branch, so a partial merge still lands the highest-priority slices intact.
- Per Clarifications, exactly three new deployable apps are created: a background worker (diagnosis jobs, event relay, and sweeps behind role flags), trigger-ingest, and realtime-gateway. US5 adds no app.
- Rollout kill switches follow the house convention: default-off, absence-is-off, and "route does not exist" is preferred over runtime refusal for public surfaces.
- The investigation engine itself (models, tools, timeout semantics) is unchanged; only where it executes changes.
- Client behavior for realtime reconnect and upload flows may need updates, and those updates ship within the same story as their server-side change.
- Out of scope permanently for this feature: the authentication/tenancy/RLS persistence kernel, the incident event-store write path and its concurrency invariants, and all billing/payment functionality (standing operator directive).

## Marked extraction areas (scoping appendix)

This appendix pins each story to the code it extracts. It is deliberately concrete: the feature is a decomposition roadmap, and its scope is defined by these seams. Planning artifacts own the how; this list only marks the what.

| Story | Area extracted | Current location |
|-------|----------------|------------------|
| US1 | Diagnosis Agent run loop and its live-data ports | `apps/core-api/src/diagnosis/` (service, live-data, esm-loader, run-deadline), engine in `libs/diagnosis-agent` |
| US2 | Public webhook intake (PagerDuty, Opsgenie, GitHub, Alertmanager) and self-monitoring SNS intake | `apps/core-api/src/triggers/`, `apps/core-api/src/selfmon/`, route-scoped body caps in `apps/core-api/src/main.ts` |
| US3 | Socket.IO realtime namespace and its cross-instance fan-out attachment | `apps/core-api/src/realtime/` (gateway, publisher, Redis adapter), session verification in `libs/auth` |
| US4 | Event-relay tick and the nine scheduled sweeps | `libs/events/src/outbox-relay.worker.ts`; sweep services under `apps/core-api/src/` (slo, voice, oncall x2, selfmon, mcp-gateway, tenant-idp x2, edge) |
| US5 | Artifact and voice-audio byte intake | `apps/core-api/src/artifacts/`, `apps/core-api/src/voice/` recording path, object store via `apps/core-api/src/object-store/` |
| US6 | Remote-connector surface (deferred; trigger recorded, no extraction) | `apps/core-api/src/mcp-gateway/` |
