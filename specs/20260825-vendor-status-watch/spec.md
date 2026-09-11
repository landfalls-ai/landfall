> # ⏳ SPECIFIED ONLY, NEVER PLANNED OR IMPLEMENTED
>
> **Verified 2026-09-05: no code exists for this feature.** This directory holds
> `spec.md` and nothing else — no `plan.md`, no `tasks.md`, no `research.md` — and
> no commit touching it has ever touched a file under `apps/` or `libs/`.
> A search of the whole monorepo for its central concept returns nothing.
>
> It is one of a **trio of related specs written on 2026-08-25** that share this
> state: `20260825-architecture-map` (an organization's correctable architecture
> model), `20260825-architecture-auto-mapping` (deriving that model from connected
> integrations instead of uploads), and `20260825-vendor-status-watch` (watching
> external dependencies against that model). They build on each other in that
> order and none of the three was carried past `/speckit.specify`.
>
> The date is not the signal — `20260825-service-extraction-roadmap`, specified
> the same day, shipped in PR #2008. This trio simply stopped.
>
> **Read it as a design proposal, not as documentation of the system.** If it is
> picked up, it needs `/speckit.plan` and `/speckit.tasks` before any code.

---

# Feature Specification: Vendor status watch — architecture-aware external dependency incidents

**Feature Branch**: `20260825-vendor-status-watch`
**Created**: 2026-08-25
**Status**: Draft
**Input**: User description: "If Landfall has context about the organization's architecture — code or infrastructure — Landfall can monitor external service availability and start an incident when a resource the organization's architecture depends on degrades. For example, an organization dependent on AWS can request that Landfall monitor the AWS status page — a premium feature. When Landfall sees a disruption in AWS CloudFront, and knows this organization depends on it, it triggers an incident, tells the organization one of the AWS resources it depends on is disrupted, and starts working out how to remediate it."

## Context and scope boundary

This feature **consumes** the Architecture Map and adds nothing to it. It watches the public
status feeds of third-party providers, decides whether a published disruption actually
intersects a given organization's mapped dependencies, and — when it does — brings that
organization into an incident that already knows what is affected and that the cause is
external.

**The architecture context is what makes this a product rather than a feed reader.** Anything
can relay a vendor's status page. Only a system that knows the org's architecture can say
"this disruption hits *your* content delivery path" and — just as importantly — stay silent
about the many published disruptions that touch nothing the org runs.

**Hard dependency**: at least one of `20260825-architecture-map` or
`20260825-architecture-auto-mapping` must have shipped and produced a populated map for the
organization. Without a map, this feature degrades to an undifferentiated status relay, which
is explicitly not what is being built. See FR-004.

**Re-verified 2026-09-10 against current `origin/dev`**: both sibling epics have since shipped
and merged (`ArchitectureElement`/`ArchitectureRelationship` at
`libs/persistence/prisma/schema.prisma:1779-1884`, the auto-mapping inference pass at
`apps/core-api/src/architecture/*`). The hard dependency above is satisfied, not hypothetical —
this feature can read a real, populated map today. `ArchitectureElement.elementType =
'external_dependency'` (with `externalKind: 'managed' | 'saas'`) is exactly the node type this
feature consumes; `confidence` is the binary `MemoryConfidence` enum (`'established' |
'unconfirmed'`), not a numeric score, which is what "inferred" in User Story 1 scenario 3 refers
to.

## Clarifications

### Session 2026-09-10

