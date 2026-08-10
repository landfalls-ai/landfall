# Implementation Plan: Org Memory (Per-Organization Institutional Memory)

**Branch**: `054-org-memory` | **Date**: 2026-08-07 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/054-org-memory/spec.md`

## Summary

Close the loop between incidents: when an incident closes, extract its **already-corroborated** facts
(reusing feature 034's classification and feature 029's quarantine exclusion verbatim — no second trust
judgment) into a per-organization, event-sourced memory keyed by subject (a service, a dependency, a
recurring alert pattern, a vendor, a runbook), not by incident. That memory is then available — strictly as
an on-demand, best-effort, never-blocking lookup, not injected context — to the diagnosis agent, the
chat-reactive agent, and the hosted MCP brief, and is fully visible/correctable by an org admin. Downgrades
(a fact later found wrong) mark an entry superseded; they never delete it, because the record of a corrected
wrong turn is itself the point.

Technical approach: two new tenant-scoped, RLS-protected tables (`org_memory_events` as the append-only
source of truth, `org_memory_entries` as its current-state projection — migration `0030_org_memory`); a new
`libs/org-memory` (pure classification/relevance-matching logic, no I/O) + `apps/core-api/src/org-memory/`
(the extraction/downgrade listener, the read service, the admin controller); integration points into
existing modules (`diagnosis.service.ts`'s `ports` object, `chat-reaction.service.ts`'s post-filter
derivation, `libs/mcp-gateway`'s tool catalog + brief, and a new `apps/web` admin settings panel). No new
external dependency, no new service, no feature flag (this reads only Landfall's own already-corroborated
data and writes only to its own new tables — unlike 040/051 there is no external-egress or sensitive-media
posture requiring a kill switch).

Two additions surfaced after the initial plan, both grounded before being written in: **Story 7** gives a
team member's own connected coding agent (the `landfall` CLI / Edge Bridge) read-only access to
organizational history plus an org-wide summary — this is a **cross-repo** addition, since feature 050
already extracted that CLI into the separate public `landfalls-ai/landfall-cli` repository (R13); the
monorepo-side endpoints ship independently of that repo's own release cadence. **Story 8** adds a section to
the public marketing site (`apps/marketing` — not `apps/landing`, which turned out to be a bare,
sectionless splash screen with nothing to extend, R15) representing this feature in the site's existing
voice and design system, with zero new visual language introduced.

## Technical Context

**Language/Version**: TypeScript, Node.js (matches `apps/core-api`)
**Primary Dependencies**: NestJS (`@nestjs/cqrs` for the event-sourced write path, `@nestjs/config` for the
query-timeout setting), Prisma (`libs/persistence`), existing NATS event bus for the extraction/downgrade
listener (same subscription mechanism as `ChatReactionService`) — zero new npm dependencies.
**Storage**: PostgreSQL, two new RLS-protected tables (`org_memory_events`, `org_memory_entries`) per
`data-model.md`; no new datastore.
**Testing**: Jest unit tests for `libs/org-memory`'s pure logic (classification reuse, relevance matching,
state-machine transitions); a Testcontainers integration spec
(`apps/core-api/test/integration/org-memory.integration-spec.ts`) covering extraction-on-close, quarantine
exclusion, tenant isolation (adversarial, per 043's pattern), downgrade, conflict, and admin
correct/delete — matching this codebase's existing convention of a real-Postgres integration suite per
feature.
**Target Platform**: Same as every other core-api feature — containerized NestJS service on the existing AWS
deployment (035/039).
**Project Type**: Monorepo library + core-api module addition (no new deployable app — Constitution
Principle VI).
**Performance Goals**: Extraction is asynchronous and off the request path (event-reactive, like chat
reaction) — no user-facing latency budget. The on-demand read path (`ports.orgMemory.query`,
`get_org_history`) MUST resolve or time out within a bound short enough to be imperceptible against normal
investigation pacing (SC-001) — a specific `ORG_MEMORY_QUERY_TIMEOUT_MS` default is a P1-implementation
decision, not a spec-level number, since spec.md deliberately does not prescribe implementation figures.
**Constraints**: Zero perceptible added latency to diagnosis/chat when memory is absent, slow, or erroring
(FR-008) — enforced structurally per R8, not by convention. Zero cross-tenant leakage (FR-005) — enforced by
RLS + `withTenant`, verified adversarially per 043's pattern.
**Scale/Scope**: Per-organization memory grows with closed-incident volume; no scale target beyond "same
order of magnitude as incidents per org," which this platform already handles.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design — no changes required either
pass.*

- **I. Buy/Adopt Over Build** — PASS. Evaluated and rejected Mem0/Zep/Letta/MemGPT (R6): each is a separate
  stateful service with no RLS-equivalent multi-tenant story, versus reusing the already-adopted,
  already-proven Postgres+RLS substrate. Also explicitly deferred embeddings (R7) rather than introducing a
  new embedding-provider dependency for a retrieval refinement nothing yet demonstrates is needed.
- **II. Security & Multi-Tenant Isolation First** — PASS. Both new tables `FORCE ROW LEVEL SECURITY` with
  the standard tenant policy (data-model.md); all access through `withTenant()`; admin-only
  correct/delete via the existing RBAC+CASL mechanism (R11), not a new permission tier; MCP exposure reuses
  the existing scope/read-only/catalog gate (R9) rather than adding a parallel one.
- **III. Built for Scale & Statelessness From Day One** — PASS. The extraction/downgrade listener is
  stateless (event-reactive, at-most-once via an event-sourced marker on the *source incident's own*
  timeline — R3 — not an in-memory or single-instance lock); horizontally replicable exactly like
  `ChatReactionService` already is.
- **IV. Event-Sourced Truth & Immutable Auditability** — PASS by construction, not by convention:
  `org_memory_events` is the append-only source of truth, `org_memory_entries` is a projection over it
  (R4) — the identical relationship the rest of this codebase already has between an incident's timeline and
  its current state, applied one level up. Every entry's provenance traces to a specific source incident and
  (where applicable) a specific source claim (`source_claim_ref`).
- **V. Human-in-the-Loop for State-Changing Actions** — **Not directly triggered, reasoning recorded
  anyway**: this principle targets unattended actions against production/tenant *infrastructure*
  (rollback, scale, failover, …). Org Memory's automated writes only *record*, inside Landfall's own
  bookkeeping, facts that already passed through existing human-gated corroboration (034) and quarantine
  (029) processes — it is a projection of already-approved conclusions, not a new unattended-write risk. The
  one place this principle's spirit is directly load-bearing is FR-011/Story 5: a *conflicting* new fact is
  never auto-resolved, exactly the "propose, don't decide unattended" posture this principle requires,
  applied to Landfall's own knowledge rather than a customer's infrastructure.
- **VI. Monorepo & Framework Discipline (NestJS)** — PASS. `libs/org-memory` + `apps/core-api/src/org-memory/`,
  no new deployable app, standard Nest Guards/Interceptors/`@nestjs/config` throughout. Story 7's cross-repo
  piece (`landfall-cli`) is **not a new deviation** — it rides the already-accepted, already-justified
  exception recorded in feature 050's own plan (a public, unauthenticated-installable CLI cannot be served
  from this private monorepo); this feature only adds two tools to that already-external repo, the same way
  any other consumer of it would.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. This plan; `tasks.md` next; a Testcontainers
  integration spec is a Definition-of-Done item, matching every prior feature's convention.

No Complexity Tracking entries required — no principle is violated.

## Project Structure

### Documentation (this feature)

```text
specs/054-org-memory/
├── plan.md              # This file
├── research.md          # Phase 0 output — R1–R15
├── data-model.md         # Phase 1 output — org_memory_events / org_memory_entries
├── quickstart.md         # Phase 1 output — manual verification runbook
├── contracts/
│   ├── admin-api.md          # Story 6 REST surface
│   ├── mcp-tool.md           # Story 4 MCP tool + brief field
│   ├── agent-ports.md        # Stories 2 & 3 internal read seams
│   ├── edge-bridge-tool.md   # Story 7 — cross-repo (this monorepo's half + landfall-cli's half)
│   └── marketing-section.md  # Story 8 — content/design contract, apps/marketing
└── tasks.md              # Phase 2 output (/speckit-tasks — not this command)
```

### Source Code (repository root)

```text
libs/org-memory/                          # NEW — pure logic, no I/O
├── src/
│   ├── types.ts                          # OrgMemoryEntry, OrgMemoryEvent, Confidence (re-exported from
│   │                                      # libs/mcp-gateway, not redefined — R1), status state machine
│   ├── extraction.ts                     # pure: incident timeline -> proposed entry writes, reusing
│   │                                      # excludeQuarantined/admittedOnly/classifyClaims (R1)
│   ├── relevance.ts                      # tag/keyword matching for retrieval (R7) — same shape as
│   │                                      # libs/triggers/src/similarity.ts's keyword-overlap approach
│   └── downgrade.ts                      # pure: does a vetting-decision event invalidate a recorded
│                                          # source_claim_ref (R5)?
└── test/                                 # unit tests — no infra required

