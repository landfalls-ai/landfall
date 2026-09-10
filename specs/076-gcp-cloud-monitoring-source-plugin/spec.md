# Feature Specification: GCP Cloud Monitoring Source Plugin

**Feature Branch**: `076-gcp-cloud-monitoring-source-plugin`
**Created**: 2026-08-09
**Status**: Draft
**Input**: User description: "Story #279 (epic #275, landfalls-ai/landfall): GCP Cloud Monitoring source plugin. An investigator in a GCP-hosted organization wants the diagnosis agent to read Cloud Monitoring metrics and Cloud Logging during an incident, so a connected GCP project contributes evidence instead of sitting inert behind a green tick. Implement the read-only SourcePlugin port alongside cloudwatch/datadog(/coralogix/azure), raw passthrough only (no cross-provider normalization), discovery-before-query operations, reuse the stored service-account JSON key connection with no new field, per-tenant credential isolation and fail-closed ambiguity inherited from feature 046 with no bespoke wiring, and GCP gains the `telemetry` capability only once genuinely readable, so story #276's derived-subset regression test passes for GCP too."

## Clarifications

### Session 2026-09-11 (re-verified against current `dev`, post `pluggable-core` + epic #627)

- Q: Sibling story #276 ("a telemetry integration with no readable source must not present as
  usable") is cited by FR-016/US3 as the standing regression test this feature must pass. Live
  check: `gh issue view 276` shows it is still **open, 0/12 sub-issues complete** — no such
  cross-provider regression test exists in the codebase today. Should this feature's own
  acceptance criteria hard-block on #276 landing first? → A: No, for the identical reason sibling
  story #278 (Azure) reached the same answer. FR-016 is reworded below to require this feature's
  **own, self-contained** assertion (GCP's declared capability set matches whether `gcp` has a
  registered, working `SourcePluginFactory`) — checkable today, with zero dependency on #276's
  cross-provider generalization. When #276 ships, its derived-subset test trivially subsumes this
  one.
- Q: The credential-proxy mechanism this spec's Design constraints and research.md name
  (`SOURCE_TO_INTEGRATION` gains an entry, `TenantCredentialResolver.buildRegistry` gains a
  `gcp` branch) was rewritten wholesale by `specs/20260906-202137-pluggable-core` (merged before
  this re-verification): every source is now a `SourcePluginFactory`
  (`libs/signals/src/plugins/factory.ts`), and `SOURCE_TO_INTEGRATION` is *derived* from the
  registered factories. Does this change any functional requirement, or only the plan-level
  mechanism? → A: Only the mechanism (identical reasoning to sibling story #278's equivalent
  answer). No FR text changes; `research.md`/`plan.md`/`data-model.md` are rewritten to target the
  current factory-registry mechanism instead of a resolver `if`-branch.
- Q: `OperationDescriptor.kind` is now mandatory (closed vocabulary `'metrics'|'logs'|'changes'|'chat'`,
  `libs/signals/src/model/raw.ts`), and canonical capability objects
  (`MetricsCapability`/`LogsCapability`, `libs/signals/src/plugins/kinds.ts`) let a plugin expose
  `toSeries`/`toEntries` shape adapters the dashboard host now prefers over the
  demoted-to-fallback `classifyRaw` structural sniffer. Should `GcpMonitoringPlugin` implement
  these, or rely on `classifyRaw` alone (the original R4 plan)? → A: Implement them.
  `GcpMonitoringPlugin implements MetricsSource, LogsSource` (mirroring `CloudWatchPlugin`), with a
  `toSeries` adapter for Cloud Monitoring's `timeSeries[].points[]` and a `toEntries` adapter for
  Cloud Logging's `entries[]`, plus a `static readonly WINDOWS` table registered via
  `registerWindows('gcp', ...)`. The original R4 `classifyRaw` branches are kept as a defensive
  fallback, no longer the primary mechanism. `libs/signals/test/kinds.spec.ts`'s
  `PLUGINS`/`EXPECTED_KINDS` maps must gain a `gcp: ['metrics', 'logs']` entry as an explicit task.
