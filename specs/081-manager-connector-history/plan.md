# Implementation Plan: Manager Connector — Closed-Investigation History & Org-Wide Memory Access

**Branch**: `081-manager-connector-history` | **Date**: 2026-08-10 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `/specs/081-manager-connector-history/spec.md`

## Summary

Feature 042's hosted manager connector answers questions about **ongoing** incidents;
this feature extends the same connector — same OAuth grant model, same catalog, same
write gate — so a manager's assistant can also answer "what happened last month?" and
"have we seen this before?". Three new read-only capabilities (`list_closed_incidents`,
`query_org_memory`, `get_org_memory_summary`), an outcome-first reordering of the
existing brief for non-ongoing incidents, one genuine defect fix (`archived` classified
as `ongoing`), and alias coverage so the ChatGPT `search` veneer spans the new reads.
**Everything is a lens over existing state**: zero migrations, zero new tables, zero new
dependencies, zero new npm packages, and the org-memory reads are one-line delegations
to `OrgMemoryReadService` methods that already exist and already enforce admission.

## Technical Context

**Language/Version**: TypeScript (Node 20), NestJS — existing `apps/core-api` + pure lib `libs/mcp-gateway`
**Primary Dependencies**: `@modelcontextprotocol/sdk` (already adopted, 042), Prisma (existing), no additions
**Storage**: existing Postgres — `Incident` read-model columns + `TimelineEvent` (close time), `org_memory_entries` (054). No schema change.
**Testing**: Jest unit (pure lib folds/dispatcher), Testcontainers integration (`apps/core-api/test/integration/mcp-connector.integration-spec.ts` extended)
**Target Platform**: existing core-api deployment; gateway already `MCP_GATEWAY_ENABLED=true` on dev
**Project Type**: monorepo backend increment — `libs/mcp-gateway` (pure) + `apps/core-api/src/mcp-gateway` (reader) + `apps/core-api/src/org-memory` (read service, reused untouched)
**Performance Goals**: same posture as 042 — each capability ≤ 2 bounded DB queries; no unbounded scans
**Constraints**: read-only; write gate unchanged; display-ids only; byte-identical refusals; tenant-scoped under existing `SessionScope`
**Scale/Scope**: ~5 source files touched in `libs/mcp-gateway`, ~2 in `apps/core-api/src/mcp-gateway`; no web, no CLI, no infra change

## Constitution Check