- Q: What is the v1 provider scope — which vendors' status pages does the first increment watch?
  → A: A generic adapter for the Atlassian Statuspage.io common JSON/RSS schema (the de facto
  standard: `summary.json`/`status.json`/`incidents.json` with `page`, `status.indicator`,
  `components[]`, `incidents[]{impact,status,incident_updates[]}`), covering the shortlist
  **Cloudflare, Datadog, GitHub, Stripe** — all Statuspage.io-hosted, all plausible
  `external_dependency`/`saas` nodes in a customer's architecture map, and one adapter serves all
  four (per the spec's own assumption that "several share a common hosted status format").
  **AWS is deliberately excluded from v1** despite being the spec's own running example: AWS's
  status page (`health.aws.amazon.com`) is a bespoke, non-Statuspage.io format requiring its own
  adapter, which contradicts leading with the one-adapter/many-vendors leverage move. This is
  recorded as a default to unblock planning, not a closed decision — **flagged needs-human**
  (issue #2029) for product to confirm the v1 vendor list and whether AWS is a fast-follow bespoke
  adapter or deferred.
- Q: What mechanism satisfies "premium feature" gating (FR-019/FR-020), given the codebase's only
  existing entitlement gate (`EntitlementsGuard`/`EntitlementKey` in
  `apps/core-api/src/billing/entitlements.guard.ts`) is a closed `'sso' | 'scim'` union scoped to
  `:slug`-based admin routes with no reach into the MCP/agent signal-catalog path? → A:
  `FlagsService.isEnabled(key, scope, default)` (`apps/core-api/src/flags/flags.service.ts`,
  OpenFeature-based, already reads `plan.featureFlags` first) with a new flag key
  `vendor-status-watch`, checked uniformly at all three surfaces this feature touches: the Watch
  Subscription config API, the signal-catalog listing (`TenantPluginRegistry.listFor`), and the
  poller's per-org processing loop (defense in depth for US5 scenario 3 — entitlement lapses stop
  watching without touching in-flight incidents). **Mechanism decided; which commercial plan
  tier(s) carry this flag is a pricing decision, flagged needs-human** (issue #2029).
- Q: Is match-decision reasoning (FR-009) produced by deterministic rules or LLM/semantic
  inference? → A: **Deterministic, rule-based matching for v1** — a vendor-alias + component/
  keyword table matched against each architecture element's `elementKey`/`title`/`summary`
  (scoped to `elementType = 'external_dependency'`), never free-form LLM inference. This is a
  correctness requirement, not a style preference: FR-009 requires a match nobody can explain to
  be excluded, and SC-001/SC-002's replay evaluation must be deterministic and tunable against a
  fixed reference set. Semantic/embedding-assisted candidate surfacing (the architecture map
  already carries a pgvector `embedding` column) is a plausible v2 enhancement, not v1.
- Q: What poll cadence and dead-watch threshold satisfy FR-001/FR-003/SC-005/SC-007? → A: Poll
  every watched provider's status feed every 5 minutes (status-page updates are not
  sub-minute-latency-critical, and this matches the cadence of the codebase's existing
  `ScheduledJob` sweeps, e.g. `ArchitectureIngestRecoverySweep`); a watch is reported blind after
  3 consecutive failed polls (~15 minutes) as a platform-level operational alert, not a
  customer-facing incident.
- Q: FR-008 requires enriching an already-open incident "attributable to the same underlying
  failure" rather than opening a competing one, but the survey confirms no existing cross-source
  correlation mechanism (`libs/triggers/src/similarity.ts` is a manual-trigger preview feature
  only). What is the v1 heuristic? → A: A narrower, explainable heuristic, not root-cause
  correlation: if the org already has an OPEN incident whose resolved entity/service overlaps the
  affected architecture element's downstream dependents (per the map) and that incident opened
  within a 60-minute lookback window before the vendor advisory was detected, append an
  enrichment timeline entry to it instead of opening a new one. Full cross-source correlation
  remains future work; this heuristic is deliberately conservative (favors two incidents over a
  wrongly-merged one) given SC-002's false-positive-rate priority.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A vendor disruption that affects this org reaches the right people (Priority: P1)

A provider publishes a disruption in one of its services. The organization's Architecture Map
says it depends on that service. Landfall raises it — naming the affected dependency, stating
plainly that the cause is a third party, and linking the provider's own advisory.

**Why this priority**: The feature's reason to exist. Learning about a vendor outage from
Landfall, already scoped to your own systems, is the whole value.

**Independent Test**: With a map containing a known vendor dependency, feed in a published
disruption affecting that vendor service and confirm the organization is alerted with the
affected dependency named.

**Acceptance Scenarios**:

1. **Given** an org whose map records a dependency on a vendor service, **When** that vendor
   publishes a disruption affecting it, **Then** the org is alerted, and the alert names the
   specific dependency and identifies the cause as external.
2. **Given** such an alert, **When** a responder reads it, **Then** it links to the provider's
   own advisory so they can verify it at the source rather than trusting a relay.
3. **Given** the dependency was inferred rather than human-confirmed, **When** the org is
   alerted, **Then** the alert states that the dependency is inferred — the org must be able to
   tell "we know you depend on this" from "we believe you might".
4. **Given** the provider updates the same disruption repeatedly as it progresses, **When**
   those updates arrive, **Then** they attach to the existing incident rather than raising a
   new one each time.

---

### User Story 2 - A vendor disruption that does not affect this org stays quiet (Priority: P1)

A provider publishes a disruption in a service in a region the organization does not use.
Nothing happens. Nobody is woken.

**Why this priority**: Equal to User Story 1, and the harder half. Large providers publish
disruptions frequently; a watch that forwards all of them is worse than no watch, because it
trains responders to ignore it and burns the credibility of every other alert Landfall sends.
Silence on irrelevant events is a feature requirement, not an absence of one.

**Independent Test**: Feed in a set of real historical vendor advisories against a fixed
reference map and measure how many produce an alert. The ones touching nothing in the map must
produce none.

**Acceptance Scenarios**:

1. **Given** a published disruption in a vendor service the org's map does not reference,
   **When** it is processed, **Then** no incident is raised and nobody is notified.
2. **Given** a disruption scoped to a region or component the org does not use, **When** it is
   processed, **Then** it does not match, even though the same vendor service in another region
   is a real dependency.
3. **Given** a purely informational vendor notice — maintenance, a resolved retrospective —
   **When** it is processed, **Then** it does not raise an incident.

---

### User Story 3 - An organization controls what it is woken for (Priority: P1)

An admin chooses which providers Landfall watches for them, and how aggressive the response
is: be told, or be paged.

**Why this priority**: P1 because automatically opening an incident on a third party's
published notice puts Landfall in the position of paging someone else's on-call rotation based
on a stranger's status feed. That authority has to be granted deliberately by the customer,
not assumed by default.

**Independent Test**: Configure a watch at each available response level and confirm a matching
disruption produces exactly the configured response and no more.

**Acceptance Scenarios**:

1. **Given** an admin configuring the feature, **When** they set it up, **Then** they choose
   which providers are watched and what response a match produces.
2. **Given** a response level of notify-only, **When** a match occurs, **Then** the org is
   notified with a one-action path to declare an incident, and no incident is opened without
   that action.
3. **Given** an org has configured automatic incident creation above a severity threshold,
   **When** a match below that threshold occurs, **Then** it notifies rather than opens.
4. **Given** no configuration has been made, **When** a match occurs, **Then** the system
   notifies rather than automatically opening an incident. The safe behavior is the default.

---

### User Story 4 - The room works the external-dependency problem (Priority: P2)

An incident is open for a vendor disruption the org cannot fix. The room helps with what the
org *can* do: what of theirs is affected, what failover or mitigation their architecture
allows, and what to tell their own customers.

**Why this priority**: P2 — Users Stories 1–3 deliver the core value on their own, and this
depends on the incident already existing. But without it the product stops at notification,
which is the least differentiated part of the offering.

**Independent Test**: Open a vendor-disruption incident against a populated map and confirm the
room identifies the org's affected components and proposes mitigations grounded in that map,
rather than attempting root-cause diagnosis of the vendor's systems.

**Acceptance Scenarios**:

1. **Given** an open vendor-disruption incident, **When** the room begins work, **Then** it
   identifies which of the org's own services are downstream of the affected dependency, using
   the map.
2. **Given** such an incident, **When** the room proposes actions, **Then** they are mitigation,
   failover, and communication actions — not an investigation into the vendor's root cause,
   which the org cannot act on and Landfall cannot observe.
3. **Given** the vendor publishes a resolution, **When** it arrives, **Then** it is reflected in
   the incident, and resolving the org's own incident remains a human decision — a vendor
   declaring their side healthy is not proof the org's systems have recovered.

---

### User Story 5 - Gated as a premium capability (Priority: P2)

The watch is available to organizations on a plan that includes it, and is presented clearly
to those that are not.

**Why this priority**: P2 — commercially required, but it gates functionality rather than
providing it, and the platform already has the mechanism.

**Independent Test**: Attempt to configure and to receive a watch as an org with and without
the entitlement.

**Acceptance Scenarios**:

1. **Given** an org without the entitlement, **When** an admin looks for the feature, **Then**
   it is visible and explained, with a path to obtain it, rather than hidden.
2. **Given** an org without the entitlement, **When** a disruption matching their map is
   published, **Then** no incident is raised and no notification is sent.
3. **Given** an org whose entitlement lapses, **When** it lapses, **Then** watching stops and
   in-flight incidents already opened are unaffected.

---

### Edge Cases

- **The provider's own status page is down**, or the org's dependency is on a provider whose
  status feed is hosted on the infrastructure that is failing. The watch must fail visibly
  rather than appearing healthy while blind.
- The org's own telemetry has already opened an incident for the same underlying failure. The
  vendor signal should enrich that incident rather than opening a competing one — a responder
  should not be working two incidents for one outage.
- A vendor's advisory is vague about which components are affected. Ambiguity must not be
  resolved by assuming the broadest possible match.
- A provider publishes a large-scale disruption affecting most of its services. Matching must
  remain per-dependency; the alert should state what of the org's is affected, not simply
  forward the scale of the vendor's event.
- The org's map is empty or has never been populated. See FR-004.
- The map records the dependency at low confidence and the inference was wrong. The alert must
  be honest about this (User Story 1, scenario 3) so a responder can discount it in seconds.
- A vendor incident is retracted or restated as not-an-incident.
- The same physical dependency is provided by a vendor the org reaches through an
  intermediary, so the org's map names the intermediary and the advisory names the underlying
  provider.

## Requirements *(mandatory)*

### Functional Requirements

**Watching**

- **FR-001**: The system MUST monitor the published status of a defined set of third-party
  providers and detect newly published disruptions and their subsequent updates.
- **FR-002**: An organization MUST be able to choose which of the available providers are
  watched on its behalf.
- **FR-003**: The system MUST detect and report its own inability to read a provider's status —
  a watch that has gone blind MUST NOT appear healthy.

**Matching — the core of the feature**

- **FR-004**: A published disruption MUST be raised to an organization only where it intersects
  that organization's Architecture Map. Where an org has no map content, the system MUST NOT
  fall back to forwarding all of that provider's disruptions.
- **FR-005**: Matching MUST take account of the scope a provider states — service, component,
  and region — and MUST NOT match on provider identity alone.
- **FR-006**: Matching MUST take account of the confidence of the mapped dependency, and the
  resulting alert MUST carry that confidence (User Story 1, scenario 3).
- **FR-007**: The system MUST NOT raise a second incident for a disruption already raised, and
  MUST attach a provider's subsequent updates to the existing incident.
- **FR-008 (v2, deferred — senior design review 2026-09-10, S4)**: Where an organization already
  has an open incident attributable to the same underlying failure, the system MUST enrich it
  rather than opening a competing one. Deferred out of v1: the review found the "matches" predicate
  underspecified in ways that block implementation (no `Incident.entity` column, no defined
  match algorithm between an `EventEntityRef.id` and an element's `title`/`elementKey`, no
  tie-break, no stated anchor timestamp) and no way to pin it with the same rigor FR-009 demands
  without inventing an unreviewed heuristic. v1 always opens/attaches by `externalRef` only
  (FR-007's mechanism) — the conservative default SC-002 already prefers (two incidents over one
  wrongly-merged one). Tracked for v2 on issue #2029.
- **FR-009**: Every match decision MUST be explainable after the fact — which mapped dependency
  matched which part of which advisory. A match nobody can explain cannot be tuned, and this
  mechanism will need tuning.

**Response**

- **FR-010**: An organization MUST be able to configure the response to a match, at minimum:
  notify only, or open an incident automatically above a stated severity threshold.
- **FR-011**: The default response, absent configuration, MUST be to notify rather than to open
  an incident automatically.
- **FR-012**: A notification MUST offer a single action to declare the incident.
- **FR-013**: An incident raised this way MUST state that the cause is an external provider,
  name the affected dependency, carry the confidence of that dependency, and link the
  provider's own advisory.
- **FR-014**: An incident raised this way MUST enter the platform's existing incident pipeline
  as a normal incident, reusing the existing multi-source trigger path rather than a bespoke
  one, so that everything the platform already does with an incident applies unchanged.
- **FR-015**: A vendor-published resolution MUST be reflected in the incident but MUST NOT
  automatically resolve it. Recovery of the org's own systems is a separate fact from the
  vendor's declaration.

**In the room**

- **FR-016**: The room MUST be able to identify, from the map, which of the organization's own
  services are downstream of the affected dependency.
- **FR-017**: The room's proposed actions MUST be oriented to mitigation, failover, and
  customer communication rather than root-cause investigation of the third party's systems.
- **FR-018**: Current provider status MUST be reachable by the investigating agent through the
  platform's existing dynamic capability-discovery mechanism, with no provider-specific agent
  tooling — so that an agent can ask about a provider's status during any investigation, not
  only one this feature opened.

**Commercial and operational**

- **FR-019**: The capability MUST be gated by the platform's existing entitlement mechanism.
- **FR-020**: Organizations without the entitlement MUST see the capability described with a
  path to obtain it, not hidden.
- **FR-021**: Watching MUST be resilient to a provider's feed being malformed, delayed, or
  unavailable, and MUST NOT let one provider's failure stop the others.

### Key Entities

- **Watched Provider**: A third party whose published status Landfall can read, and the means
  of reading it.
- **Vendor Advisory**: One published disruption and its updates — the provider, affected
  services and components, stated scope and region, severity, status, and timestamps.
- **Watch Subscription**: One organization's decision to watch a provider, and the response it
  has configured.
- **Match**: The recorded decision that an advisory intersects an organization's mapped
  dependency, including the reasoning (FR-009).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For a curated set of real historical vendor advisories replayed against a fixed
  reference map, every advisory that genuinely affected the reference architecture produces a
  match. **The evaluation set must be assembled before implementation begins** — this
  mechanism cannot be tuned against intuition.
- **SC-002**: In that same replay, advisories that do not affect the reference architecture
  produce no alert. The false-positive rate is the primary quality bar, above detection rate:
  a watch that cries wolf is switched off, after which its detection rate is zero.
- **SC-003**: A responder receiving an alert can tell, without leaving it, which of their own
  services is affected, how confident the dependency is, and where the vendor's own advisory is.
- **SC-004**: A multi-update vendor disruption produces exactly one incident.
- **SC-005**: Time from a provider publishing a disruption to the organization being alerted is
  within 5 minutes plus one poll cycle (poll interval fixed at 5 minutes per Clarifications
  2026-09-10 — worst case ~10 minutes).
- **SC-006**: An org with no map content receives no alerts from this feature under any
  advisory volume.
- **SC-007**: A watch that has lost its ability to read a provider is detected and reported
  within 3 consecutive failed polls (~15 minutes at the fixed 5-minute cadence, Clarifications
  2026-09-10).

## Assumptions

- **Blocking dependency on the Architecture Map** — satisfied as of 2026-09-10; both sibling
  features are shipped and merged (see the re-verification note above).
- **Default response is notify, not auto-open** (FR-011) — confirmed, not overridden, during
  clarification (2026-09-10 session did not revisit this; no operator objection surfaced and it
  remains the safer default per the reasoning already recorded here).
- **v1 provider scope** (Clarifications 2026-09-10): a generic Statuspage.io-common-schema
  adapter covering Cloudflare, Datadog, GitHub, Stripe. AWS is explicitly deferred (bespoke
  format). **Needs-human**: final vendor list and AWS fast-follow decision (issue #2029).
- **Status-feed ingestion is genuinely new work**, narrowed by clarification to one Statuspage.io
  adapter for v1 rather than a per-vendor adapter set — the "several share a common hosted status
  format" case is the whole of v1, not a helper alongside bespoke adapters.
- **The existing entitlement, trigger, deduplication mechanisms are reused** rather than rebuilt;
  a genuinely new org-level notification primitive is required (Clarifications 2026-09-10 found
  no existing non-incident-scoped notify path — `CommsService` is incident-scoped and
  human-approval-gated). Entitlement gating uses `FlagsService`'s `plan.featureFlags` mechanism
  with a new `vendor-status-watch` flag key, checked at config, catalog and poll time.
  **Needs-human**: which commercial plan tier(s) carry the flag (issue #2029). The trigger
  model's `TriggerSource` vocabulary is extended with one new internal source for this feature's
  poller-originated ingest (not a webhook provider — there is no inbound caller to authenticate).
- **Matching is deterministic and rule-based for v1** (Clarifications 2026-09-10), not
  LLM/embedding-based, so FR-009's explainability and SC-001/002's replay-tunability hold.
- **FR-008 cross-source enrichment uses a conservative time+entity-overlap heuristic for v1**
  (Clarifications 2026-09-10), not full root-cause correlation, since no existing mechanism
  covers this and SC-002 prioritizes avoiding false merges.
- **Out of scope**: watching arbitrary customer-supplied endpoints for availability, and
  automated failover execution. This feature detects and informs; acting on infrastructure
  remains governed by the platform's existing approval gate.

## Dependencies

- `20260825-architecture-map` and/or `20260825-architecture-auto-mapping` (blocking).
- Existing incident trigger pipeline, deduplication, notification, and entitlement mechanisms.

## Definition of Done additions

This feature **is** an externally-facing integration, so all four of the constitution's
integration Definition-of-Done items apply:

1. A public docs-site setup guide with annotated screenshots of configuring a watch.
2. Provider status reachable by the investigating agent through the existing dynamic
   capability-discovery mechanism, with no provider-specific agent tooling (FR-018).
3. Incident-triggering documented under the docs site's triggering-integrations area, reusing
   the existing multi-source trigger pipeline (FR-014).
4. The single Integrations Architecture docs page updated to describe it.
