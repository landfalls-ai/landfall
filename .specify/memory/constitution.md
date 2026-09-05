<!--
SYNC IMPACT REPORT (v2.0.0, 2026-09-03)
Version change: 1.5.0 → 2.0.0
Bump rationale: MAJOR — Principle V is REDEFINED (operator directive, 2026-09-03, recorded in
specs/20260903-223324-suggest-only-remediation-quiet-widgets). It used to read "agents propose;
humans approve" with "an explicit human approval gate with a dry-run preview before execution",
which describes an approve-then-execute lane Landfall shipped as scaffolding (feature 007's
executor, 027's dual-track approvals, 102's approval analytics) and never ran for real: every
"execution" was a simulation. The product's stance is incident context and diagnosis, not
execution. The principle now says agents SUGGEST and humans APPLY OUTSIDE LANDFALL: Landfall
records a suggestion and a human's statement that it was applied externally, and offers no way
to approve or run a change. This is a stricter posture (no execution at all), not a weaker one,
but it is a redefinition of what the principle governs, hence MAJOR under the versioning rule.
The one approval that remains is the comms gate: a stakeholder update drafted by an agent is
sent only after a human approves it, unchanged.
Templates & docs reviewed for consistency (v2.0.0):
  ✅ .specify/templates/plan-template.md — Constitution Check gate reads this file directly;
     no structural edit required.
  ✅ docs/strategy/PRODUCT_PLAN.md, docs/strategy/PROJECT_GOALS.md, CLAUDE.md — approval-gate sentences reworded in the
     same change (research R7 of the feature above).
  ✅ Docs site (apps/docs) and the investigating agent's default instructions — reworded by
     the same feature (its FR-009, FR-018).
Known gap, recorded rather than silently ignored: the released `landfall` CLI (v0.7.3) still
ships `landfall remediation approve`; the server answers it with 410 Gone and a clear message
until the follow-up change in `landfalls-ai/landfall-cli` removes the command.

