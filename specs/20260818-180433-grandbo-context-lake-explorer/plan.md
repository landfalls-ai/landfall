# Implementation Plan: Grandbo Context Lake Explorer

**Branch**: `20260818-180433-grandbo-context-lake-explorer` | **Date**: 2026-08-18 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260818-180433-grandbo-context-lake-explorer/spec.md`

## Summary

Give feature 054's Org Memory a first-class, branded home ("Grandbo") in the app rail instead of an Org
Settings sub-tab; add client-side search/filter/group-by-subject over the entries the existing read paths
already return; let an org admin manually add a supplementary entry (054's existing nullable
`source_incident_id` already anticipates this — Story 3 is the first caller); and record + display, per
entry, which later incidents' investigations actually cited it (Story 4). Source-verified finding that
reshapes Story 4's scope: `OrgMemoryReadService`/`ports.orgMemory.query` (054 Story 2, `diagnosis.service.ts`)
is **never actually exposed as a callable tool** to the live Strands diagnosis agent — `buildTools()` /
`TOOL_NAMES` in `libs/diagnosis-agent/src/tools.mjs` is a test-asserted, exhaustive 8-tool inventory that does
not include it. Story 4 is a no-op forever unless this epic also wires org memory into the agent's real tool
set — see research.md R4 for the fix and its scope justification.

**Revised after the constitution's mandatory senior design review** (2026-08-18, source-verified against this
worktree by a more-capable-model pass — see "Senior Design Review" section below): 4 must-fix and 5 should-fix
findings were raised and are all resolved in this revision, most consequentially — the entries list was
previously admin-only with no member read path at all, which would have 403'd every non-admin the moment
Stories 1/2 shipped (fixed by a new member-gated `GET .../entries` route, research.md R14); a manually-created
entry would have shipped with no `tags`, making it permanently unreachable by search, the diagnosis agent, or
citation (fixed, research.md R11); "added by \<name\>" would have rendered as a raw email address for most
admins on a native (non-Keycloak) session (fixed, research.md R12); and the new tool would have been callable
but never actually invoked because `SYSTEM_PROMPT` was never updated to mention it (fixed, research.md R15).

## Technical Context

**Language/Version**: TypeScript (NestJS 10 backend, React 18 frontend); the diagnosis agent's tool layer is
plain ESM JavaScript (`libs/diagnosis-agent`, loaded via native dynamic import — R1 in research.md).
**Primary Dependencies**: `@nestjs/*`, Prisma (Postgres), `@tanstack/react-query`, `@strands-agents/sdk`
(diagnosis agent tool/model runtime), `zod` (contracts + tool input schemas).
**Storage**: PostgreSQL — extends feature 054's existing `org_memory_entries`/`org_memory_events` tables (new
nullable columns, no breaking change) and adds one new tenant-scoped, RLS-protected table,
`org_memory_citations`.
**Testing**: Jest (`apps/core-api`, `apps/web`), Node's built-in `node:test` + `assert` for
`libs/diagnosis-agent` (matches `tools.test.mjs`'s existing convention), Testcontainers integration suite for
the new migration + RLS policy.
**Target Platform**: Existing deployment — `core-api` (NestJS) + `web` (Vite SPA), no new deployable unit.
**Project Type**: Web application (NestJS backend + React frontend), inside the existing monorepo.
**Performance Goals**: No new performance target beyond spec.md SC-002 (sub-10s subject lookup at 50+
entries/10+ subjects) — met by client-side filtering per the Clarifications' explicit scope decision.
**Constraints**: Zero regression to 054's admission/corroboration/quarantine/tenant-isolation rules (spec.md
FR-018); zero change to `OrgMemoryReadService`'s shared read seam signature (R14) beyond what Story 4's
citation write requires; the diagnosis agent's tool inventory stays test-asserted and read/propose-only
(Constitution V) — a citation write is an internal audit record, not a new write-capable *tool* for the model.
**Scale/Scope**: 4 user stories, ~1 new DB table + ~3 new nullable columns, 1 new migration, ~4-6 new/changed
backend endpoints, 1 new diagnosis-agent tool wiring, a relocated + extended frontend page.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design (see bottom of this section).*

- **I. Buy/Adopt Over Build**: No new infrastructure. Search/filter/group is client-side over data already
  fetched through existing endpoints — no new search engine, index, or library evaluated-and-rejected because
  none is needed at this scale (SC-002's own numbers). PASS.
- **II. Security & Multi-Tenant Isolation**: Every new/changed endpoint and the new `org_memory_citations`
  table reuse 054's existing `withTenant`/RLS pattern verbatim (R2 in research.md) — same `FORCE ROW LEVEL
  SECURITY` + `tenant_id = current_setting('app.tenant_id', true)::uuid` shape as `org_memory_events`. The new
  manual-create endpoint reuses the exact admin-only `RequirePermission('admin', ...)` guard chain
  `OrgMemoryAdminController` already uses for correct/delete — no new permission tier. The new member-gated
  read route (R14, senior review M1 fix) widens WHO within a tenant may read `conflicted`/`downgraded`
  entries (any member, not just an admin) — this is a deliberate, spec-documented (FR-006) intra-tenant
  product decision, not a cross-tenant boundary change: RLS/tenant isolation is identical either way, `deleted`
  stays excluded from every non-admin-audit path (FR-007), and mutation (create/edit/delete) stays exclusively
  admin-gated, unchanged. PASS.
- **III. Built for Scale & Statelessness**: No new stateful service; citations are written through the same
  stateless NestJS request path as every other org-memory write. PASS.
- **IV. Event-Sourced Truth & Immutable Auditability**: A manual entry's creation is one more
  `memory.entry.created` `org_memory_events` row (actor `user:<id>`, `sourceIncidentId: null`) — reuses 054's
  existing append-only event log rather than inventing a second one. A citation is its own append-only fact
  (who/when/which incident) in the new table, never mutated. PASS.
- **V. Human-in-the-Loop**: Story 3's manual entry is a direct, attributed human assertion (not agent
  automation) — same trust class as an admin's existing correction. Story 4's citation write is system-authored
  telemetry about what the *read-only* diagnosis agent already does, not a new state-changing capability the
  agent gains — the agent still has zero write/execute tools (Constitution V, `TOOL_NAMES` stays read/propose-
  only; R4 adds a read tool + an internal citation record, not a write-capable one the model could abuse).
  PASS.
- **VI. Monorepo & NestJS**: All backend work lands in the existing `apps/core-api/src/org-memory` module;
  frontend in the existing `apps/web` app. No new service. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: This plan follows spec → clarify → plan → (senior review) →
  tasks → implement. New Jest suites for the manual-create endpoint, the citation write/read path, and the
  relocated page; a `node:test` update to `libs/diagnosis-agent/test/tools.test.mjs`'s exhaustive `TOOL_NAMES`
  assertion (required — that test fails the moment a tool is added, by design). PASS.
- **Integration requirements (v1.2.0)**: N/A — this epic adds no new externally-facing integration (telemetry
  source, cloud account type, comms/paging provider, auth provider, source-control provider). It is internal UI
  and internal agent-tool wiring over an existing internal data store. No docs-site FR required.

No violations. Complexity Tracking table is empty (see bottom).

## Project Structure

### Documentation (this feature)

```text
specs/20260818-180433-grandbo-context-lake-explorer/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/            # Phase 1 output
│   ├── grandbo-admin-api.md
│   └── grandbo-agent-tool.md
└── tasks.md              # Phase 2 output (/speckit-tasks — not this command)
```

### Source Code (repository root)

```text
libs/persistence/prisma/
├── schema.prisma                                   # extend OrgMemoryEntry, add OrgMemoryCitation
└── migrations/0042_org_memory_citations_and_manual/ # new migration

libs/org-memory/src/
├── types.ts        # + createdByName (NOT createdByUserId — R13) on MemoryEntry; + Citation types
└── index.ts         # computeTags already exported — createManual() reuses it (R11), no new pure helper

apps/core-api/src/org-memory/
├── org-memory.repository.ts          # + createManual() (incl. tags via computeTags(), name resolved
│                                         # from User — R12), + recordCitation(), + listCitations(),
│                                         # + listVisible() (non-deleted, member read — R14)
├── org-memory-admin.controller.ts    # + POST /o/:slug/memory (Story 3); existing admin GET unchanged
├── org-memory-summary.controller.ts  # + GET /o/:slug/memory/entries (member-gated, R14), +
│                                         # GET /o/:slug/memory/:entryId/citations (R3)
└── org-memory.module.ts              # exports: [OrgMemoryReadService, OrgMemoryRepository] (R16/S5 —
                                          # was OrgMemoryReadService only)

libs/diagnosis-agent/src/
├── tools.mjs           # + query_org_memory tool, APPENDED to the end of buildTools()'s return array
│                          # (never inserted mid-array — R16/S7, breaks 9 positionally-destructured tests)
├── system-prompt.mjs   # + a numbered step instructing the model to call query_org_memory (R15/M3 —
│                          # required, not optional: an unmentioned tool is empirically an uncalled one)
├── runner.mjs           # no change expected
└── test/tools.test.mjs  # TOOL_NAMES assertion updated (9 tools now; required by the test's own design)

apps/core-api/src/diagnosis/
└── diagnosis.service.ts  # + OrgMemoryRepository injected (now exported — R16/S5); ports.orgMemory.query
                             # extended with a fire-and-forget recordCitation() call per match

apps/web/src/
├── features/grandbo/                  # new — relocated + extended from features/org-memory/
│   ├── GrandboPage.tsx                # was OrgMemoryPanel.tsx; search/filter/group + canAdminister-
│   │                                     # driven add/edit/delete visibility (R14) added
│   ├── GrandboEntryDetail.tsx         # new — Story 4's source + cited-in backlinks, both as
│   │                                     # {incidentId, incidentDisplayId} pairs (R16/S9)
│   ├── AddMemoryEntryForm.tsx         # new — Story 3
│   ├── useGrandbo.ts                  # was useOrgMemory.ts; calls the new member GET .../entries route
│   │                                     # (R14) + create mutation + citations query
│   └── GrandboPage.test.tsx
├── lib/attribution.ts   # reused, not modified — GrandboEntryDetail renders createdByName through the
│                           # existing attributionLabel() (R13), not a bespoke string
├── shell/
│   ├── AppRail.tsx        # + RailLink for Grandbo
│   └── railSection.ts     # + 'grandbo' RailSection mapping
├── pages/OrgDashboardPage.tsx  # 'memory' SettingsSection removed; tab set gains 'grandbo' (R5)
└── api/org-memory.ts       # MemoryEntry interface gains createdByName + typed sourceIncidents pairs
                              # (NOT createdByUserId — R13); + createMemoryEntry(), + getMemoryEntryCitations(),
                              # + listVisibleMemoryEntries() (calls the new member route, R14)
```

Also touched: `apps/core-api/src/org-memory/org-memory.repository.ts`'s `toMemoryEntry` mapper and
`libs/org-memory/src/types.ts`'s `MemoryEntry` — the two other of the three independent places this shape is
declared (senior review N11; `apps/web/src/api/org-memory.ts` above is the third).

**Structure Decision**: Existing monorepo layout, no new app/lib. Backend changes stay inside
`apps/core-api/src/org-memory/` (054's existing module) plus one small, additive change to
`libs/diagnosis-agent` (the tool-wiring fix R4 requires) and its DI wiring in `apps/core-api/src/diagnosis/`.
Frontend work relocates `apps/web/src/features/org-memory/` to `apps/web/src/features/grandbo/` (rename, not a
rewrite — R6) and touches the two rail/nav files that own top-level navigation (`shell/AppRail.tsx`,
`shell/railSection.ts`) plus `pages/OrgDashboardPage.tsx`.

## Senior Design Review (constitution v1.3.0 gate)

Performed 2026-08-18 by a more-capable-model pass (Opus) against this worktree's actual source, per the
constitution's binding requirement. Verdict: did not pass as originally drafted — 4 must-fix, 5 should-fix, 3
nits. All are resolved in this revision (research.md R11-R16, and the corresponding edits to spec.md,
data-model.md, and both contracts files). Nothing was deferred.

| # | Severity | Finding | Resolution |
|---|---|---|---|
| M1 | must-fix | Entries list was admin-only; no member read path existed, so a non-admin visiting the new member-facing rail destination would 403 on load | New member-gated `GET /o/:slug/memory/entries` route (R14) |
| M2 | must-fix | `createManual()` set no `tags`, making a manual entry permanently unreachable by search/agent/citation | `createManual()` computes `tags` via the existing `computeTags()` (R11) |
| M3 | must-fix | `SYSTEM_PROMPT` never updated, so the model would have no instructed reason to call the new tool | Added a numbered `SYSTEM_PROMPT` step (R15) |
| M4 | must-fix | "added by \<name\>" sourced from `SessionUser.displayName`, which is Keycloak-only and `undefined` for a native session — would render as a raw email | Resolve the name from the `User` row instead (R12) |
| S5 | should-fix | `OrgMemoryRepository` not exported from `OrgMemoryModule`; the citation-write snippet couldn't compile | Added to `exports` (R16) |
| S6 | should-fix | `createdByUserId` would leak through the Edge-Bridge whole-entry-spread route | Kept server-side only; only `createdByName` crosses the wire, rendered via the existing `attributionLabel()` (R13) |
| S7 | should-fix | New tool inserted mid-array would break 9 positionally-destructured tests | Tool is appended to the end of `buildTools()`'s return array (R16) |
| S8 | should-fix | New-table decision's "reuse the append-only log" framing was in tension with putting citations in a second table, with the real alternative unweighed | Alternative (reusing `org_memory_events`) added with rejection rationale — per-entry `seq` contention (R2, R16) |
| S9 | should-fix | Citations returned as display-id-only (unlinkable); sources returned as raw-id-only (unlabelable) — inconsistent | Both now `{incidentId, incidentDisplayId}` pairs (R16, data-model.md) |
| N10 | nit | Overstated "every rail destination is `?tab=`" (integrations/security have dedicated route kinds); `&tab=` not `?tab=` | Wording corrected (R5) |
| N11 | nit | `MemoryEntry`'s shape is independently declared in 3 places, not just the web API client | All 3 now listed (R6, plan.md Project Structure) |
| N12 | nit | Marketing site still says "Org Memory," not "Grandbo" | Noted as an accepted, out-of-scope gap (spec.md Assumptions) |

## Complexity Tracking

*No Constitution Check violations — table intentionally empty.*