- Q: The spec's own Assumptions section states "Cloud Logging has no equivalent dedicated
  'list what's queryable' endpoint" — but `LogsCapability.streams()` is a REQUIRED method on any
  `LogsSource` plugin (`kinds.ts`), which this spec did not need to satisfy when it was written.
  Re-checked against Google's own Cloud Logging API v2 reference: is there in fact such an
  endpoint? → A: Yes — `GET https://logging.googleapis.com/v2/{parent}/logs` ("ListLogs": "Lists
  the logs in projects, organizations, folders, or billing accounts. Only logs that have entries
  are listed.") is a real, documented Cloud Logging endpoint under the same bearer token
  `queryLogs`/`queryMetrics` already use. The Assumption is corrected below and a fourth
  operation, `discoverLogs` (`kind: 'logs'`, `canonical: 'streams'`), is added rather than left
  unimplementable.
- Q: A **mandatory senior design review** (2026-09-11, second pass) found this spec's/research.md's
  claim that the existing `cloud-platform.read-only` scope "covers both Cloud Monitoring and Cloud
  Logging reads" was **factually wrong for Monitoring** — Google's own per-method OAuth
  authorization tables list only `cloud-platform`, `monitoring`, or `monitoring.read` as accepted
  scopes for `projects.timeSeries.list`/`projects.metricDescriptors.list`; `cloud-platform.read-only`
  is not among them. Left uncorrected, this would 403 this feature's own headline capability
  (metrics reads, FR-005/SC-001) on every real GCP project. How is this fixed? → A: Since the
  factory mints its own token independently of `verify()`'s, this is a one-line, zero-wizard-change
  fix: request `https://www.googleapis.com/auth/monitoring.read
  https://www.googleapis.com/auth/logging.read` (space-delimited) instead of
  `cloud-platform.read-only`. The Assumption below and FR-005/FR-007 are corrected accordingly, and
  a comment is added at both scope constants (`libs/integrations/src/gcp-adapter.ts` and this
  feature's factory) cross-referencing the other, since the two now genuinely diverge (research.md
  R5/S6). The plugin's own `sourceId` is also corrected to `'gcp-monitoring'` (not the bare `'gcp'`
  integration namespace) — see research.md R0/S1.
