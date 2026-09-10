# Feature Specification: Azure Monitor Source Plugin

**Feature Branch**: `075-azure-monitor-source-plugin`
**Created**: 2026-08-09
**Status**: Draft
**Input**: User description: "Story #278 (epic #275, landfalls-ai/landfall): Azure Monitor source plugin. An investigator in an Azure-hosted organization wants the diagnosis agent to read Azure Monitor metrics and Log Analytics during an incident, so a connected Azure account is worth as much to the investigation as a connected AWS account already is. Implement the read-only SourcePlugin port alongside cloudwatch/datadog(/coralogix), raw passthrough only (no cross-provider normalization), discovery-before-query operations, reuse the stored tenantId+clientId+clientSecret service-principal connection with no new field, per-tenant credential isolation and fail-closed ambiguity inherited from feature 046 with no bespoke wiring, and Azure gains the `telemetry` capability only once genuinely readable, so story #276's derived-subset regression test passes for Azure too."

## Clarifications

### Session 2026-09-11 (re-verified against current `dev`, post `pluggable-core` + epic #627)

- Q: Sibling story #276 ("a telemetry integration with no readable source must not present as
  usable") is cited by FR-016/US3 as the standing regression test this feature must pass. Live
  check: `gh issue view 276` shows it is still **open, 0/12 sub-issues complete** — no such
  cross-provider regression test exists in the codebase today (`grep` for
  `telemetry-readable`/`derived-subset`/"every telemetry-capable" across `apps/`+`libs/` returns
  nothing). Should this feature's own acceptance criteria hard-block on #276 landing first? →
  A: No. FR-016 is reworded below to require this feature's **own, self-contained** assertion
  (Azure's declared capability set matches whether `azure` has a registered, working
  `SourcePluginFactory` — checkable today, in this feature's own test file, with zero dependency
  on #276's cross-provider generalization). When/if #276 ships later, its derived-subset test
  will trivially subsume this one (Azure is one of the providers it iterates); this feature does
  not wait on it and is not blocked by its absence.
- Q: The credential-proxy mechanism named throughout this spec's Design constraints and
  research.md (`SOURCE_TO_INTEGRATION` gains an entry, `TenantCredentialResolver.buildRegistry`
  gains an `if (source === 'azure')` branch) was rewritten wholesale by
  `specs/20260906-202137-pluggable-core` (merged to `dev` before this re-verification): there is
  no `if (source === ...)` ladder left in `buildRegistry` at all — every source is now a
  `SourcePluginFactory` (`libs/signals/src/plugins/factory.ts`) registered in a
  `SourcePluginFactoryRegistry`, and `SOURCE_TO_INTEGRATION` is *derived* from the registered
  factories rather than hand-maintained. Does this change any FUNCTIONAL requirement in this
  spec, or only the plan-level mechanism? → A: Only the mechanism. Every FR below (offer `azure`
  once configured, raw passthrough, discovery-before-query, no re-entry, fail-closed, per-tenant
  isolation, 60s cache bound, no plaintext in Redis, capability-flag gating) is a behavioral
  contract the factory pattern satisfies identically to the old ladder — confirmed by reading
  `libs/signals/src/plugins/coralogix/factory.ts` (the shipped #277 precedent) and epic #627's
  `research.md` R2/R2a (the exact "add one more source" case, done three times over). No FR text
  changes; `research.md`/`plan.md`/`data-model.md` are rewritten to target the current mechanism.
- Q: `OperationDescriptor.kind` (`libs/signals/src/model/raw.ts`) is now a **mandatory**,
  closed-vocabulary field (`'metrics' | 'logs' | 'changes' | 'chat'`) that did not exist when this
  spec was authored, and canonical capability objects (`MetricsCapability`/`LogsCapability`,
  `libs/signals/src/plugins/kinds.ts`, implemented today only by `CloudWatchPlugin`, `DatadogPlugin`
  and the dev-only `FakeSourcePlugin`) let a plugin expose `toSeries`/`toEntries` shape adapters
  that the dashboard host prefers over the (now demoted-to-fallback) `classifyRaw` structural
  sniffer (`libs/dashboard-engine/src/widget-plan/widget-plan.ts:43`'s own comment: "the RAW
  FALLBACK classifier... a consumer... asks here only when the adapter answered nothing"). Should
  `AzureMonitorPlugin` implement these canonical capabilities, or rely on `classifyRaw` alone (the
  original R4 plan)? → A: Implement them. `AzureMonitorPlugin implements MetricsSource, LogsSource`,
  with a `toSeries` adapter for Azure Monitor's `value[].timeseries[].data` and a `toEntries`
  adapter for Log Analytics' `tables[].rows`, plus a `static readonly WINDOWS` table registered via
  `registerWindows('azure-monitor', ...)`. `classifyRaw`'s two structural branches from the
  original R4 are kept as a defensive fallback, but are no longer the primary mechanism FR-004/
  FR-005 and SC-005 are satisfied through. `libs/signals/test/kinds.spec.ts`'s `PLUGINS`/
  `EXPECTED_KINDS` maps must add an `'azure-monitor': ['metrics', 'logs']` entry as an explicit
  task, or the new plugin silently goes unchecked by that spec rather than failing it.
- Q: A **mandatory senior design review** (2026-09-11, second pass) found this spec's/research.md's
  claim that "Log Analytics' data-plane query API accepts the same ARM-scoped bearer token" was
  **factually wrong** — Entra ID tokens are audience-bound, and a token minted for
  `management.azure.com` is rejected outright (401) by `api.loganalytics.io`'s different audience.
  Left uncorrected this would have shipped a silent production auth failure on every Log Analytics
  query. How should this be fixed without adding a second stored credential or wizard field? →
  A: Drop `api.loganalytics.io` entirely. Log Analytics is queried through Azure Resource Manager's
  own proxied query route (`POST https://management.azure.com/{workspaceResourceId}/api/
  query?api-version=2017-10-01`), which accepts the SAME ARM-scoped token every other operation
  already uses — Microsoft documents this as a first-class alternative ("Query Logs using Resource
  Manager"), not a workaround. This also fixes a second finding for free: `discoverLogs` and
  `queryLogs` now share identical `subscriptionId`/`resourceGroup`/`workspaceName` addressing,
  where the original two-host design left them addressed inconsistently. See research.md R3 for
  the full mechanism; FR-003/FR-005/FR-007 and the Assumptions section below are updated to reflect
  one token, one audience, one host. The plugin's own `sourceId` is also corrected to
  `'azure-monitor'` (not the bare `'azure'` integration namespace) — see research.md R0/S1.
- Q: The same review found this feature (like sibling story #279) shipped none of the four
  mandatory Integration Definition-of-Done items (constitution v1.2.0/v1.3.0) as explicit FRs,
  required because this materially changes an externally-facing integration. What's the fix? →
  A: Add FR-017 through FR-020 below, following epic #627's shipped template for all four items.



### User Story 1 - Investigator queries Azure Monitor and Log Analytics during a live incident (Priority: P1)

An organization has connected Azure as a cloud integration (feature 018h's integrations wizard, already shipped — a service-principal `tenantId`/`clientId`/`clientSecret`, verified today only against Azure Resource Manager). During an incident, the diagnosis agent investigating the war room needs to look at that organization's actual Azure Monitor metrics and Log Analytics logs — the same way it already can for an organization on CloudWatch or Datadog. Today it cannot: Azure is configurable and shows a green health check, but the read path never reaches it. This story makes Azure Monitor and Log Analytics first-class, queryable telemetry sources.

**Why this priority**: This is the entire point of the epic and the reason an Azure connection exists at all beyond satisfying the integrations page — without this, connecting Azure is pure decoration. It converts a stored, already-verified credential into something the investigator actually uses.

**Independent Test**: Can be fully tested by configuring Azure for an organization with no other telemetry source configured, then confirming the agent's available-sources listing includes `azure`, and that a query against it returns Azure's real (or realistically simulated) metric/log response data — no other story needs to exist first.

**Acceptance Scenarios**:

1. **Given** an organization has configured and verified Azure and nothing else, **When** the diagnosis agent asks what telemetry sources are available, **Then** `azure` is offered and no other telemetry source is.
2. **Given** `azure` is available, **When** the agent runs a discovery read against it, **Then** it receives Azure's own data back, unmodified, describing what exists to query (e.g. which resources/workspaces have recent activity) — not a fixed, hardcoded catalog.
3. **Given** the agent has identified something to look at, **When** it runs a query read for Azure Monitor metrics, **Then** it receives Azure's raw metrics response back inside the standard provenance envelope (source/operation/params/fetchedAt), with the payload itself untouched.
4. **Given** the agent has identified something to look at, **When** it runs a query read for Log Analytics, **Then** it receives Azure's raw Log Analytics query response back inside the same provenance envelope, kept distinct in shape from a metrics response.
5. **Given** two different organizations have each configured Azure with their own separate service principal, **When** each investigates independently, **Then** each organization's queries reach Azure using only that organization's own service-principal token — never the other's.

---

### User Story 2 - A broken or unreachable Azure connection never breaks the investigation (Priority: P2)

An Azure service-principal token exchange might fail, a secret might have expired or been revoked, or Azure Monitor/Log Analytics might be temporarily unreachable, at exactly the moment an investigator needs it most. The investigation as a whole must keep working using whatever other sources are available, and the Azure failure itself must be visible rather than silently reported as "no data."

**Why this priority**: Without this, a single flaky external dependency could make the whole read path look broken, or — worse — silently report nothing when there was actually a real answer being missed. This is a safety property layered on top of User Story 1, not an independent feature, hence P2.

**Independent Test**: Can be fully tested by pointing a configured Azure connection at a revoked secret or an unreachable endpoint and confirming the resulting read is marked as failed-with-reason rather than empty-and-healthy, and that a broader read spanning multiple sources still returns the other sources' data.

**Acceptance Scenarios**:

1. **Given** Azure is configured but the service-principal token exchange fails (revoked/expired secret) or Azure Monitor/Log Analytics rejects the resulting token or is unreachable, **When** the agent reads from it, **Then** the result is marked as a failure with a reason, never as an empty-but-successful result.
2. **Given** an organization has both Azure (failing) and another source (healthy) configured, **When** the agent reads across all configured sources, **Then** the healthy source's data is still returned in full — the Azure failure does not block or corrupt the rest of the read.

---

### User Story 3 - Azure's advertised capability matches what it can actually do (Priority: P3)

Today Azure's integration adapter advertises `capabilities = ['cloud']` while AWS, which is genuinely readable, advertises `['telemetry', 'cloud']`. Sibling story #276 adds a standing regression test asserting that every provider claiming `telemetry` is actually readable, and (by the same logic) that Azure not yet claiming it is consistent with it not yet being readable. Once this story ships a working Azure read path, Azure's advertised capability must be updated to match — closing the asymmetry honestly rather than leaving a readable-but-unadvertised source or (worse) advertising `telemetry` before the read path exists.

**Why this priority**: This is a small, mechanical correction with no independent user value of its own — it only matters once User Story 1 exists, hence P3. It is what makes the capability declaration trustworthy rather than aspirational.

**Independent Test**: Can be verified by asserting `AzureIntegrationAdapter.capabilities` includes `telemetry` only after the read path lands, and that sibling story #276's derived-subset check passes for Azure once this story is complete.

**Acceptance Scenarios**:

1. **Given** this story's read path has landed, **When** the Azure adapter's declared capabilities are inspected, **Then** they include `telemetry` alongside `cloud`.
2. **Given** Azure now declares `telemetry`, **When** story #276's standing regression test runs, **Then** it passes for Azure (Azure is both claimed-readable and actually-readable).

---

### Edge Cases

- What happens when an organization has configured Azure but the agent asks for a source that doesn't exist for them (e.g. `cloudwatch` when only Azure is configured)? That source is simply not offered — consistent with how every other source already behaves for an organization that hasn't connected it (feature 046).
- What happens to data shape? A Log Analytics (log-row-shaped) response must never be mistaken for an Azure Monitor metric (numeric time-series) response by anything downstream that classifies raw payloads — the plugin must hand back exactly what Azure returned, with nothing added, renamed, or restructured that would obscure its real shape.
- What happens when an organization's service-principal secret is rotated? The existing per-tenant credential cache/TTL behavior (already governing every other source, including AWS's short-lived-credential case) applies unchanged — this story adds no separate caching or rotation logic for Azure specifically.
- What happens if a query targets a subscription or Log Analytics workspace the service principal has no role assignment for? Azure Resource Manager's own 401/403 response is surfaced as a failure-with-reason (the same class of outcome as User Story 2), not silently swallowed or retried against a different scope.
- What happens if a discovery or query read spans an unbounded time range or resource set? Bounding/limiting is a parameter the caller (the agent) supplies on each read, the same way it already does for the existing CloudWatch and Datadog plugins — this story does not invent a different convention.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST offer `azure` as an available, queryable telemetry source to any organization that has configured and verified an Azure connection.
- **FR-002**: The system MUST NOT offer `azure` to an organization that has not configured it — consistent with how every other source's availability already works.
- **FR-003**: A read against `azure` MUST return Azure Monitor's or Log Analytics' own response data completely unmodified — no cross-provider reshaping, renaming, or normalization of any kind.
- **FR-004**: The system MUST expose at least one discovery-oriented read (surfacing what exists to query, derived from the organization's own live Azure data) distinct from at least one query-oriented read (fetching metric or log data itself) — mirroring the existing discovery/query separation already present for the CloudWatch source.
- **FR-005**: The system MUST support querying both Azure Monitor metrics and Log Analytics logs as distinct query operations, each returned in its own native shape.
- **FR-006**: Every `azure` read, discovery or query, MUST be wrapped in the platform's standard provenance envelope, carrying which source served it, what operation was requested, what parameters were used, and when it completed.
- **FR-007**: The system MUST reuse the Azure service-principal connection an organization already entered through the existing integrations wizard (directory/tenant ID, application/client ID, client secret) — an operator MUST NOT be asked to re-enter or separately configure anything for the agent to gain read access.
- **FR-008**: `azure` reads MUST be read-only — no operation exposed for this source may create, modify, or delete anything in the organization's Azure account.
- **FR-009**: When an `azure` read fails (token exchange failure, unreachable endpoint, rejected/unauthorized request, malformed response), the system MUST report it as a failure carrying a reason, and MUST NOT report it as an empty-but-successful result.
- **FR-010**: A failure reading `azure` MUST NOT prevent or corrupt reads from any other source configured for the same organization in the same broader investigation.
- **FR-011**: Two organizations with separate Azure connections MUST each have their reads reach Azure using only their own service-principal token — never the other organization's, and never a shared/global credential.
- **FR-012**: The per-tenant credential resolution, caching behavior (bounded by the existing 60-second TTL), and ambiguous-connection refusal already governing every other telemetry source MUST apply to `azure` identically, with no source-specific reimplementation of that logic.
- **FR-013**: The Azure service-principal token exchange (the OAuth2 client-credentials leg already performed by the existing `verify()` check) MUST happen during credential resolution (bounded by the same 60-second cache), not on every individual read.
- **FR-014**: No plaintext Azure credential (client secret or the exchanged bearer token) MUST be written to the shared cache (Redis) — only kept in process memory for the resolution's cached duration, matching the existing AWS/Datadog precedent.
- **FR-015**: The `AzureIntegrationAdapter`'s declared capabilities MUST include `telemetry` once (and only once) this feature's read path is in place — Azure MUST NOT advertise `telemetry` before it is genuinely readable.
- **FR-016**: After this feature ships, a check asserting `azure`'s advertised `telemetry` capability and its actual readability agree MUST pass — this feature's own self-contained assertion (2026-09-11 clarification: story #276's cross-provider standing check is not yet shipped, so this feature does not block on it; when #276 lands, its derived-subset test subsumes this one for `azure` automatically).
- **FR-017** (Integration DoD, constitution v1.2.0/v1.3.0): The public docs-site guide for Azure (`apps/docs/src/pages/integrations/Azure.tsx`) MUST be updated to name the IAM role(s) the service principal needs for telemetry reads (`Reader` at minimum; `Monitoring Reader` + `Log Analytics Reader` recommended for least privilege) — a connection that already passes today's `verify()` health check is not guaranteed to have these, and would otherwise 403 on the new reads with no way for the operator to self-diagnose why.
- **FR-018** (Integration DoD): Once registered, `azure-monitor` MUST reach the investigator agent through the existing dynamic discovery mechanism (`get_signal_catalog`/`query_signals`) with zero agent-side special-casing — proven by this feature's own factory-registration assertion (no new agent-side code path is introduced).
- **FR-019** (Integration DoD): Incident-triggering from Azure Monitor's own alert signal (e.g. an Action Group webhook) is explicitly OUT OF SCOPE for this feature and MUST be recorded as a re-derived deferral with a filed follow-up issue (referenced in this feature's PR) — never silent omission. Filed: [#2210](https://github.com/landfalls-ai/landfall/issues/2210).
- **FR-020** (Integration DoD): The docs site's single "Integrations Architecture" page (`apps/docs/src/pages/architecture/Integrations.tsx`) MUST be updated to describe Azure's new telemetry-read capability, replacing its current cloud-config/verify-only description.

### Key Entities

- **Azure source**: The new queryable telemetry source this feature adds — backed by the organization's existing stored Azure service-principal connection (tenant ID + client ID + client secret), exposing discovery and query reads, read-only.
- **Discovery read**: A read that surfaces what data currently exists in an organization's Azure account (e.g. which subscriptions, resources, or Log Analytics workspaces have recent activity) so the investigator can decide what to query next, rather than working from a fixed, hardcoded list.
- **Metrics query read**: A read that fetches Azure Monitor metric time-series data matching investigator-supplied criteria, returned exactly as Azure Monitor returned it.
- **Log Analytics query read**: A read that fetches Log Analytics log-row data (via a KQL-style query) matching investigator-supplied criteria, returned exactly as Log Analytics returned it, and kept structurally distinct from a metrics response.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An organization with only Azure configured can have the agent successfully discover and query real Azure Monitor metrics and Log Analytics data, with zero additional configuration beyond what the existing integrations wizard already collects.
- **SC-002**: 100% of `azure` reads (discovery and query, metrics and logs) return the provider's payload completely unmodified, verified against feature 013's existing raw-passthrough guarantee.
- **SC-003**: A failing or unreachable Azure connection is reported as a failure-with-reason in 100% of cases — never as a false-empty success — and never blocks a concurrent read of another configured source.
- **SC-004**: Two organizations with distinct Azure service principals never have their reads cross — each request reaches Azure authenticated as that organization's own service principal and no other, verified at the point the outbound request is made.
- **SC-005**: A metrics payload and a Log Analytics payload are always classified as distinct shapes by the platform's raw-payload classifier — never conflated into a single numeric series.
- **SC-006**: Sibling story #276's standing regression check (every telemetry-capable provider has a working read source) passes for Azure after this feature ships, having failed for it before.

## Assumptions

- **Resolved 2026-09-11 (senior design review M1)**: Log Analytics genuinely does NOT accept the ARM-scoped token on its dedicated `api.loganalytics.io` host (a different, incompatible token audience) — the original assumption below that it might was correctly flagged as a risk and has now been checked and found false. The resolution is not a second token: Log Analytics is queried through Azure Resource Manager's own proxied `api/query` route instead, which DOES accept the same ARM-scoped token (`https://management.azure.com/.default`) every other operation uses. Azure Monitor metrics and Log Analytics logs are therefore both reachable using the exact same single OAuth2 client-credentials token `AzureIntegrationAdapter.verify()` already exchanges today — true after this correction, not merely assumed. No separate credential, scope, or wizard field is required for either data type. (Original text, kept for the record: "Azure Monitor and Log Analytics are both reachable using the same OAuth2 client-credentials token already exchanged for the ARM scope... If a real Log Analytics workspace query genuinely requires a distinct token audience, that is a technical detail resolved during planning, not a reason to add a new wizard field" — the technical detail was resolved during planning, per research.md R3, and it did NOT require a new wizard field, but it did require routing Log Analytics queries through ARM instead of its own dedicated host.)
- "Discovery" for Azure means querying Azure's own management/data-plane APIs for what currently exists (e.g. `ListMetricDefinitions`-equivalent, or recent Log Analytics workspace activity) — not a fabricated metadata catalog. This mirrors AWS's `ListMetrics`/`DescribeLogGroups` in spirit (find out what exists before asking for values) but not necessarily in mechanism, since Azure's discovery surface differs from AWS's.
- This feature covers Azure Monitor metrics and Log Analytics logs only (the two data types named in the story and epic) — Azure resource-graph queries, activity logs, or other Azure telemetry surfaces are out of scope for this increment.
- No new database column, migration, or credential field is introduced — this story is purely a new read-only source plugin plus the small amount of existing per-tenant wiring (the source-to-integration mapping, and the capability-flag change in FR-015) every other source already goes through.
- Consistent with feature 013's existing precedent, this feature does not add pagination, rate-limiting, or result-size-capping behavior beyond what the caller already controls via read parameters — that is an existing, source-agnostic concern, not something this story introduces per-source.
- The organization's Azure service principal is assumed to already carry (or be assigned, by the organization's own Azure administrator) whatever ARM role is needed to read Monitor metrics and Log Analytics data for the resources/workspaces it queries — this feature does not create, request, or validate specific role assignments beyond what `verify()` already checks (general ARM access).
