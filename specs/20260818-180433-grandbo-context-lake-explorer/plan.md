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
  `OrgMemoryAdminController` already uses for correct/delete — no new permission tier. PASS.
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
├── types.ts        # + createdByUserId/createdByName on MemoryEntry; + Citation types
└── index.ts         # export new pure helpers if any (citation shaping is trivial — likely none needed)

apps/core-api/src/org-memory/
├── org-memory.repository.ts        # + createManual(), + recordCitation(), + listCitations()
├── org-memory-admin.controller.ts  # + POST /o/:slug/memory (Story 3)
└── org-memory-citation.controller.ts (new, or fold into admin/summary controller — see research.md R3)

libs/diagnosis-agent/src/
├── tools.mjs         # + query_org_memory tool (wires ports.orgMemory.query — currently dead wiring)
├── runner.mjs         # no change expected
└── test/tools.test.mjs # TOOL_NAMES assertion updated (required by the test's own design)

apps/core-api/src/diagnosis/
└── diagnosis.service.ts  # ports.orgMemory gains a citation callback the tool calls on a hit

apps/web/src/
├── features/grandbo/                  # new — relocated + extended from features/org-memory/
│   ├── GrandboPage.tsx                # was OrgMemoryPanel.tsx; search/filter/group added
│   ├── GrandboEntryDetail.tsx         # new — Story 4's source + cited-in backlinks
│   ├── AddMemoryEntryForm.tsx         # new — Story 3
│   ├── useGrandbo.ts                  # was useOrgMemory.ts; + create mutation, + citations query
│   └── GrandboPage.test.tsx
├── shell/
│   ├── AppRail.tsx        # + RailLink for Grandbo
│   └── railSection.ts     # + 'grandbo' RailSection mapping
├── pages/OrgDashboardPage.tsx  # 'memory' SettingsSection removed; tab set gains 'grandbo' (or a
│                                 # dedicated route — see research.md R5 for the chosen approach)
└── api/org-memory.ts       # + createMemoryEntry(), + getMemoryEntryCitations()
```

**Structure Decision**: Existing monorepo layout, no new app/lib. Backend changes stay inside
`apps/core-api/src/org-memory/` (054's existing module) plus one small, additive change to
`libs/diagnosis-agent` (the tool-wiring fix R4 requires) and its DI wiring in `apps/core-api/src/diagnosis/`.
Frontend work relocates `apps/web/src/features/org-memory/` to `apps/web/src/features/grandbo/` (rename, not a
rewrite — R6) and touches the two rail/nav files that own top-level navigation (`shell/AppRail.tsx`,
`shell/railSection.ts`) plus `pages/OrgDashboardPage.tsx`.

## Complexity Tracking

*No Constitution Check violations — table intentionally empty.*