apps/core-api/src/org-memory/             # NEW module
├── org-memory.module.ts
├── org-memory-extraction.service.ts      # event-reactive listener (R3), mirrors ChatReactionService shape
├── org-memory-downgrade.service.ts       # event-reactive listener (R5)
├── org-memory-read.service.ts            # used by ports.orgMemory, chat-reaction, and the MCP tool
└── org-memory-admin.controller.ts        # Story 6 — contracts/admin-api.md

apps/core-api/src/diagnosis/
├── diagnosis.service.ts                  # MODIFIED — add ports.orgMemory (R8), ~line 133-217
└── chat-reaction.service.ts              # MODIFIED — add org-history lookup after existing filter, ~line 158

libs/mcp-gateway/src/
├── tools.ts                              # MODIFIED — new READ_TOOLS entry (Story 4)
├── mapping.ts                            # MODIFIED — new dispatchTool case
└── brief.ts                              # MODIFIED — new BriefInput.orgHistory field

apps/core-api/src/mcp-gateway/
└── incident-reader.ts                    # MODIFIED — new getOrgHistory method

libs/persistence/prisma/migrations/
└── 0030_org_memory/migration.sql         # NEW — org_memory_events, org_memory_entries, RLS policies

apps/core-api/test/integration/
└── org-memory.integration-spec.ts        # NEW — Testcontainers suite (quickstart.md is its narrative form)