- Q: The same review found this feature (like sibling story #278) shipped none of the four
  mandatory Integration Definition-of-Done items (constitution v1.2.0/v1.3.0) as explicit FRs. →
  A: Add FR-017 through FR-020 below, following epic #627's shipped template for all four items.

### User Story 1 - Investigator queries Cloud Monitoring and Cloud Logging during a live incident (Priority: P1)

An organization has connected GCP as a cloud integration (feature 018i's integrations wizard, already shipped — a pasted service-account JSON key, verified today only against Cloud Resource Manager). During an incident, the diagnosis agent investigating the war room needs to look at that organization's actual Cloud Monitoring metrics and Cloud Logging entries — the same way it already can for an organization on CloudWatch or Datadog. Today it cannot: GCP is configurable and shows a green health check, but the read path never reaches it. This story makes Cloud Monitoring and Cloud Logging first-class, queryable telemetry sources.

**Why this priority**: This is the entire point of the epic and the reason a GCP connection exists at all beyond satisfying the integrations page — without this, connecting GCP is pure decoration. It converts a stored, already-verified credential into something the investigator actually uses.

**Independent Test**: Can be fully tested by configuring GCP for an organization with no other telemetry source configured, then confirming the agent's available-sources listing includes `gcp`, and that a query against it returns real (or realistically simulated) Cloud Monitoring/Cloud Logging response data — no other story needs to exist first.

**Acceptance Scenarios**:

1. **Given** an organization has configured and verified GCP and nothing else, **When** the diagnosis agent asks what telemetry sources are available, **Then** `gcp` is offered and no other telemetry source is.
2. **Given** `gcp` is available, **When** the agent runs a discovery read against it, **Then** it receives Google's own data back, unmodified, describing what exists to query (e.g. which metric types have recent data) — not a fixed, hardcoded catalog.
3. **Given** the agent has identified something to look at, **When** it runs a query read for Cloud Monitoring metrics, **Then** it receives Cloud Monitoring's raw `timeSeries` response back inside the standard provenance envelope (source/operation/params/fetchedAt), with the payload itself untouched.
4. **Given** the agent has identified something to look at, **When** it runs a query read for Cloud Logging, **Then** it receives Cloud Logging's raw log-entries response back inside the same provenance envelope, kept distinct in shape from a metrics response.
5. **Given** two different organizations have each configured GCP with their own separate service account, **When** each investigates independently, **Then** each organization's queries reach Google using only that organization's own service-account identity — never the other's.

---

### User Story 2 - A broken or unreachable GCP connection never breaks the investigation (Priority: P2)

A service-account JWT-bearer token exchange might fail, a pasted key might have been revoked or belong to a deleted service account, or Cloud Monitoring/Cloud Logging might be temporarily unreachable, at exactly the moment an investigator needs it most. The investigation as a whole must keep working using whatever other sources are available, and the GCP failure itself must be visible rather than silently reported as "no data."

**Why this priority**: Without this, a single flaky external dependency could make the whole read path look broken, or — worse — silently report nothing when there was actually a real answer being missed. This is a safety property layered on top of User Story 1, not an independent feature, hence P2.

**Independent Test**: Can be fully tested by pointing a configured GCP connection at a revoked/rejected service account or an unreachable endpoint and confirming the resulting read is marked as failed-with-reason rather than empty-and-healthy, and that a broader read spanning multiple sources still returns the other sources' data.

**Acceptance Scenarios**:

1. **Given** GCP is configured but the JWT-bearer token exchange fails (revoked/rejected service account) or Cloud Monitoring/Cloud Logging rejects the resulting token or is unreachable, **When** the agent reads from it, **Then** the result is marked as a failure with a reason, never as an empty-but-successful result.
2. **Given** an organization has both GCP (failing) and another source (healthy) configured, **When** the agent reads across all configured sources, **Then** the healthy source's data is still returned in full — the GCP failure does not block or corrupt the rest of the read.

---

### User Story 3 - GCP's advertised capability matches what it can actually do (Priority: P3)

Today GCP's integration adapter advertises `capabilities = ['cloud']` while AWS, which is genuinely readable, advertises `['telemetry', 'cloud']`. Sibling story #276 adds a standing regression test asserting that every provider claiming `telemetry` is actually readable, and (by the same logic) that GCP not yet claiming it is consistent with it not yet being readable. Once this story ships a working GCP read path, GCP's advertised capability must be updated to match — closing the asymmetry honestly rather than leaving a readable-but-unadvertised source or (worse) advertising `telemetry` before the read path exists.

**Why this priority**: This is a small, mechanical correction with no independent user value of its own — it only matters once User Story 1 exists, hence P3. It is what makes the capability declaration trustworthy rather than aspirational.

**Independent Test**: Can be verified by asserting `GcpIntegrationAdapter.capabilities` includes `telemetry` only after the read path lands, and that sibling story #276's derived-subset check passes for GCP once this story is complete.

**Acceptance Scenarios**:

1. **Given** this story's read path has landed, **When** the GCP adapter's declared capabilities are inspected, **Then** they include `telemetry` alongside `cloud`.
2. **Given** GCP now declares `telemetry`, **When** story #276's standing regression test runs, **Then** it passes for GCP (GCP is both claimed-readable and actually-readable).

---

### Edge Cases

- What happens when an organization has configured GCP but the agent asks for a source that doesn't exist for them (e.g. `cloudwatch` when only GCP is configured)? That source is simply not offered — consistent with how every other source already behaves for an organization that hasn't connected it (feature 046).
- What happens to data shape? A Cloud Logging (log-entry-shaped) response must never be mistaken for a Cloud Monitoring metric (`timeSeries`-shaped) response by anything downstream that classifies raw payloads — the plugin must hand back exactly what Google returned, with nothing added, renamed, or restructured that would obscure its real shape.
- What happens when an organization's pasted service-account key is rotated (a new JSON key replaces the old one)? The existing per-tenant credential cache/TTL behavior (already governing every other source, including AWS's short-lived-credential case) applies unchanged — this story adds no separate caching or rotation logic for GCP specifically.
- What happens if a query targets a GCP project the service account has no viewer role on? Google's own 401/403 response is surfaced as a failure-with-reason (the same class of outcome as User Story 2), not silently swallowed or retried against a different project.
- What happens if a discovery or query read spans an unbounded time range or metric/log set? Bounding/limiting is a parameter the caller (the agent) supplies on each read, the same way it already does for the existing CloudWatch and Datadog plugins — this story does not invent a different convention.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST offer `gcp` as an available, queryable telemetry source to any organization that has configured and verified a GCP connection.
- **FR-002**: The system MUST NOT offer `gcp` to an organization that has not configured it — consistent with how every other source's availability already works.
- **FR-003**: A read against `gcp` MUST return Cloud Monitoring's or Cloud Logging's own response data completely unmodified — no cross-provider reshaping, renaming, or normalization of any kind.
- **FR-004**: The system MUST expose at least one discovery-oriented read (surfacing what exists to query, derived from the organization's own live GCP data) distinct from at least one query-oriented read (fetching metric or log data itself) — mirroring the existing discovery/query separation already present for the CloudWatch source.
- **FR-005**: The system MUST support querying both Cloud Monitoring metrics and Cloud Logging entries as distinct query operations, each returned in its own native shape.
- **FR-006**: Every `gcp` read, discovery or query, MUST be wrapped in the platform's standard provenance envelope, carrying which source served it, what operation was requested, what parameters were used, and when it completed.
- **FR-007**: The system MUST reuse the GCP service-account connection an organization already entered through the existing integrations wizard (the pasted JSON key) — an operator MUST NOT be asked to re-enter or separately configure anything for the agent to gain read access.
- **FR-008**: `gcp` reads MUST be read-only — no operation exposed for this source may create, modify, or delete anything in the organization's GCP project.
- **FR-009**: When a `gcp` read fails (token exchange failure, unreachable endpoint, rejected/unauthorized request, malformed response), the system MUST report it as a failure carrying a reason, and MUST NOT report it as an empty-but-successful result.
- **FR-010**: A failure reading `gcp` MUST NOT prevent or corrupt reads from any other source configured for the same organization in the same broader investigation.
- **FR-011**: Two organizations with separate GCP connections MUST each have their reads reach Google using only their own service-account identity — never the other organization's, and never a shared/global credential.
- **FR-012**: The per-tenant credential resolution, caching behavior (bounded by the existing 60-second TTL), and ambiguous-connection refusal already governing every other telemetry source MUST apply to `gcp` identically, with no source-specific reimplementation of that logic.
- **FR-013**: The GCP service-account JWT-bearer token exchange (the same signing + exchange `verify()` already performs) MUST happen during credential resolution (bounded by the same 60-second cache), not on every individual read.
- **FR-014**: No plaintext GCP credential (the service-account private key or the exchanged bearer token) MUST be written to the shared cache (Redis) — only kept in process memory for the resolution's cached duration, matching the existing AWS/Datadog/Azure precedent.
- **FR-015**: The `GcpIntegrationAdapter`'s declared capabilities MUST include `telemetry` once (and only once) this feature's read path is in place — GCP MUST NOT advertise `telemetry` before it is genuinely readable.
- **FR-016**: After this feature ships, a check asserting `gcp`'s advertised `telemetry` capability and its actual readability agree MUST pass — this feature's own self-contained assertion (2026-09-11 clarification: story #276's cross-provider standing check is not yet shipped, so this feature does not block on it; when #276 lands, its derived-subset test subsumes this one for `gcp` automatically).
- **FR-017** (Integration DoD, constitution v1.2.0/v1.3.0): The public docs-site guide for GCP (`apps/docs/src/pages/integrations/Gcp.tsx`) MUST be updated to name the IAM roles the service account needs for telemetry reads (`roles/monitoring.viewer` and `roles/logging.viewer`) — a service account that already passes today's `verify()` health check (Resource Manager viewer access) is not guaranteed to already have these, and would otherwise 403 on the new reads with no way for the operator to self-diagnose why.
- **FR-018** (Integration DoD): Once registered, `gcp-monitoring` MUST reach the investigator agent through the existing dynamic discovery mechanism (`get_signal_catalog`/`query_signals`) with zero agent-side special-casing.
- **FR-019** (Integration DoD): Incident-triggering from GCP's own alert signal (e.g. a Cloud Monitoring notification channel webhook) is explicitly OUT OF SCOPE for this feature and MUST be recorded as a re-derived deferral with a filed follow-up issue (referenced in this feature's PR) — never silent omission. Filed: [#2211](https://github.com/landfalls-ai/landfall/issues/2211).
- **FR-020** (Integration DoD): The docs site's single "Integrations Architecture" page (`apps/docs/src/pages/architecture/Integrations.tsx`) MUST be updated to describe GCP's new telemetry-read capability, replacing its current cloud-config/verify-only description.

### Key Entities

- **GCP source**: The new queryable telemetry source this feature adds — backed by the organization's existing stored GCP service-account connection (a JSON key containing `client_email`/`private_key`/`project_id`), exposing discovery and query reads, read-only.
- **Discovery read**: A read that surfaces what data currently exists in an organization's GCP project (e.g. which metric types have recent data points) so the investigator can decide what to query next, rather than working from a fixed, hardcoded list.
- **Metrics query read**: A read that fetches Cloud Monitoring `timeSeries` data matching investigator-supplied criteria, returned exactly as Cloud Monitoring returned it.
- **Log query read**: A read that fetches Cloud Logging log-entry data matching investigator-supplied criteria, returned exactly as Cloud Logging returned it, and kept structurally distinct from a metrics response.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An organization with only GCP configured can have the agent successfully discover and query real Cloud Monitoring metrics and Cloud Logging data, with zero additional configuration beyond what the existing integrations wizard already collects.
- **SC-002**: 100% of `gcp` reads (discovery and query, metrics and logs) return the provider's payload completely unmodified, verified against feature 013's existing raw-passthrough guarantee.
- **SC-003**: A failing or unreachable GCP connection is reported as a failure-with-reason in 100% of cases — never as a false-empty success — and never blocks a concurrent read of another configured source.
- **SC-004**: Two organizations with distinct GCP service accounts never have their reads cross — each request reaches Google authenticated as that organization's own service account and no other, verified at the point the outbound request is made.
- **SC-005**: A Cloud Logging payload is never classified as a numeric metric series by the platform's raw-payload classifier — always kept structurally distinct from a Cloud Monitoring metrics payload.
- **SC-006**: Sibling story #276's standing regression check (every telemetry-capable provider has a working read source) passes for GCP after this feature ships, having failed for it before.

## Assumptions

- **Resolved 2026-09-11 (senior design review M2)**: the original assumption that `verify()`'s `cloud-platform.read-only` scope "covers both Cloud Monitoring and Cloud Logging" was checked against Google's actual per-method OAuth authorization tables and found FALSE for Monitoring (`projects.timeSeries.list`/`projects.metricDescriptors.list` require `cloud-platform`, `monitoring`, or `monitoring.read` — not `cloud-platform.read-only`; the Logging half of the original claim was correct). This feature's factory therefore mints its own token with its own scope pair, `https://www.googleapis.com/auth/monitoring.read` + `https://www.googleapis.com/auth/logging.read`, independent of `verify()`'s scope — still no new wizard field (FR-007, feature 046 FR-009's no-re-entry standard): the operator still pastes only the one JSON key, and the scope requested is a factory-internal implementation detail. The two scopes are recorded as deliberately divergent (research.md R5/S6), not a bug.
- The GCP project to query is the one identified by `project_id` inside the organization's already-pasted service-account JSON key (the same key `verify()` already parses) — no new field is introduced to name a project separately from the service account's own key.
- "Discovery" for GCP means querying Cloud Monitoring's own `metricDescriptors` list (the direct analogue of CloudWatch's `ListMetrics`) to surface what metric types have recent data — not a fabricated metadata catalog. **Corrected 2026-09-11**: Cloud Logging DOES have a dedicated discovery endpoint — `GET https://logging.googleapis.com/v2/{parent}/logs` ("ListLogs") — surfacing the log ids with entries in the project; this feature implements it as a fourth operation (`discoverLogs`) rather than leaving logs discovery out of scope, since `LogsCapability.streams()` (the platform's canonical logs-discovery contract, which did not exist when this spec was first written) is a required method on any plugin declaring the `LogsSource` capability.
- This feature covers Cloud Monitoring metrics and Cloud Logging entries only (the two data types named in the story and epic) — Cloud Trace, Cloud Profiler, or other GCP observability surfaces are out of scope for this increment.
- No new database column, migration, or credential field is introduced — this story is purely a new read-only source plugin plus the small amount of existing per-tenant wiring (the source-to-integration mapping, and the capability-flag change in FR-015) every other source already goes through.
- Consistent with feature 013's existing precedent, this feature does not add pagination, rate-limiting, or result-size-capping behavior beyond what the caller already controls via read parameters — that is an existing, source-agnostic concern, not something this story introduces per-source.
- The organization's GCP service account is assumed to already carry (or be assigned, by the organization's own GCP administrator) whatever IAM role is needed to read Cloud Monitoring and Cloud Logging data for the project it queries — this feature does not create, request, or validate specific role bindings beyond what `verify()` already checks (general Resource Manager read access).
