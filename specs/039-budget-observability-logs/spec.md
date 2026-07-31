# Feature Specification: Budget-Conscious Observability — Centralized Log Collection

**Feature Branch**: `039-budget-observability-logs`
**Created**: 2026-07-31
**Status**: Draft
**Input**: User description: "I would like to add at least log collection so we can understand the problems in our application, but we are under strict budget, so I would like to understand what is the cheapest or maybe free architecture that will still be able to provide us with log monitoring. I would also like to collect metrics, but that will probably cost more. Basically, I want to create an observability stack that is in line with our budget." Follow-up decision: log collection is built on AWS-native CloudWatch Logs (zero new infrastructure to run, always-free tier: 5GB ingest + 5GB storage/month), staying inside the existing free-tier-only budget constraint (no new recurring spend beyond 035's $200 one-time AWS eval budget). Metrics collection is explicitly acknowledged by the requester as more expensive and is treated as a deferred follow-on, not part of this feature.

## User Scenarios & Testing *(mandatory)*

Landfall's AWS deployment (035) runs every service for an environment as containers on a single EC2 instance, with **no SSH access** (Systems Manager Session Manager only) and no log shipping today — each service's structured JSON logs (`libs/observability`'s `StructuredLogger`, already emitting `level`/`message`/`context`/`timestamp`/`traceId`/`spanId`) simply go to the container's stdout/stderr and are lost the moment the container recycles or the instance is inspected. When something goes wrong, there is currently no way to search across services or time without opening an SSM session and reading raw container output by hand. This feature adds centralized, searchable log collection across both the `dev` and `prod` environments, chosen specifically to fit inside the platform's existing strict budget — using the cheapest architecture that still delivers real diagnostic value, with metrics collection deliberately deferred as a costed future step rather than bundled in here.

### User Story 1 - Search and diagnose problems across services without host access (Priority: P1)

As an engineer investigating a problem, I want to search and filter logs from all of an environment's services in one place, by time range, service, and severity — without opening an SSM session and reading raw container output — so I can diagnose issues quickly and safely.

**Why this priority**: This is the entire point of the feature — without centralized, searchable logs, "log collection" is not actually usable for diagnosis, which is the stated goal.

**Independent Test**: Trigger a handful of log lines of varying severity across two or more services in an environment, then confirm they can be found, filtered by service and severity, and viewed in time order from a single place without host access.

**Acceptance Scenarios**:

1. **Given** a service emits a structured log line, **When** a few minutes pass, **Then** that log line is retrievable from the centralized log store, with its original fields (level, message, context, timestamp, and trace/span id when present) intact.
2. **Given** an engineer is investigating an incident, **When** they filter by a time window and severity (e.g. error/fatal), **Then** they see only matching log lines across all services in that environment, ordered by time.
3. **Given** an engineer wants to correlate a log line with a distributed trace, **When** the log line carries a trace id, **Then** that trace id remains searchable/filterable in the centralized store.
4. **Given** an engineer has no SSH/SSM access configured, **When** they need to review logs, **Then** they can still do so entirely through the centralized log store.

---

### User Story 2 - Log collection stays inside the existing budget under normal operation (Priority: P1)

As the person accountable for the platform's budget, I want log collection to run at effectively zero additional recurring cost under normal traffic, and to be visibly guarded against a runaway spike (e.g. a crash loop spamming logs) silently producing an unexpected bill — so adding observability doesn't quietly break the budget commitment already made in 035.

**Why this priority**: The requester explicitly framed this as budget-first ("strict budget... cheapest or maybe free architecture"); a log stack that works but blows the budget fails the actual requirement.

**Independent Test**: Review the chosen architecture's cost model against expected log volume, confirm it fits the always-free allowance under normal operation, and confirm there is a way to notice (not just discover after the fact) if volume trends toward exceeding it.

**Acceptance Scenarios**:

1. **Given** normal application traffic in an environment, **When** a full month of logs accumulate, **Then** total log ingestion and storage stays within the chosen architecture's free allowance.
2. **Given** a service enters a crash loop or otherwise emits logs far above its normal rate, **When** volume climbs, **Then** there is a way to detect this before it results in a surprise charge (e.g. a retention cap and/or a volume signal tied to the platform's existing budget monitoring from 035).
3. **Given** the existing $200 one-time AWS evaluation budget and its Budget Action auto-stop (035), **When** log collection is added, **Then** it introduces no new recurring line item that could undermine that budget's intent.

---

### Edge Cases

- What happens when log volume from a genuine incident (lots of error logging exactly when you need it most) is itself what pushes toward the free-tier ceiling? The system should not silently drop or throttle logs during exactly the moment they matter most; retention/volume management should bias toward keeping *recent* diagnostic data available even if older data ages out sooner.
- What happens if a service accidentally logs sensitive data (secrets, tokens, PII)? Log collection does not introduce a new trust boundary (data stays within the same AWS account/region the application already runs in), but this is not a license to log secrets — that risk is pre-existing and out of scope for this feature to fix.
- What happens to logs from a container that crashes and is destroyed before collection catches up? Best-effort delivery is acceptable; guaranteed zero-loss log delivery is not a requirement given the budget constraint.
- What happens when the free-tier ceiling is reached mid-month? The system should degrade gracefully (e.g. oldest data ages out per retention policy) rather than causing an application-affecting failure.
- How is `dev` distinguished from `prod` in the centralized log store? Logs must remain clearly attributable to their originating environment so an engineer never confuses the two while diagnosing.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST collect stdout/stderr logs from every containerized service running in an environment (both `dev` and `prod`, per 035) into a centralized, searchable log store.
- **FR-002**: Collected logs MUST preserve the structured fields already emitted today (level, message, context, timestamp, trace id, span id) rather than flattening them to unstructured text.
- **FR-003**: An engineer MUST be able to search and filter collected logs by service, time range, and severity without direct host or container access.
- **FR-004**: Log collection MUST be architected to operate at $0 additional recurring cost under normal (non-incident) traffic volume.
- **FR-005**: System MUST provide a way to detect a log-volume spike trending toward exceeding the free allowance before it results in an unexpected charge.
- **FR-006**: Log collection MUST NOT introduce any new recurring cost commitment beyond the existing budget already established in 035 under normal operation.
- **FR-007**: Log collection MUST be applied to both the `dev` and `prod` environments independently (matching 035's environment isolation).
- **FR-008**: Logs MUST remain clearly attributable to their originating environment (`dev` vs `prod`) and service.
- **FR-009**: The architecture choice and its cost rationale MUST be documented for future maintainers (mirroring 035's research-decision convention), including what alternative approaches were considered and why they were rejected on cost grounds.
- **FR-010**: Metrics collection is explicitly OUT of scope for this feature. It is acknowledged as a valuable, higher-cost follow-on and MUST be documented as a deferred future decision rather than implemented here.

### Key Entities

- **Log Record**: A single structured log entry (level, message, context, timestamp, optional trace/span id) as already produced by the platform's existing logger — this feature changes where it ends up, not its shape.
- **Log Group/Stream**: The per-service, per-environment destination collected logs are organized into, enabling filtering by service and environment.
- **Retention Policy**: The rule governing how long log data is kept before aging out, sized to stay within the free allowance.
- **Volume/Budget Signal**: A way of noticing that log ingestion is trending toward exceeding the free allowance, tied conceptually to 035's existing budget-monitoring approach.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An engineer can find and read the relevant log lines for a given problem, across services, without host access, in a small number of minutes rather than by manually inspecting containers.
- **SC-002**: Log collection produces no new recurring cost under normal traffic across a full month of operation.
- **SC-003**: A log-volume spike is visible before it results in an unexpected charge, not discovered only after the fact.
- **SC-004**: Every service that already emits structured logs today is covered by collection in both `dev` and `prod` — none silently excluded.
- **SC-005**: A future maintainer can read the documented rationale and understand why this specific architecture was chosen over the alternatives considered.

## Assumptions

- "Cheapest or free architecture" is interpreted as AWS-native log collection (CloudWatch Logs), since the platform's only currently-live infrastructure is the AWS path (035): this avoids standing up and operating any new service on the existing EC2 instance, and its free tier (5GB ingestion + 5GB storage per month) is an always-free allowance, not a time-limited trial.
- This feature applies to the AWS deployment path (035) specifically. The Kubernetes/Helm and Vercel+Fly.io paths have their own logging stories and are out of scope here.
- Metrics collection (the second half of the original ask) is intentionally deferred out of this spec's scope, per explicit direction that it costs more and per the decision to stay inside the free-tier-only budget for this feature; it may become its own future spec with its own budget conversation.
- Retention length is a planning-level decision, to be sized concretely against the 5GB storage ceiling during `/speckit.plan`.
- Log collection does not change the platform's trust boundary: data stays within the same AWS account/region the application already runs in under 035; this feature does not address the separate, pre-existing concern of services accidentally logging sensitive data.