apps/web/src/features/org-memory/          # NEW — Story 6's UI (R12)
├── useOrgMemory.ts                        # React Query hook: list + correct + delete, mirrors
│                                           # features/integrations/useIntegrations.ts exactly
├── OrgMemoryPanel.tsx                     # list + status/confidence badges (mirrors VettingPanel.tsx's
│                                           # doc-row shape) + inline edit form (mirrors ProviderDetail.tsx)
└── OrgMemoryPanel.test.tsx                # Jest, renderToStaticMarkup + jest.mock('../../api', …) — matches
                                            # this app's no-jsdom convention (R12)

apps/web/src/pages/OrgDashboardPage.tsx    # MODIFIED — new settingsSection entry, alongside
                                            # general/members/security/billing (R12 — no new route)

apps/web/src/api/org-memory.ts             # NEW — thin fetchJson/fetchVoid wrapper, matches api/integrations.ts

apps/web/test/e2e/
└── org-memory.e2e.ts                      # NEW — Playwright: admin browses/edits/deletes an entry end to end

apps/core-api/src/org-memory/               # (same module as above, additional surface)
└── org-memory-summary.controller.ts        # NEW — Story 7: GET /o/:slug/memory + /o/:slug/incidents/:id/memory
                                             # member-gated, reused by Edge Bridge (R14) — contracts/edge-bridge-tool.md

libs/org-memory/src/
└── summary.ts                              # NEW — pure computeOrgMemorySummary() fold, mirrors
                                             # libs/org-metrics's computeOrgMetrics() shape (R14)

# --- separate repository: landfalls-ai/landfall-cli (feature 050's extraction target) ---
# src/tools.mjs   — MODIFIED (upstream): + get_org_memory, get_org_memory_summary
# src/client.mjs  — MODIFIED (upstream): + org-scoped base-URL builder alongside the existing
#                   incident-scoped one (R14) — the one genuinely new structural piece there
# Released via feature 050's existing manual tag/sha256/Formula-bump runbook, not new CI (R13).
# apps/core-api/package.json — bumped only if/when an integration test needs the new tool live.

apps/marketing/src/
└── App.tsx                                 # MODIFIED — one new <section>, ORG_MEMORY_STEPS constant,
                                             # existing ds/ primitives only (R15) — contracts/marketing-section.md
```

**Structure Decision**: Standard monorepo library-plus-module addition (no new deployable app), plus one
cross-repo addition and one marketing-site addition, both scoped tightly:

- All new persistent state lives in two migration-`0030` tables (`libs/persistence`); every core-api touched
  file is a small, additive change to an existing seam (R1/R8/R9) rather than a new subsystem.
- The `apps/web` addition (Story 6) follows the newest existing convention in that app (feature 048's
  React-Query-based integrations panel, R12), needing one genuinely new shared component (a
  list-with-badges-and-inline-edit shape) since no existing component combines both — ordinary UI work, not
  a Complexity Tracking item.
- Story 7 is the one piece that reaches outside this monorepo (`landfall-cli`, R13) — sequenced so the
  monorepo-side endpoints are independently shippable ahead of that repo's own release.
- Story 8 touches only `apps/marketing`, reusing its existing design system with zero new primitives (R15).

No entry needs Complexity Tracking: the cross-repo reach in Story 7 extends an already-justified,
already-accepted deviation (feature 050), not a new one.

## Complexity Tracking

*No entries — Constitution Check above shows no unjustified violation.*
