> # ✅ THIS FEATURE'S OWN SCOPE IS IMPLEMENTED (epic #2028) — WAITING ON A SIBLING FOR EFFECT
>
> **Updated 2026-09-10.** Full SDD cycle complete: `plan.md`, `research.md`,
> `data-model.md`, `contracts/`, `quickstart.md`, and `tasks.md` all exist and are
> current — carried forward from the "specified only" state recorded below, which
> is no longer current. A mandatory senior design review found 6 must-fix and 7
> should-fix issues in the first draft of those artifacts; all are resolved (see
> the "Revision 2026-09-10" notes throughout `research.md`/`plan.md`/
> `data-model.md`/`contracts/*.md`). Implementation followed: 43 tasks, real code
> under `apps/core-api/src/architecture/`, a new migration (`0058`), unit tests
> (all green) plus a live Testcontainers RLS-enforcement run (also green). See
> `tasks.md`'s own "Requirements coverage" table for the two honestly-recorded
> scope gaps (FR-004(b)'s managed-AWS-service discovery, and T041's quickstart
> validation, which needs a live background-worker + NATS + DB all running
> together and is left to the operator, the same pattern this repo already uses
> for other features' live-only checks).
>
> **What this feature can do TODAY, standalone**: run a mapping pass, read AWS/
> GitHub, score and attribute candidates, and write through
> `ArchitectureMapWritePort` — tested end to end against an in-memory fake of
> that port. **What it cannot yet do in production**: persist anything a human
> can actually see, because the sibling below hasn't shipped a real
> implementation of that port yet — this feature's own `ArchitectureModule`
> binds a `NoopArchitectureMapWritePort` in the meantime so the app still boots;
> swapping in the sibling's real implementation is the only remaining step to
> make this feature's output visible.
>
> **Still true**: this is one of a **trio of related specs written on 2026-08-25**:
> `20260825-architecture-map` (an organization's correctable architecture model —
> the **hard, blocking dependency** this feature's plan defines an interface
> against rather than waits on, since that sibling has not itself been planned
> yet), `20260825-architecture-auto-mapping` (this feature), and
> `20260825-vendor-status-watch` (watching external dependencies against that
> model, still specify-only).

---

# Feature Specification: Automatic architecture mapping from connected integrations

**Feature Branch**: `20260825-architecture-auto-mapping`
**Created**: 2026-08-25
**Status**: Draft
**Input**: User description: "When an organization connects its infrastructure — GitHub, AWS, etc. — if it does not upload documents describing that infrastructure, Landfall can scrape all the connected integrations and try to map the organization's architecture. It is then taken under consideration in new incidents even if the organization never uploaded documents describing its infrastructure and architecture." Plus the operator's follow-up decision (2026-08-25): the map is one visible, correctable artifact, populated by upload or by scraping, and updated on a rescrape trigger or a new uploaded artifact.

## Context and scope boundary

This feature adds a **second ingestion path** into the Architecture Map defined by
`20260825-architecture-map`. It does not define a map, a viewer, a correction mechanism, or a
retrieval path — all four are that feature's, and this one reuses them unchanged.

What is specified here is: discovering what an organization runs by reading the integrations
it has already connected, turning those observations into map content, and keeping that
content current as the org's real infrastructure changes.

**Hard dependency**: `20260825-architecture-map` must ship first. In particular this feature
relies on that feature's provenance (FR-008), confidence (FR-009), conflict (FR-013), and
human-correction-wins (FR-014) rules. Without FR-014 in place, a scheduled rescrape would
silently overwrite operator corrections — the single most damaging failure mode this feature
has.

## Why this exists

The uploaded-documents path assumes an organization will write its architecture down and
upload it. Most will not, and those that do will let it go stale. But by the time an org has
connected its cloud account and its source control, **Landfall already holds read access to
the systems that describe that architecture more accurately than any document does** — and
more currently, because they are the running system rather than a description of it.

## Clarifications

### Session 2026-08-25 (operator)

- Scraped content lands in the **same** map as uploaded content, and is corrected through the
  same mechanism.
- The map is **updated on a rescrape trigger**, not rebuilt from scratch each time.

### Session 2026-09-10 (autonomous, non-interactive — see note)

Run non-interactively (no human available to answer, per the operator's standing autonomous-
pipeline pattern — see CLAUDE.md's Agentic SDLC section). Each answer below is this session's
own judgment call, grounded in the spec's own text, `PRODUCT_PLAN.md`, and the live state of
`libs/integrations/src/*-adapter.ts` and the one shipped precedent for exactly this kind of
inference (`apps/core-api/src/integrations/github-repo-mapping.service.ts`) — not a guess and
not a business/strategy fork, so none of these were escalated as `needs-human`.

- Q: The Assumptions section says v1 provider scope must be "the cloud provider and the
  source-control provider with the richest existing read coverage" and instructs the plan
  phase to name the set explicitly — which two providers? → A: **AWS** (cloud) and **GitHub**
  (source control). They are the only two adapters in `libs/integrations/src` with inventory-
  and content-level read surface today (AWS: EC2/ECS/Lambda/ELB-style resource and CloudWatch
  log-group/metric reads; GitHub: installation-scoped repo listing, code search, and file
  contents) — every other adapter (Datadog, Coralogix, Grafana, PagerDuty, Slack, …) is a
  telemetry/paging/chat source, not an architecture source. This is also the only pair for
  which a real inference precedent already ships (`github-repo-mapping.service.ts`).
- Q: SC-002 explicitly defers its own numeric accuracy bar to planning — what bar? → A:
  **Precision ≥ 90%** of derived relationships correct against a hand-verified reference
  environment; recall is not bar-gated for v1 (a missing dependency degrades an investigation,
  a fabricated one actively misleads it, per the spec's own stated priority). **Revised
  2026-09-10 (senior design review S4)**: the write-gate threshold (0.9, applied to this
  feature's own 0-1 match-quality score) reuses the same cutoff value already shipped as
  `CONFIDENT_MATCH_THRESHOLD` in `github-repo-mapping.service.ts` for the same class of
  name-based inference — but a decision threshold is not the same kind of number as a measured
  precision rate, and citing one as evidence for the other was a mistake in the first draft of
  this answer. There is no production telemetry establishing that a 0.9 cutoff yields 90%
  real-world precision for this feature's evidence types; ≥90% is retained here as the v1
  **target**, validated the honest way — against the hand-verified reference-environment test
  named in this feature's own contracts, not asserted from the borrowed threshold. If that test
  does not clear 90%, the fix is to raise the 0.9 cutoff (trading recall for precision, per this
  criterion's own stated priority), not to treat the number as already proven.
- Q: FR-013 requires re-derivation "on a recurring schedule" without naming a cadence — what
  cadence? → A: **Every 24 hours by default**, per organization, in addition to the event- and
  on-demand triggers FR-013/FR-014 already require (integration connected/changed; operator-
  requested). Daily is conservative enough to fit comfortably inside the FR-017 budget below
  while still meeting SC-006's "within one scheduled cycle" bar for a same-day environment
  change; it is a stated default, not a hardcoded constant — the plan may make it configurable.
- Q: FR-017 requires "a defined per-organization resource budget" without a number — what
  budget? → A: **500 provider API calls per connection per provider per pass** (revised
  2026-09-10, senior design review M5: an organization is not limited to one connection per
  provider — `IntegrationConfig` explicitly supports several AWS connections per org, e.g. two
  member accounts or a staging/production split — and the budget is a proxy for one connected
  account's own rate-limit exposure, so it must scale with the number of accounts an org
  actually connects, not be shared across them), stopping cleanly and retaining partial results
  beyond that (FR-017 as written). Deliberately conservative for a first increment with no
  production telemetry yet to size it against; SC-005 already requires the plan to record
  measured request volume from a real reference pass, which is the intended input to revising
  this number later.
- Q: FR-004's "external and managed services" is broad enough to include things v1's read
  surface cannot actually observe (e.g., dependencies only visible via live network traffic or
  distributed tracing) — what counts as an in-scope external dependency for v1? → A: two
  sources only: **(a) managed AWS services attached to the org's own compute/network resources**
  (RDS, ElastiCache, SQS/SNS, S3, DynamoDB, and equivalent managed data/messaging services
  discoverable via AWS resource reads), and **(b) third-party SaaS dependencies inferable from
  source-control content** (dependency manifests, recognizable SDK imports, and vendor-
  identifying environment-variable references found via GitHub code search/file reads).
  Dependencies observable only through live network traffic or distributed tracing are
  explicitly out of scope for v1 — the read surface named in the Assumptions section does not
  include either.



### User Story 1 - An org that uploaded nothing still gets a map (Priority: P1)

An organization finishes onboarding, connects its cloud account and its source control, and
uploads no documents at all. Shortly afterward, its Architecture Map is populated: the
services it runs, the dependencies between them, and the external services it depends on —
all derived from what Landfall can already read.

**Why this priority**: This is the feature. It is also what makes the architecture capability
apply to the majority of organizations rather than the minority who document diligently.

**Independent Test**: Connect a cloud account and a source-control account to an org with an
empty map and no uploads. Confirm the map becomes populated with content that accurately
reflects what that account actually runs.

**Acceptance Scenarios**:

1. **Given** an org with connected integrations and no uploaded documents, **When** the
   mapping pass runs, **Then** its Architecture Map contains services and dependencies derived
   from those integrations.
2. **Given** derived map content, **When** anyone views it, **Then** it is marked as inferred
   rather than confirmed, and names the integration and specific observation it came from.
3. **Given** an org with connected integrations, **When** the mapping pass has never run or is
   still in progress, **Then** investigations behave exactly as they do today.
4. **Given** an integration the org has connected but that this feature cannot map, **When**
   the pass runs, **Then** it maps what it can and states what it skipped, rather than failing
   the whole pass.

---

### User Story 2 - Derived architecture reaches the investigation (Priority: P1)

An incident opens at an org that never uploaded a document. The investigation nonetheless
knows the affected service's dependencies — because the derived map is retrieved as context
exactly as uploaded content would be.

**Why this priority**: A derived map that does not reach the investigation delivers nothing.
This is the payoff of User Story 1 and is inseparable from it in value.

**Independent Test**: With a map populated only by derivation, open an incident on a mapped
service and confirm its derived dependencies are surfaced.

**Acceptance Scenarios**:

1. **Given** a map populated only by derivation, **When** an investigation begins on a service
   in it, **Then** that service's derived dependencies are available as context.
2. **Given** derived context is used in a stated conclusion, **When** a responder reads it,
   **Then** the content is identifiable as inferred, not as confirmed architecture — a
   responder must never be led to act on an inferred dependency believing a human confirmed it.

---

### User Story 3 - The map keeps up with the real infrastructure (Priority: P1)

The org deploys a new service, retires an old one, and adds a new managed dependency. The map
reflects those changes without anyone telling Landfall about them.

**Why this priority**: P1 because a derived map's entire advantage over a document is currency.
A snapshot taken once at onboarding and never refreshed is a document with extra steps, and
becomes actively misleading on exactly the timescale that matters.

**Independent Test**: Map an environment, change it (add a service, remove another), trigger a
rescrape, and confirm the map converges on the new reality without losing unrelated content.

**Acceptance Scenarios**:

1. **Given** a previously mapped org, **When** a rescrape is triggered, **Then** the map is
   revised in place — new elements added, absent ones marked accordingly — rather than
   duplicated or rebuilt from empty.
2. **Given** an element that has disappeared from the source system, **When** a rescrape runs,
   **Then** it is not silently deleted; its absence is recorded and surfaced, because a
   transient read failure and a genuine decommission look identical in a single observation.
3. **Given** map content a human corrected by hand, **When** a rescrape produces content that
   contradicts that correction, **Then** the correction stands and the contradiction is raised
   as a conflict for a human to settle.
4. **Given** a rescrape is running, **When** an incident opens, **Then** the investigation
   reads the map without waiting for the pass to finish.

---

### User Story 4 - An operator can see and trust what was inferred (Priority: P1)

An engineer opens the map, sees what Landfall concluded about their system, and fixes the
three things it got wrong.

**Why this priority**: P1 on the operator's explicit decision, and independently justified:
inference is fallible, and a confidently wrong dependency graph fed into an incident is worse
than no graph at all. The correction surface is what converts a plausible guess into a
trustworthy artifact.

**Independent Test**: Run a mapping pass against an environment with a known-ambiguous
topology, then confirm an engineer can identify and correct every incorrect inference through
the map view.

**Acceptance Scenarios**:

1. **Given** a derived map, **When** an engineer views it, **Then** each derived element shows
   the specific observation it was inferred from, in enough detail to judge whether the
   inference was sound.
2. **Given** an incorrect inference, **When** an engineer corrects it, **Then** the correction
   is authoritative over future rescrapes of the same subject.
3. **Given** an engineer confirms a derived element is correct, **When** they do so, **Then**
   its confidence is raised to reflect human confirmation.

---

### User Story 5 - Mapping does not overwhelm the org's provider accounts (Priority: P2)

A large organization connects its accounts. The mapping pass reads what it needs without
exhausting provider rate limits, running up the org's cloud bill, or degrading the org's own
systems.

**Why this priority**: P2 for user-visible value, but a hard operational constraint —
violating it damages the customer's account, not just Landfall's. It is P2 rather than P1 only
because a scope-limited first increment can satisfy it by construction.

**Independent Test**: Run a mapping pass against an account with a large resource inventory
and measure request volume against the provider's published limits.

**Acceptance Scenarios**:

1. **Given** an org with a large inventory, **When** a mapping pass runs, **Then** it stays
   within provider rate limits and within a defined per-organization budget.
2. **Given** a pass that reaches its budget, **When** the budget is exhausted, **Then** it
   stops cleanly, retains what it mapped, and records that the map is partial — rather than
   either continuing unbounded or discarding partial results.
3. **Given** a provider read fails, **When** the pass encounters it, **Then** it continues with
   the remaining sources and reports the gap.

---

### Edge Cases

- **A read failure and a real decommission are indistinguishable in one observation.** This is
  the central correctness hazard of the whole feature and is why User Story 3 scenario 2 does
  not permit silent deletion.
- An org connects two cloud accounts representing the same logical system (staging and
  production). The map must not merge them into one confused topology.
- A repository contains infrastructure definitions for infrastructure the org does not
  actually run any more — checked-in but abandoned. Observed-from-code and observed-from-running
  are different strengths of evidence.
- A monorepo contains many services; a single repository is not a single service.
- An org connects an integration, the map is derived, and then the integration is
  disconnected. Content derived from it must not silently vanish from an investigation
  mid-incident.
- The same real dependency is observable from two different integrations. It is one element
  with two attestations, not two elements.
- An org has connected integrations but has granted permissions too narrow to read what
  mapping needs. This must be reported as a fixable configuration gap, naming what additional
  access would improve the map — not as a failure and not as an empty map with no explanation.
- Scraping surfaces resource names that are themselves sensitive (a customer name in a bucket
  name). See FR-018.

## Requirements *(mandatory)*

### Functional Requirements

**Discovery**

- **FR-001**: The system MUST derive Architecture Map content from an organization's already-
  connected integrations, without requiring the org to upload any document.
- **FR-002**: Derivation MUST use only read operations against connected providers. No mapping
  activity may modify anything in a customer's system.
- **FR-003**: Derivation MUST reuse the platform's existing provider read mechanism rather
  than introducing a parallel per-provider access path, so that a provider added to that
  mechanism later becomes mappable without a new access layer.
- **FR-004**: Derivation MUST identify the organization's services and components, the
  dependencies between them, and the external and managed services they depend on. External
  dependencies are of specific importance: they are what the sibling vendor-status-watch
  feature consumes. **v1 scope (Clarifications, 2026-09-10)**: an in-scope external dependency
  is either (a) a managed AWS service attached to the org's own compute/network resources
  (RDS, ElastiCache, SQS/SNS, S3, DynamoDB, and equivalent), or (b) a third-party SaaS
  dependency inferable from source-control content (dependency manifests, recognizable SDK
  imports, vendor-identifying environment-variable references). A dependency observable only
  through live network traffic or distributed tracing is out of scope for v1.
- **FR-005**: Every derived element MUST record the specific observation that produced it —
  which integration, which read, and what was seen — in enough detail for a human to judge the
  inference.
- **FR-006**: Where the same real element is observed through more than one integration, the
  system MUST record it as one element with multiple attestations.
- **FR-007**: Derivation MUST proceed on partial information: a provider that fails, is
  unauthorized, or is unmappable MUST reduce coverage, never fail the pass.
- **FR-008**: The system MUST report what a pass covered and what it could not, including
  where insufficient permissions limited it and what access would improve the result.

**Confidence and correction**

- **FR-009**: All derived content MUST be recorded at inferred confidence, never as confirmed
  architecture, unless and until a human confirms it.
- **FR-010**: A human MUST be able to confirm a derived element, raising its confidence.
- **FR-011**: A human correction MUST be authoritative over all subsequent derivation of the
  same subject, per the Architecture Map feature's FR-014.
- **FR-012**: Where derived content contradicts uploaded or human-entered content, the conflict
  MUST be surfaced for human resolution and MUST NOT be resolved silently in favour of the
  derived content.

**Currency**

- **FR-013**: The system MUST re-derive the map on a recurring schedule — **every 24 hours by
  default per organization** (Clarifications, 2026-09-10) — and when an organization's
  connected integrations change.
- **FR-014**: An organization MUST be able to trigger a re-derivation on demand.
- **FR-015**: Re-derivation MUST revise the existing map in place, preserving element identity,
  human corrections, and history — never rebuild it from empty.
- **FR-016**: An element that is no longer observable MUST be recorded as no longer observed,
  with the date last observed, and MUST NOT be deleted automatically on a single pass.

**Operational safety**

- **FR-017**: Derivation MUST operate within provider rate limits and within a defined
  per-connection resource budget — **500 provider API calls per connected account per provider
  per pass by default** (Clarifications, 2026-09-10, revised 2026-09-10 to be per-connection
  rather than per-organization — an organization may connect more than one account per
  provider, e.g. two AWS accounts, and each has its own independent rate-limit exposure;
  revisit the 500 figure once SC-005 records a real reference pass's measured request volume) —
  stopping cleanly and retaining partial results when a budget is reached.
- **FR-018**: Derived content MUST be treated as tenant data of the same sensitivity as any
  other: isolated per organization, audited, and never exposed across tenants. Resource
  identifiers read from a customer's account may themselves be sensitive.
- **FR-019**: Mapping activity MUST be observable to Landfall operators — when passes ran, what
  they cost, what they covered — so that a runaway or degrading pass is detectable before a
  customer reports it.

### Key Entities

Reuses the Architecture Map feature's entities. Adds:

- **Mapping Pass**: One execution of derivation for an organization. What triggered it, when it
  ran, which integrations it read, what it produced, what it skipped and why, and what it cost.
- **Observation**: The specific provider read that a derived element or relationship rests on.
  The unit of evidence a human inspects when judging an inference (FR-005).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An organization that connects a cloud account and a source-control account, and
  uploads nothing, has a populated Architecture Map without performing any additional step.
- **SC-002**: Derived dependencies are correct at **≥90% precision** (Clarifications,
  2026-09-10; the 0.9 write-gate threshold reuses the value already shipped in
  `github-repo-mapping.service.ts`, but that value is a decision cutoff, not itself evidence of
  a 90% precision rate — see the revised Clarifications answer above), measured against a
  hand-verified reference environment; recall is not bar-gated for v1. Precision is weighted
  above recall: a missing dependency degrades the investigation, while a fabricated one
  actively misleads it. A relationship scoring below the 0.9 write-gate threshold is not written
  at all in v1 (recorded only as a skipped, low-confidence observation), rather than being
  asserted at a lower confidence state.
- **SC-003**: An engineer reviewing a derived map can determine, for every element, what it was
  inferred from, without contacting Landfall.
- **SC-004**: A correction made by an engineer survives every subsequent rescrape — verified by
  correcting an element and running at least two further passes.
- **SC-005**: A mapping pass over a large reference inventory completes within its rate-limit
  and cost budget, with the measured request volume recorded.
- **SC-006**: An environment change (a service added, another removed) is reflected in the map
  within one scheduled cycle of the change.
- **SC-007**: No mapping pass performs a write operation against any customer system —
  verified by audit of the operations the pass is capable of invoking, not only by observed
  behavior.

## Assumptions

- **Hard dependency on `20260825-architecture-map`**, which must ship first. This feature adds
  no map, no viewer, no correction UI and no retrieval path of its own.
- **This is a mapper over existing read capability, not new provider integration work.** The
  platform's existing provider read surface already exposes the operations needed to enumerate
  running services, inspect load-balancer target health, enumerate log groups and metric
  namespaces, list repositories, search code, and read file contents. The work is inference on
  top of those reads, not new provider access.
- **v1 provider scope is deliberately narrow** — **AWS** (cloud) and **GitHub** (source
  control) (Clarifications, 2026-09-10): the two providers with the richest existing read
  coverage in `libs/integrations/src`, and the only pair with a shipped precedent for this
  class of inference (`github-repo-mapping.service.ts`). Additional providers are follow-on
  work and should each be a mapper, not a new pipeline.
- **Security-domain mapping** (identity boundaries, network segmentation, public exposure) is
  **out of scope for v1** and should be specified separately. It is valuable, but its risk
  profile and its evidence sources differ enough from topology mapping that bundling them
  would compromise both.
- **Uploaded documents outrank derived inference** for the same subject, by default. Both
  remain subject to human correction, which outranks each.
- **Out of scope**: using the map to trigger incidents (the sibling status-watch feature), and
  any write or remediation action against a customer's infrastructure.

## Dependencies

- `20260825-architecture-map` (blocking).
- The platform's existing provider read mechanism and connected-integration configuration.
- Existing background-execution, audit, and tenant-isolation infrastructure.

## Definition of Done additions

Requires a public docs-site page, with annotated screenshots, covering what automatic mapping
reads, what it infers, what permissions improve it, and how to review and correct the result.
An organization must be able to understand what Landfall is reading from their accounts and
why — this is a transparency requirement, not only a usability one.
