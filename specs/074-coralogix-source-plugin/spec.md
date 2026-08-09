# Feature Specification: Coralogix Source Plugin

**Feature Branch**: `074-coralogix-source-plugin`
**Created**: 2026-08-09
**Status**: Draft
**Input**: User description: "Story #277 (epic #275, landfalls-ai/landfall): Coralogix source plugin — make the one provider that claims `telemetry` readable. An investigator in an organization whose logs live in Coralogix wants the diagnosis agent to discover and query Coralogix data during an incident, so connecting Coralogix buys something beyond a green tick on the integrations page. Implement the read-only SourcePlugin port alongside cloudwatch/datadog, raw passthrough only (no cross-provider normalization), discovery-before-query operations, reuse the stored apiKey+domain connection with no new field, per-tenant credential isolation and fail-closed ambiguity inherited from feature 046 with no bespoke wiring, and after this ships story #276's derived-subset regression test must pass with Coralogix on the readable side."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Investigator queries Coralogix during a live incident (Priority: P1)

An organization has connected Coralogix as its logging backend (feature 018's integrations wizard, already shipped). During an incident, the diagnosis agent investigating the war room needs to look at that organization's actual Coralogix logs — the same way it already can for an organization on CloudWatch or Datadog. Today it cannot: Coralogix is invisible to the read path entirely. This story makes Coralogix a first-class, queryable telemetry source.

**Why this priority**: This is the entire point of the epic and the reason Coralogix exists as a configurable integration at all — without this, connecting Coralogix is pure decoration. It's the story that converts a stored credential into something the investigator actually uses.

**Independent Test**: Can be fully tested by configuring Coralogix for an organization with no other telemetry source configured, then confirming the agent's available-sources listing includes `coralogix`, and that a query against it returns Coralogix's real (or realistically simulated) response data — no other story needs to exist first.

**Acceptance Scenarios**:

1. **Given** an organization has configured and verified Coralogix and nothing else, **When** the diagnosis agent asks what telemetry sources are available, **Then** `coralogix` is offered and no other telemetry source is.
2. **Given** `coralogix` is available, **When** the agent runs a discovery read against it, **Then** it receives Coralogix's own data back, unmodified, describing what exists to query (not a fixed, hardcoded catalog).
3. **Given** the agent has identified something to look at, **When** it runs a query read against `coralogix`, **Then** it receives Coralogix's raw response back inside the standard provenance envelope (source/operation/params/fetchedAt), with the payload itself untouched.
4. **Given** two different organizations have each configured Coralogix with their own separate API key, **When** each investigates independently, **Then** each organization's queries reach Coralogix using only that organization's own credential — never the other's.

---

### User Story 2 - A broken or unreachable Coralogix connection never breaks the investigation (Priority: P2)

Coralogix might be temporarily unreachable, or an organization's stored key might have expired, during exactly the moment an investigator needs it most. The investigation as a whole must keep working using whatever other sources are available, and the Coralogix failure itself must be visible rather than silently reported as "no data."

**Why this priority**: Without this, a single flaky external dependency could make the whole read path look broken, or — worse — silently report nothing when there was actually a real answer being missed. This is a safety property layered on top of User Story 1, not an independent feature, hence P2.

**Independent Test**: Can be fully tested by pointing a configured Coralogix connection at an unreachable or credential-rejecting endpoint and confirming the resulting read is marked as failed-with-reason rather than empty-and-healthy, and that a broader read spanning multiple sources still returns the other sources' data.

**Acceptance Scenarios**:

1. **Given** Coralogix is configured but currently unreachable (network failure) or rejects the credential (401), **When** the agent reads from it, **Then** the result is marked as a failure with a reason, never as an empty-but-successful result.
2. **Given** an organization has both Coralogix (failing) and another source (healthy) configured, **When** the agent reads across all configured sources, **Then** the healthy source's data is still returned in full — the Coralogix failure does not block or corrupt the rest of the read.

---

### Edge Cases

- What happens when an organization has configured Coralogix but the agent asks for a source that doesn't exist for them (e.g. `cloudwatch` when only Coralogix is configured)? That source is simply not offered — consistent with how every other source already behaves for an organization that hasn't connected it (feature 046).
- What happens to data shape? A log-shaped Coralogix response must never be mistaken for a numeric metric series by anything downstream that classifies raw payloads — the plugin must hand back exactly what Coralogix returned, with nothing added, renamed, or restructured that would obscure its real shape.
- What happens when an organization re-enters or rotates their Coralogix key? The existing per-tenant credential cache/TTL behavior (already governing every other source) applies unchanged — this story adds no separate caching or rotation logic for Coralogix specifically.
- What happens if Coralogix's query surface returns more data than is useful (e.g. an unbounded time range)? Bounding/limiting is a parameter the caller (the agent) supplies on each read, the same way it already does for the existing CloudWatch and Datadog plugins — this story does not invent a different convention.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST offer `coralogix` as an available, queryable telemetry source to any organization that has configured and verified a Coralogix connection.
- **FR-002**: The system MUST NOT offer `coralogix` to an organization that has not configured it — consistent with how every other source's availability already works.
- **FR-003**: A read against `coralogix` MUST return Coralogix's own response data completely unmodified — no cross-provider reshaping, renaming, or normalization of any kind.
- **FR-004**: The system MUST expose at least one discovery-oriented read (surfacing what exists to query, derived from the organization's own live Coralogix data) distinct from at least one query-oriented read (fetching the data itself) — mirroring the existing discovery/query separation already present for the CloudWatch source.
- **FR-005**: Every `coralogix` read, discovery or query, MUST be wrapped in the platform's standard provenance envelope, carrying which source served it, what operation was requested, what parameters were used, and when it completed.
- **FR-006**: The system MUST reuse the Coralogix connection an organization already entered through the existing integrations wizard (API key + region domain) — an operator MUST NOT be asked to re-enter or separately configure anything for the agent to gain read access.
- **FR-007**: `coralogix` reads MUST be read-only — no operation exposed for this source may create, modify, or delete anything in the organization's Coralogix account.
- **FR-008**: When a `coralogix` read fails (unreachable, rejected credential, malformed response), the system MUST report it as a failure carrying a reason, and MUST NOT report it as an empty-but-successful result.
- **FR-009**: A failure reading `coralogix` MUST NOT prevent or corrupt reads from any other source configured for the same organization in the same broader investigation.
- **FR-010**: Two organizations with separate Coralogix connections MUST each have their reads reach Coralogix using only their own credential — never the other organization's, and never a shared/global credential.
- **FR-011**: The per-tenant credential resolution, caching behavior, and ambiguous-connection refusal already governing every other telemetry source MUST apply to `coralogix` identically, with no source-specific reimplementation of that logic.
- **FR-012**: After this feature ships, the standing check (introduced by the sibling story that made the readability gap visible) asserting every telemetry-capable provider has a working read source MUST pass for `coralogix` specifically.

### Key Entities

- **Coralogix source**: The new queryable telemetry source this feature adds — backed by the organization's existing stored Coralogix connection (API key + region domain), exposing discovery and query reads, read-only.
- **Discovery read**: A read that surfaces what data currently exists in an organization's Coralogix account (e.g. what applications/subsystems have recent activity) so the investigator can decide what to query next, rather than working from a fixed, hardcoded list.
- **Query read**: A read that fetches actual Coralogix data (logs) matching investigator-supplied criteria, returned exactly as Coralogix returned it.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An organization with only Coralogix configured can have the agent successfully discover and query real data from it, with zero additional configuration beyond what the existing integrations wizard already collects.
- **SC-002**: 100% of `coralogix` reads (discovery and query) return the provider's payload completely unmodified, verified against feature 013's existing raw-passthrough guarantee.
- **SC-003**: A failing or unreachable Coralogix connection is reported as a failure-with-reason in 100% of cases — never as a false-empty success — and never blocks a concurrent read of another configured source.
- **SC-004**: Two organizations with distinct Coralogix credentials never have their reads cross — each request reaches Coralogix authenticated as that organization and no other, verified at the point the outbound request is made.
- **SC-005**: The sibling story's standing regression check (every telemetry-capable provider has a working read source) passes for Coralogix after this feature ships, having failed for it before.

## Assumptions

- Coralogix's own query surface (DataPrime/Lucene) has no separate, dedicated "list what exists" endpoint distinct from its data-query endpoint — discovery in this feature means querying Coralogix's own data (e.g. recent activity) to surface what's there, not a fabricated metadata catalog. This mirrors AWS's `ListMetrics`/`DescribeLogGroups` in spirit (find out what exists before asking for values) but not in mechanism, since Coralogix does not offer an equivalent dedicated endpoint.
- This feature covers logs only (Coralogix's primary data type and the one the existing wizard/verify() targets) — metrics or traces via Coralogix, if the provider exposes them separately, are out of scope for this increment.
- No new database column, migration, or credential field is introduced — this story is purely a new read-only source plugin plus the small amount of existing per-tenant wiring (the source-to-integration mapping) every other source already goes through.
- Consistent with feature 013's existing precedent, this feature does not add pagination, rate-limiting, or result-size-capping behavior beyond what the caller already controls via read parameters — that is an existing, source-agnostic concern, not something this story introduces per-source.
