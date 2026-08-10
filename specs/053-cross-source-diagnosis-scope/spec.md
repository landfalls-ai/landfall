# Feature Specification: Diagnosis Scope & Query Routing Follow Configured Sources

**Feature Branch**: `053-cross-source-diagnosis-scope`
**Created**: 2026-08-06
**Status**: Draft
**Input**: GitHub issue #330 — "Diagnosis agent's scope + live-query routing are hardcoded to CloudWatch — Datadog/Coralogix unreachable even when configured"

## User Scenarios & Testing *(mandatory)*

<!--
  IMPORTANT: User stories should be PRIORITIZED as user journeys ordered by importance.
  Each user story/journey must be INDEPENDENTLY TESTABLE - meaning if you implement just ONE of them,
  you should still have a viable MVP (Minimum Viable Product) that delivers value.
-->

### User Story 1 - A configured source becomes part of the investigation (Priority: P1)

An administrator has connected Datadog and its health check is green. When an investigation starts for their organization, the investigator (diagnosis agent) is now permitted to discover and reference Datadog data — because what the agent is allowed to touch is derived from what the organization actually connected, not from a single fixed AWS-only list.

**Why this priority**: This is the foundational fix. Every other capability (querying Datadog metrics, future providers inheriting the same behavior) depends on the agent's permitted scope reflecting real configuration instead of a hardcoded constant. Without this, no amount of downstream routing logic matters — the agent is refused before it ever reaches a provider.

**Independent Test**: Start an investigation for an organization with only Datadog configured (no AWS connection) and assert the run's permitted scope includes Datadog as a source and excludes CloudWatch; start another for an organization with neither configured and assert the scope includes neither. This is verifiable without any change to how queries are executed — it only requires observing what the agent is allowed to attempt.

**Acceptance Scenarios**:

1. **Given** an organization has connected Datadog and no AWS connection, **When** a diagnosis run starts for that organization, **Then** the run's permitted source list includes Datadog.
2. **Given** an organization has connected neither Datadog nor AWS, **When** a diagnosis run starts for that organization, **Then** the run's permitted source list includes neither.
3. **Given** an organization has connected AWS (CloudWatch), **When** a diagnosis run starts, **Then** the canonical CloudFront-5xx scope resources remain available exactly as before this change (no regression to the existing demo/eval path).
4. **Given** an organization has connected both AWS and Datadog, **When** a diagnosis run starts, **Then** the run's permitted source list includes both simultaneously.

---

### User Story 2 - A query for a configured source actually reaches that source (Priority: P1)

Once Datadog is in scope, the administrator expects that when the investigator decides to read a Datadog metric or log, the platform actually calls Datadog — not CloudWatch. Today, even a request that gets past the scope check is silently forced back onto CloudWatch, so a Datadog metric can never be read no matter what the agent asks for.

**Why this priority**: This is the payoff the whole story exists for — "a configured integration changes what the investigator's canvas shows, not just what the integrations page shows green." Story 1 alone only unlocks *discovery* (listing what metrics/log groups exist); without this story, the agent still cannot read the metric or log data itself, so the canvas still never reflects Datadog.

**Independent Test**: With Datadog in scope (per Story 1), issue a query for a Datadog resource and assert (by observing which provider was actually invoked, not just the shape of the response) that Datadog was called — not CloudWatch. Independently verifiable by substituting a test double for the provider-invocation layer and asserting the source argument it received.

**Acceptance Scenarios**:

1. **Given** Datadog is in the run's scope, **When** the investigator queries a Datadog metric resource, **Then** the platform invokes the Datadog provider with that resource's operation and parameters, and the raw Datadog response is what the investigator receives.
2. **Given** Datadog is in the run's scope, **When** the investigator calls metric/log-group discovery against Datadog, **Then** Datadog's raw discovery response is returned.
3. **Given** Datadog is NOT in the run's scope (not configured), **When** the investigator attempts to discover or query it, **Then** the request is denied as out-of-scope before any provider is contacted — never attempted, and never reported as a provider error.
4. **Given** an organization has only AWS configured, **When** the investigator queries the canonical CloudFront-5xx resources, **Then** CloudWatch is invoked exactly as it is today and the existing live-demo investigation completes unchanged.
5. **Given** data returned by a non-CloudWatch source reaches the point where a canvas widget is built, **When** that widget is constructed, **Then** it goes through the same raw-classification path every other source's data goes through today — no source-specific normalization is added.

---

### User Story 3 - The next connected provider inherits this for free (Priority: P2)