SYNC IMPACT REPORT (v1.5.0, 2026-08-23)
Version change: 1.4.1 → 1.5.0
Bump rationale: MINOR — materially expanded guidance: broadens the Platform Constraints &
Standards' existing Go carve-out (operator directive, 2026-08-23, raised while planning
specs/20260822-golang-cli-rewrite — a full rewrite of `landfall-cli`, currently Node.js, as a
Go CLI using Cobra and Viper). The carve-out previously read "Go is permitted only for a
narrow, profiled hot-path service." That plan's own Constitution Check found this didn't
literally describe the case in front of it — a full CLI rewrite, not a narrow hot-path
service — and rather than leave every future CLI-touching plan re-litigate the same tension
from a Complexity Tracking table, the gap is closed directly: the carve-out now also names
"a distributed single-binary CLI tool" as a second, independently valid reason to choose Go,
alongside the original hot-path-service reason. No principle added/removed/redefined — this
is the same class of change as v1.1.0/v1.2.0/v1.4.0 (expanded guidance under an existing
section), not a new principle.
Why this is grounded rather than an ad hoc carve-out-widening: `landfall-cli` already carries
a recorded, justified Principle VI deviation from feature 050 (`specs/050-*/plan.md`'s own
Constitution Check reads "Violated, deliberately and explicitly," reasoned on repo
*visibility* — a `brew install`-able artifact needs an unauthenticated-readable repo, which
the private monorepo cannot be). specs/20260822-golang-cli-rewrite's mandatory senior design
review (v1.3.0's own gate, run against that plan) verified this precedent against the actual
050 plan text before this amendment cited it, rather than taking the citation on faith. The
Go-specific rationale is a real, industry-standard one for CLIs distributed as a single
binary — removing an end user's implicit runtime dependency (here, Node) — genuinely distinct
from "hot-path performance," which is why the existing wording didn't fit and needed widening
rather than merely being satisfied by a Complexity Tracking entry alone.
Templates & docs reviewed for consistency (v1.5.0):
  ✅ .specify/templates/plan-template.md — Constitution Check gate reads this file directly;
     no structural edit required.
  ✅ specs/20260822-golang-cli-rewrite/plan.md — the feature that prompted this amendment;
     already records the Principle VI deviation in Complexity Tracking and cross-references
     this amendment (OD-4) in the same commit.
Known gap, recorded rather than silently ignored: this does not retroactively bless every
future Go use — "a distributed single-binary CLI tool" is deliberately narrow (a tool
installed and run by an end user as one compiled binary), not a general exception for
CLI-adjacent or developer-tooling code; a plan proposing Go for something else under this
banner still needs its own justification.

SYNC IMPACT REPORT (v1.4.1, 2026-08-19)
Version change: 1.4.0 → 1.4.1
Bump rationale: PATCH — non-semantic correction. The v1.4.0 report below (same day) stated
that specs/119-local-investigation-harness/{spec,plan,research}.md already contained a
Datadog/Coralogix/PagerDuty capture and a mockserver replay design; the feature's own
mandatory senior design review (constitution v1.3.0's own gate, run against that feature)
found this false — those docs only ever covered the `cloudwatch`/LocalStack path. Corrected
in place in the v1.4.0 report's "Templates & docs reviewed" line below rather than left
standing. No principle, section, or Definition-of-Done requirement changed.

SYNC IMPACT REPORT (v1.4.0, 2026-08-19)
Version change: 1.3.0 → 1.4.0
Bump rationale: MINOR — materially expanded guidance: a 5th item added to the existing
"Integration requirements" bullet set under Development Workflow & Quality Gates (operator
directive, 2026-08-19, prompted directly by the local-investigation-harness feature,
specs/119-local-investigation-harness): every integration (new or materially changed) MUST
also be **locally runnable without real third-party credentials** — a local mock/simulated
signal source a developer can exercise offline — seeded, wherever a real capture is
feasible, from real captured traffic/log structure (a one-time, read-only recording against
the real connected account, replayed thereafter) rather than a hand-guessed schema. No
principle added/removed/redefined — lands as a Definition-of-Done gate under the existing
section, same shape as v1.1.0/v1.2.0/v1.3.0.
Why this is binding rather than a suggestion: the session that raised this directive had to
reconstruct this exact pattern ad hoc, with no prior standing requirement to follow — real,
read-only captures against a highly-privileged live Datadog session and real AWS dev-account
access, gated case-by-case through the permission classifier, for capability that should
have been planned for from the integration's own Definition of Done. Without this gate, an
integration a developer cannot exercise locally either goes untested between releases, or
forces repeated risky credential-bearing testing against real third-party accounts — both
of which the local-investigation-harness feature exists specifically to avoid for the agent's
own investigation behavior, and which should generalize to every integration, not just the
ones a harness happens to be built for.
Templates & docs reviewed for consistency (v1.4.0):
  ✅ .specify/templates/plan-template.md — Constitution Check gate picks the new item up
     generically from this file; no structural edit required.
  ✅ specs/119-local-investigation-harness/{spec,plan,research}.md — the feature that
     prompted this amendment. **Correction (2026-08-19, senior design review)**: this
     report originally overstated what those docs contain — they do not describe a
     Datadog/Coralogix/PagerDuty capture or a mockserver replay design; the feature's
     scenarios stay on the already-shipped `cloudwatch` LocalStack path only (research.md
     R1-R2). What IS real and does substantiate this amendment: a genuine read-only
     integration-type inventory (AWS/Coralogix/PagerDuty/Datadog, captured via
     `secretsmanager list-secrets` names-only) sits in this session's working notes at
     `.specify/local-investigation-harness/recordings/connected-integrations-inventory.md`
     — real evidence the pattern this amendment codifies is achievable, not evidence this
     particular feature already implements it end-to-end for four providers. No
     retroactive edit to the feature's own docs is required either way, since it's
     internal tooling, not itself a new externally-facing integration (its Constitution
     Check marks the whole v1.2.0/v1.4.0 integration gate N/A for that reason) — item 5
     doesn't reach a feature that adds no integration.
Known gap, recorded rather than silently ignored: like v1.2.0's item 3, this is a
going-forward Definition-of-Done gate, not a retroactive rewrite — existing integrations
(AWS, Datadog, Coralogix, PagerDuty, GitHub, and others) do not all currently have a local
mock/replay path or a captured real-structure recording; bringing them into compliance is
separate backlog work, not blocked on or by this amendment.

SYNC IMPACT REPORT (v1.3.0, 2026-08-18)
Version change: 1.2.0 → 1.3.0
Bump rationale: MINOR — new requirement added under Development Workflow & Quality Gates
(operator directive, 2026-08-18, same day as v1.2.0, raised immediately after the first
real use of a senior review on the GitHub source-control integration feature): a
**mandatory, source-verified senior design review** of `spec.md`+`plan.md` (and
`research.md`/`data-model.md`/`contracts/` when present), by a more capable model than the
one that authored them, before `/speckit-tasks` proceeds. The review must verify the plan's
reuse/mechanism claims against the actual source rather than only checking internal
consistency, and every finding it raises must be fixed or explicitly, visibly deferred with
a recorded reason before proceeding.
Why this is binding rather than a suggestion: its first real run, the same day, against this
same feature's spec+plan, found seven must-fix errors that were each internally consistent
and confidently written, and each simply wrong against the live source — a cited
agent-discovery mechanism that was only ever a design document, not shipped code; a
credential model that didn't match how the third-party auth provider actually works; a
webhook design that assumed a delivery topology the provider doesn't support; a reference to
the wrong one of two same-named types; a cited deduplication mechanism that was actually an
unrelated ranking function; an event name that didn't exist anywhere in the codebase, paired
with a false "the payload is open, the field arrives for free" assumption that would have
silently dropped every instance of the feature's own central data; and four hardcoded
wiring points the plan never mentioned needing to touch. None of these would have been
caught by re-reading the plan for internal consistency, because it always read as
consistent — only a second, skeptical pass that actually opened the referenced source files
caught them. No principle added/removed/redefined — this lands as a Definition-of-Done gate
under the existing Development Workflow & Quality Gates section, the same shape v1.1.0 and
v1.2.0 used.
Templates & docs reviewed for consistency (v1.3.0):
  ✅ .specify/templates/plan-template.md — Constitution Check gate picks this up from this
     file; no structural edit required, though a plan author should expect a review pass
     between /speckit-plan and /speckit-tasks going forward.
  ✅ CLAUDE.md — SDD workflow section updated in the same commit to name this as a step
     between plan and tasks.
  ✅ specs/20260818-github-repo-integration/{spec,plan,research,data-model,contracts/*}.md —
     already carries the corrections this review produced, as the feature that prompted the
     amendment.
Deferred: this constitution does not name a specific model or tool for the review — model
identity changes over time and the constitution should not need amending every time it does.
"a more capable model than the one that authored the plan" is the durable criterion.

SYNC IMPACT REPORT (v1.2.0, 2026-08-18)
Version change: 1.1.0 → 1.2.0
Bump rationale: MINOR — materially expanded guidance: the single "Integration documentation"
bullet is widened into a four-part "Integration requirements" bullet set under Development
Workflow & Quality Gates (operator directive, 2026-08-18, raised while planning the GitHub
source-control integration feature, generalized to apply to every integration going forward):
(1) the existing docs-site setup guide requirement now explicitly requires a visual walkthrough
(annotated screenshots), not text alone; (2) a NEW requirement that an integration's read/query
surface MUST be exposed to agents through the platform's existing dynamic discovery mechanism
(the signal/plugin catalog) rather than hardcoded per-provider agent logic — an integration an
agent cannot dynamically discover is not Done; (3) a NEW requirement that every integration MUST
support triggering an incident, documented in a dedicated subsection of a "Triggering
Integrations" docs area; (4) a NEW requirement for one maintained, current "Integrations
Architecture" page on the docs site describing the shared connector/plugin/agent-access/
incident-triggering model, updated (not forked) as each integration is added. No principle
added/removed/redefined — all four land as Definition-of-Done gates under the existing
Development Workflow & Quality Gates section, in the same spirit as v1.1.0's addition.
Templates & docs reviewed for consistency (v1.2.0):
  ✅ .specify/templates/spec-template.md — FRs already express documentation/capability
     requirements; no structural change needed.
  ✅ .specify/templates/plan-template.md — Constitution Check gate picks the new items up
     from this file; no edit required.
  ✅ CLAUDE.md — engineering-foundations section updated in the same commit to mirror
     this requirement.
  ✅ specs/20260818-github-repo-integration/{spec,plan,research,data-model}.md — the
     in-flight GitHub integration feature that prompted this amendment is updated in the
     same commit to satisfy all four items itself, as the first feature built under it.
Known gap, recorded rather than silently ignored: item (3) is a going-forward Definition-of-Done
gate, not a retroactive rewrite — several existing integrations (AWS, Azure, GCP, Slack, Teams,
Telegram) do not currently have an incident-triggering path, and `TriggerSource`
(`libs/triggers`) does not yet cover every already-connected provider (a reconciliation already
tracked as story #320). Bringing existing integrations into compliance is a separate backlog
item, not blocked on or by this amendment.

SYNC IMPACT REPORT (v1.1.0, 2026-08-10)
Version change: 1.0.0 → 1.1.0
Bump rationale: MINOR — materially expanded guidance: new "Integration documentation"
requirement under Development Workflow & Quality Gates (operator directive, 2026-08-10,
following feature 079): an externally-facing integration is not Done without a
customer-facing setup guide on the public docs site, carried as an explicit FR in the
feature's spec. No principle added/removed/redefined.
Templates & docs reviewed for consistency (v1.1.0):
  ✅ .specify/templates/spec-template.md — FRs already express documentation requirements;
     no structural change needed.
  ✅ .specify/templates/plan-template.md — Constitution Check gate picks the new item up
     from this file; no edit required.
  ✅ CLAUDE.md — engineering-foundations section updated in the same commit to mirror
     this requirement.

PRIOR REPORT (v1.0.0)
Version change: (unratified template) → 1.0.0
Bump rationale: Initial ratification of the project constitution (first adoption).

Principles defined (7):
  I.   Buy/Adopt Over Build — Core-Only Engineering
  II.  Security & Multi-Tenant Isolation First
  III. Built for Scale & Statelessness From Day One
  IV.  Event-Sourced Truth & Immutable Auditability
  V.   Human-in-the-Loop for State-Changing Actions
  VI.  Monorepo & Framework Discipline (NestJS)
  VII. Spec-Driven, Test-Backed Delivery

Sections:
  Added: "Platform Constraints & Standards" (was [SECTION_2_NAME])
  Added: "Development Workflow & Quality Gates" (was [SECTION_3_NAME])
  Added: "Governance"

Templates & docs reviewed for consistency:
  ✅ .specify/templates/plan-template.md — generic "Constitution Check" gate references the
     constitution file; compatible, no edit required (this feature's plan.md already gates on
     these principles via PRODUCT_PLAN §14, which the constitution now formalizes).
  ✅ .specify/templates/spec-template.md — scope/requirement structure compatible; no mandatory
     section added or removed by this constitution.
  ✅ .specify/templates/tasks-template.md — principle-driven task types (security, audit,
     observability, scale/resilience, tests) are expressible; no edit required.
  ✅ CLAUDE.md — engineering foundations section already mirrors these principles (§14 source).
  ✅ specs/001-base-infrastructure/plan.md — Constitution Check section aligns 1:1.

Deferred TODOs: none. RATIFICATION_DATE set to initial adoption date (project is new).
-->

# Landfall Constitution

Landfall (the situation-room incident-response platform) is built around a conversation-first,
agentic core. This constitution defines the non-negotiable principles that govern how the
platform is designed, built, and operated. It supersedes ad-hoc practice and applies to every
feature specification, plan, task, and implementation.

## Core Principles

### I. Buy/Adopt Over Build — Core-Only Engineering

Build **only** Landfall's differentiated core: the conversation-driven generative incident room,
the agent crew, the portable dashboard contract, and the event-sourced incident backbone. For
every other capability — identity, provisioning, billing/payments, messaging, workflow
orchestration, secret storage, self-observability, container orchestration — the team MUST adopt
a proven open-source component (**CNCF-preferred** where infra-shaped) or a proven third-party
provider, rather than a bespoke build. Any plan that proposes building infrastructure plumbing
MUST first record which options were evaluated and why the chosen one was selected.

**Rationale**: Engineering effort is finite; it must compound on the differentiator, and
security/scale hardening is inherited for free from mature projects.

### II. Security & Multi-Tenant Isolation First

Security is a day-one, first-class concern — never a later hardening pass. Every protected action
MUST be authorization-checked before execution and MUST **default to deny**. The platform MUST
enforce role-based access control **plus** fine-grained, resource-scoped permissions. Enterprise
**OIDC** authentication and **SCIM** provisioning MUST be supported and configurable per tenant.
Tenants MUST be isolated with defense-in-depth such that no identity, token, or request scoped to
one tenant can read or modify another tenant's data (target: zero cross-tenant leakage). Secrets
MUST live in a dedicated secret store under least privilege — never in source or plaintext config.

**Rationale**: Landfall handles incidents (including security incidents) across many customer
organizations; a single isolation or authorization failure is catastrophic to trust.

### III. Built for Scale & Statelessness From Day One

Services MUST be **stateless** with respect to correctness; all durable and shared state lives in
external stores so any instance can serve any request. Inter-service and agent work MUST use
**asynchronous messaging** that buffers under load rather than synchronous fan-out. The system
MUST run as multiple replicas behind a load balancer and survive the loss of any single instance
without losing committed state. The **multi-tenant boundary MUST be designed in** even while
operating for a single tenant. No single-node assumptions are permitted.

**Rationale**: Retrofitting horizontal scale, async buffering, or tenancy is a rewrite; building
them in is cheap only at the start.

### IV. Event-Sourced Truth & Immutable Auditability

The incident **timeline (event log) is the source of truth**; current state is a **projection**
of that log, not an independently mutated record. Events MUST be appended immutably in a total
order with timestamp and actor, and state MUST be reconstructable (replayable) to any past point.
Every security-relevant and state-changing action MUST produce an **immutable, tamper-evident
audit entry** with actor, action, target, tenant, and outcome. Every agent claim MUST carry
**provenance** linking it to the query or data it came from — no unsourced assertions.

**Rationale**: Replay, audit-for-free, and postmortem-for-free depend on the log being
authoritative; provenance is what makes an agentic system trustworthy.

### V. Human-in-the-Loop: Agents Suggest, Humans Apply

Agents and automation **suggest**; humans **apply, outside Landfall**. Landfall records a
remediation as a suggestion (what to change, its blast radius, how to undo it, the evidence it
rests on) and records a human's statement that it was applied externally. Landfall MUST NOT offer
a way to approve or run a change, and automation MUST NOT write to production or mutate tenant
state, attended or not. Access to external systems is read-only, proxied, least-privilege, and
auditable. The one approval that exists is the comms gate: a stakeholder update drafted by an
agent is sent only after a human approves it.

**Rationale**: Landfall's product is the shared incident picture, not a runbook executor. Trust in
an agentic incident tool is front-loaded; a control that promises execution the product does not
perform forfeits it as surely as an unattended write would.

### VI. Monorepo & Framework Discipline (NestJS)

All backend services, the frontend, the CLI, shared contracts, and infrastructure configuration
MUST live in **one monorepo**. Each deployable service MUST be a **NestJS (TypeScript)** app with
shared code in monorepo libraries. Teams MUST use the framework's building blocks — Guards
(authn/authz), Interceptors (audit/tracing), Pipes (validation), typed configuration, CQRS for
the event-sourced core, health checks, rate limiting, and generated OpenAPI — rather than
reinventing them. A new service MUST inherit the common foundations (config, health, logging,
error handling, auth, tenant context, observability) without copying boilerplate.

**Rationale**: One repo enables atomic cross-cutting change; framework discipline keeps services
consistent, secure, and cheap to add.

### VII. Spec-Driven, Test-Backed Delivery

Features MUST follow the Spec-Driven Development flow (specify → clarify → plan → tasks →
implement) with review gates. Requirements and success criteria MUST be **testable and
measurable**. Published **contracts** (OpenAPI, SCIM, event, and realtime schemas) are
authoritative and MUST be kept in sync with implementation. CI MUST build, lint, and test every
change and gate merges on success. For agentic behavior, deterministic **scenarios double as
evals** (a regression suite) so a non-deterministic multi-agent system cannot silently regress.

**Rationale**: A conversation-first, multi-agent product regresses invisibly without measurable
specs, authoritative contracts, and continuous evals.

## Platform Constraints & Standards

- **Stack**: TypeScript/NestJS services; React frontend; PostgreSQL (event store + projections,
  tenant-isolated via row-level security) + Redis/Valkey + pgvector; Kubernetes runtime. Go is
  permitted for two, and only two, cases: (a) a narrow, profiled hot-path service, or (b) a
  distributed single-binary CLI tool an end user installs and runs directly (v1.5.0) — e.g.
  `landfall-cli`, where a static binary with no runtime dependency is itself the point. Neither
  case is a license for general-purpose backend or infrastructure code in Go.
- **Adopted components** (per Principle I): identity/SSO/magic-link via a proven IdP; fine-grained
  authz via a Zanzibar-style engine; billing/payments via a proven provider (no raw card data
  stored); async bus (CNCF-preferred); secrets via a secret manager; self-observability via
  OpenTelemetry + Prometheus/Grafana. Specific choices are recorded per-feature in `research.md`.
- **Generic-core discipline**: no org-specific or single-tenant assumptions may leak into core;
  the integration layer and UI/dashboard contract stay portable and tenant-agnostic.
- **Compliance readiness**: the audit trail, RBAC, approvals, and isolation are designed to
  support enterprise compliance evidence (e.g. SOC2/ISO) and regulatory clocks (e.g. GDPR
  breach-notification) as features build on this foundation.

## Development Workflow & Quality Gates

- **SDD lifecycle**: every non-trivial feature produces `spec.md`, `plan.md`, and `tasks.md`
  before implementation; the plan MUST include a **Constitution Check** that evaluates the design
  against these principles and justifies any deviation in a Complexity Tracking table.
- **Review gates**: spec and plan are reviewed before proceeding; unresolved high-impact
  ambiguities are clarified (`/speckit-clarify`) before planning.
- **Mandatory senior design review** (v1.3.0, operator directive 2026-08-18): before
  `/speckit-tasks` proceeds, `spec.md` and `plan.md` (and `research.md`/`data-model.md`/
  `contracts/` when present) MUST be reviewed by a model more capable than the one that authored
  them, explicitly instructed to verify the plan's reuse and mechanism claims against the actual
  source — not only to check internal consistency, which a confidently-wrong plan can pass while
  still being wrong. Every finding the review raises MUST be fixed, or explicitly and visibly
  deferred with a recorded reason, before proceeding. This is not optional polish: its first run
  (2026-08-18, the GitHub source-control integration feature) found seven must-fix errors — a
  cited agent-discovery mechanism that was only a design document, not shipped code; a credential
  model that didn't match how the real third-party auth works; a webhook design assuming a
  delivery topology the provider doesn't support; a reference to the wrong one of two
  same-named types; a cited dedup mechanism that was actually an unrelated ranking function; a
  nonexistent event name paired with a false "the payload is open" assumption that would have
  silently dropped the feature's own central data; and four unlisted hardcoded wiring points —
  none of which an internal-consistency read alone caught.
- **Definition of Done**: acceptance scenarios pass; contracts updated; authorization + audit
  cover the new action surface; observability (health/metrics/traces) present; CI green.
- **Integration requirements** (v1.2.0, operator directive 2026-08-18): a feature that adds or
  materially changes an externally-facing integration (a telemetry source, a cloud account type, a
  comms/paging provider, an auth provider, a source-control provider, …) is NOT Done unless ALL
  FOUR of the following hold, each carried as an explicit functional requirement in the feature's
  spec:
  1. **Dedicated setup documentation.** The public docs site carries its own customer-facing setup
     guide — page, route, navigation/index entry — with a **visual walkthrough (annotated
     screenshots)** of the connection flow, not text instructions alone. A capability a customer
     cannot discover, see, and self-serve is not shipped.
  2. **Dynamic agent access.** The integration's read/query surface MUST be exposed to the
     investigator agent through the platform's existing dynamic discovery mechanism (the
     signal/plugin catalog an agent enumerates at runtime) — never hardcoded per-provider agent
     logic or a special-cased tool. An agent must gain the capability automatically the moment the
     integration is connected, with no agent-side code change required per provider.
  3. **Incident triggering.** The integration MUST be able to open an incident from its own signal
     (an alert, a webhook, a critical event) — not read-only-observe alone — documented in its own
     subsection of a dedicated "Triggering Integrations" area of the docs site.
  4. **Architecture documentation.** The docs site maintains one current "Integrations
     Architecture" page describing the shared connector/plugin/agent-access/incident-triggering
     model; adding an integration updates this shared page rather than forking a parallel
     description of the same architecture.
  5. **Local runnability** (v1.4.0, operator directive 2026-08-19). The integration MUST be
     exercisable **locally, offline, without real third-party credentials** — a local
     mock/simulated signal source a developer can run against instead of the real provider.
     That local source MUST be seeded from real captured traffic/log structure wherever a real
     capture is feasible: a one-time, read-only recording taken against the real connected
     account (never a write/mutating call, never a credential committed to source), replayed
     thereafter — not a hand-guessed schema, since a guessed shape can silently drift from what
     the provider's real API actually returns. A local mock/replay path that was never grounded
     in a real capture is acceptable only when no real account access exists to capture from.

  **Rationale**: this platform's core differentiator is the agent crew investigating *in the
  conversation* (Principle I) across whatever the organization has connected — a connected system
  the agent cannot dynamically see, or that cannot itself raise an incident, is a second-class
  integration that undermines both the "agentic core" and the "any signal can start a war room"
  premises the product is built on. Item 5 extends this to development itself: an integration a
  developer cannot exercise without live third-party credentials either goes untested between
  releases or forces repeated credential-bearing testing against real accounts — the same tension
  the local-investigation-harness feature (specs/119-local-investigation-harness) exists to
  resolve for the agent's own behavior, generalized to every integration rather than left for each
  feature to rediscover on its own.
- **Buy-vs-build evidence**: any infrastructure capability introduced MUST cite the OSS/provider
  evaluation in `research.md` (Principle I).

## Governance

This constitution supersedes other practices where they conflict. 

- **Amendments** MUST be proposed as a change to this file with rationale, reviewed, and
  accompanied by a Sync Impact Report and any dependent template/doc updates.
- **Versioning** follows semantic versioning: **MAJOR** for backward-incompatible governance or
  principle removals/redefinitions; **MINOR** for a new principle/section or materially expanded
  guidance; **PATCH** for clarifications and non-semantic refinements.
- **Compliance review**: every plan's Constitution Check and every PR review MUST verify
  compliance with these principles; deviations require explicit, documented justification.
  Complexity that violates a principle without justification MUST be rejected.
- **Runtime guidance**: `CLAUDE.md` and per-feature `plan.md` provide the operational,
  day-to-day development guidance consistent with this constitution.

**Version**: 2.0.0 | **Ratified**: 2026-07-21 | **Last Amended**: 2026-09-03