| Principle | Verdict | Notes |
|---|---|---|
| I. Buy/Adopt over build | PASS | No new component. Reuses the MCP SDK (adopted in 042), 054's memory read service, existing Prisma read models. Explicitly does **not** build a second retrieval mechanism (054's keyword-relevance reused verbatim). |
| II. Security & tenant isolation | PASS | Every new read flows through 042's existing `resolveScope` (token family → live grant → path-org → active membership → scope). All queries run `withTenant` **and** carry an explicit `tenantId` filter (dev-RLS posture per OPEN-WORK). Refusal shapes unchanged and byte-identical. Incident-scoped grants gain no reach (research D5). |
| III. Stateless & scale-ready | PASS | Stateless per-request, any replica serves any request (042's FR-044 posture inherited). All reads bounded. |
| IV. Event-sourced truth | PASS | Close time is derived from `status.changed` timeline events, not a new column — the timeline stays the source of truth; the one place a projection column would have been convenient (closedAt) is deliberately not added (research D2). |
| V. Human-in-the-loop | PASS | Zero new writes. The non-read-only set remains exactly `acknowledge_incident` (FR-011/SC-007), asserted by the existing write-gate test extended to the new names. |
| VI. Monorepo & framework discipline | PASS | Pure logic in `libs/mcp-gateway`, I/O in the existing core-api module. No new app, no new lib. |
| VII. Spec-driven, test-backed | PASS | This artifact set; unit tests on every pure fold; integration coverage in the existing connector spec file. SC-009 pins existing tests passing unmodified except the archived-defect assertion. |

**Post-design re-check**: PASS — design introduced no violation; Complexity Tracking is empty.

## Project Structure

### Documentation (this feature)

```text
specs/081-manager-connector-history/
├── plan.md              # This file
├── research.md          # Phase 0 — decisions D1–D8
├── data-model.md        # Phase 1 — view shapes (no stored entities)
├── quickstart.md        # Phase 1 — local + dev verification walk
├── contracts/
│   └── mcp-capabilities.md  # The three new capabilities + alias/brief changes
└── tasks.md             # Phase 2 (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
libs/mcp-gateway/src/
├── tools.ts             # +3 read descriptors in READ_TOOLS; alias search description widened
├── types.ts             # +'archived' lifecycle; +ClosedIncidentView, MemoryMatchView,
│                        #  MemoryOverviewView; +3 ToolName members; IncidentReader +3 methods
├── mapping.ts           # dispatch the 3 new names (2 are incident-less like list_incidents);
│                        #  search alias merges memory matches
├── incident-ref.ts      # lifecycleOf move-target consumers only — resolution logic unchanged
└── brief.ts             # outcome-first section ordering when lifecycle !== 'ongoing'

libs/mcp-gateway/test/
├── tools.spec.ts        # catalog + write-gate invariant extended to new names
├── mapping.spec.ts      # dispatch, time-window validation, incident-scoped refusals
├── closed-list.spec.ts  # NEW — pure fold: close-time derivation, window filter, bound+hasMore
└── brief.spec.ts        # outcome-first ordering cases

apps/core-api/src/mcp-gateway/
├── incident-reader.ts   # lifecycleOf('archived') fix; listClosed(); queryMemory();
│                        #  memoryOverview() — delegating to OrgMemoryReadService
└── (module/service/controller untouched — no new route, no new wiring)

apps/core-api/test/integration/
└── mcp-connector.integration-spec.ts  # closed listing, memory reads, archived-demo case
```

**Structure Decision**: identical split to 042 — every decision that can be pure
(catalog, dispatch, folds, brief assembly) lives in `libs/mcp-gateway` with
infrastructure-free tests; the only I/O change is inside the existing
`McpIncidentReader`. `OrgMemoryReadService` is consumed as-is, untouched.

## Design at a glance

### The three new capabilities (contracts/mcp-capabilities.md has full schemas)

| Capability | Args | Answer | Bound |
|---|---|---|---|
| `list_closed_incidents` | `days?` (1–365, default 90), `from?`/`to?` ISO, `includeArchived?` (default false) | closed/resolved incidents, newest-closed first: display id, title, severity, startedAt, closedAt, duration, closure note | 20 rows + `moreBeyondBound` note |
| `query_org_memory` | `topic` (required, 2–200 chars) | admitted memory entries matching the topic: subjectKey, title, summary, confidence, source incident display ids | 054's existing limit (5) |
| `get_org_memory_summary` | none | 054's existing `OrgMemorySummary` shape verbatim (counts by status, notable subjects) | already bounded |

### The five load-bearing decisions (full rationale in research.md)

1. **Close time is folded from `status.changed` events, not a new column** (D2): the
   listing runs exactly two bounded queries — candidate rows by status, then one
   `timelineEvent.findMany` over those ids filtered to `status.changed` — and folds the
   latest closing transition per incident in a **pure, unit-tested function**
   (`deriveClosures` in `libs/mcp-gateway`). No migration, timeline stays the truth.
2. **`archived` becomes a first-class lifecycle** (D3): `lifecycleOf` maps it to
   `'archived'` (not `'closed'`), so the ongoing list excludes it (the defect fix), the
   closed list excludes it **by default** and labels it `synthetic/archived` when
   `includeArchived` is set — a demo incident never reads as a real past outage (FR-004).
3. **Memory reads are org-wide-grant only** (D5): an incident-scoped grant calling
   `query_org_memory`/`get_org_memory_summary` gets the existing fixed `not permitted`
   refusal shape; its memory access remains the already-shipped incident-anchored
   `get_org_history`. Closed listing under a pinned grant shows at most the pinned
   incident. No refusal reveals whether anything else exists.
4. **The brief gains an `outcome` block, first, for non-ongoing incidents** (D6): the
   existing deterministic resolution extraction (`status.changed` → resolved/closed)
   already computes it; `buildManagerBrief` orders it ahead of investigation content
   when lifecycle ≠ ongoing. No model call, byte-determinism preserved.
5. **FR-005 (old incidents resolve by exact reference) is asserted, not built** (D4):
   reading `lookup()` shows the 25-row bound applies to *matching* rows (the `where`
   already filters by number/phrase), so exact references resolve regardless of org
   size — a regression test pins it instead of new code.

### What deliberately does not change

- `mcp-gateway.module.ts`, `.controller.ts`, `.service.ts`, OAuth provider, token
  service, throttle guard: untouched — no new route, no new scope, no new flag.
- `OrgMemoryReadService` and everything in `libs/org-memory`: untouched (FR-009's
  admission guarantee is inherited, not re-implemented).
- The write gate: `isReadOnlyTool` gains three `true` names; the non-read-only set is
  byte-identical before and after (SC-007 test).
- `MCP_CHATGPT_COMPAT` stays a deployment flag, still default-off; flipping it on dev
  is an operator rollout step recorded in quickstart.md, not code.

## Complexity Tracking

*Empty — no constitution violations to justify.*