A platform maintainer lands a new signal-source plugin (for example, once #277 makes Coralogix invokable). They expect the diagnosis agent to be able to discover and query it as soon as an organization configures it — without touching the diagnosis agent's scope or routing code again.

**Why this priority**: This is what keeps the fix from becoming "a second hardcoded CloudWatch-shaped special case, just for Datadog" — the exact drift risk the epic (#275) already tracks for the plugin layer. It matters, but it is a structural guarantee riding on Stories 1 and 2 rather than a capability an end user directly exercises today.

**Independent Test**: Register a new (test-only) signal-source plugin the way any real plugin is registered, configure it for a test organization, and assert the diagnosis agent can discover and query it with zero changes to diagnosis-agent source code — only the plugin registration changed.

**Acceptance Scenarios**:

1. **Given** a new signal-source plugin is registered and configured for an organization, **When** a diagnosis run starts for that organization, **Then** the new source appears in the run's permitted scope with no diagnosis-agent code change.
2. **Given** that new source is in scope, **When** the investigator queries or discovers against it, **Then** the request reaches that provider the same way Datadog's does — through the one general mechanism, not a second per-source branch.

---

### Edge Cases

- What happens when an organization has zero configured signal sources at all? The run's scope has no sources; every discovery/query attempt is denied as out-of-scope, and no provider is ever contacted.
- What happens when the investigator asks for a resource name that exists for one configured source but not another (e.g., a CloudFront-shaped resource key against Datadog)? The request must fail as an ordinary "no such resource for this source" outcome, not a crash and not a silent fallback to a different provider.
- What happens when a source was configured but is currently failing its own health check? This feature does not change or add any health-based filtering — scope reflects whatever the platform's existing configured-connections listing already reports as connected (health-based exclusion, if any, is out of scope for this feature and tracked separately, e.g. issue #328).
- What happens to a live run already in progress when a configuration changes mid-investigation (a connection is added or removed)? Out of scope for this feature — scope is resolved when a run starts, consistent with how the platform already resolves configured-source capability elsewhere.
- What happens for the canonical CloudFront-5xx demo/eval scenario when AWS is configured? It must keep working unmodified — this feature is additive, not a replacement of that path.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Each diagnosis run MUST compute its permitted source scope from the organization's currently configured signal-source connections, rather than from a single fixed, organization-independent list.
- **FR-002**: An organization with a source configured MUST have that source included in the run's permitted scope; an organization without it configured MUST NOT have it included.
- **FR-003**: The canonical CloudFront-5xx scenario resources MUST remain part of an AWS-configured organization's scope exactly as they are today — this feature is additive to the existing scope, not a replacement of it.
- **FR-004**: A query for a metric or log resource against a source that is in the run's scope MUST actually be executed against that source's provider — never silently redirected to a different, hardcoded provider.
- **FR-005**: Discovery (listing available metrics / log groups) against a configured, in-scope source MUST return that source's own raw discovery response.
- **FR-006**: A discovery or query attempt against a source that is NOT in the run's permitted scope MUST be denied before any provider is contacted, and MUST be distinguishable from a provider-side error (i.e., reported as a scope denial, not as "the provider failed").
- **FR-007**: The scope-enforcement mechanism (what decides whether a source/operation/resource is permitted) MUST NOT change its own logic or gain new dependencies as part of this feature — only the data feeding it (which sources are configured) changes.
- **FR-008**: Data obtained from any non-CloudWatch source through discovery or query MUST pass through the same raw-classification / widget-typing path already used for other sources' data — no new, source-specific normalization logic is introduced.
- **FR-009**: The mechanism that determines which sources are "configured" for scope purposes MUST be the same one the rest of the platform already uses to answer that question (e.g., what an organization's integrations page reports as connected) — not a second, independently maintained list — so that a newly available provider becomes reachable by the diagnosis agent with no further change to this feature's code.
- **FR-010**: The diagnosis agent's tool set MUST remain read/propose-only; this feature MUST NOT add or enable any state-changing (write) tool.
- **FR-011**: The existing CloudFront-5xx live-demo investigation (the platform's canonical AWS-only scenario/eval path) MUST continue to pass unmodified after this feature ships.

### Key Entities *(include if feature involves data)*

- **Run Scope**: The set of sources, operations, and resources one diagnosis run is permitted to touch. Previously a single fixed value shared by every run; becomes a value computed per run from the requesting organization's configured connections.
- **Configured Signal Source**: An organization's connected, platform-recognized integration (e.g., CloudWatch, Datadog) as already tracked by the platform's existing connections/capability listing. This feature reads that listing; it does not introduce a new concept of "configured."

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An organization with Datadog configured and no AWS connection can complete an investigation in which the investigator both discovers and reads live Datadog data, and that data reaches the canvas.
- **SC-002**: 100% of discovery/query attempts made against a source an organization has not configured are denied as out-of-scope rather than attempted against, or reported as a failure of, any provider.
- **SC-003**: The existing CloudFront-5xx AWS-only investigation path completes with unchanged behavior (its existing automated coverage passes without modification) after this feature ships.
- **SC-004**: When a new signal-source plugin becomes available and is configured for an organization, the diagnosis agent can discover and query it with zero changes to the diagnosis agent's scope- or routing-related code — verified by an automated check that the agent's reachable-source set is derived from, not restated alongside, the platform's existing configured-source listing.
- **SC-005**: No investigation, for any organization, is ever able to read data from a source that organization has not configured (scope denial has no bypass path).

## Assumptions

- "Configured" means whatever the platform's existing per-organization connections/capability listing (already used to gate discovery and to power the integrations page) reports as connected — this feature does not add a second, competing notion of configuration, and does not add any new health- or freshness-based filtering on top of it (that is separately tracked, e.g. issue #328).
- Coralogix itself is out of scope for this feature — its signal-source plugin does not exist yet (tracked by issue #277). This feature's scope/routing mechanism must be general enough that Coralogix (and other future providers such as Azure Monitor #278 or GCP Cloud Monitoring #279) requires no rework of this feature's code once its plugin lands, but no Coralogix-specific work is delivered here.
- The prompt-injection scope-guard's own decision logic is out of scope for this feature and stays exactly as it is — only what feeds it (the set of configured sources) changes.
- This feature does not change how canvas widgets are built from query results, beyond ensuring non-CloudWatch data flows through the same existing raw-classification path already used today.
- Mid-investigation configuration changes (a connection added or removed while a run is already in progress) are out of scope; scope is resolved at run start, consistent with existing platform behavior elsewhere.
