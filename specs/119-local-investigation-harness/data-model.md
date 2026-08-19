# Data Model: Local Investigation & Validation Harness

No new persisted entities, no new Prisma models, no new migration (research.md R8). The
entities below are either (a) purely in-memory/runtime constructs the harness script uses
to organize its own work, or (b) already-existing, already-shipped entities the harness
reads/writes through their existing real API surface.

**Revision note (2026-08-19, post senior design review)**: `Check`/`Report` are reshaped
to reuse `@landfall/incident-sim`'s existing `PitfallAssertion`/`HarnessRun` field
conventions (research.md R10) instead of the original draft's own invented shape.
`Scenario.rootCause` is now explicitly called out as a **new field on an existing shared
type** (`libs/simulation/src/model.ts`), not an already-existing one — the original draft
implied it already existed. A new `Scenario.expectedWidgetKinds` field is added, since
nothing in the original draft gave FR-006's check anywhere to read its expectations from.
`Run`'s org/incident scoping is corrected to resolve a contradiction the review found
between this file and quickstart.md.

## Runtime constructs (harness-internal, not persisted)

### Scenario
A named, code-defined fixture (`libs/simulation/src/scenarios/*.ts`) describing one
incident's baseline→fault→recovery shape and its true root cause, used to materialize a
fresh incident's telemetry without a real outage.

| Field | Type | Notes |
|---|---|---|
| `key` | string | Registry key in `SCENARIOS` (`libs/simulation/src/scenarios/index.ts`) |
| `phases` | ordered list | baseline / fault / recovery, each a set of metric series + log lines + change events — **already exists** on `Scenario` (`libs/simulation/src/model.ts`) |
| `rootCause` | string | **New field** added to the existing shared `Scenario` type in `libs/simulation/src/model.ts` (it does not exist there today — verified; the type currently holds `{ key, entity, phases }` only) — the scenario's known-true cause, used by the harness to assert Beacon's hypothesis is substantively correct, not just present |
| `expectedWidgetKinds` | string list | **New field**, same file — the widget kinds FR-006 expects for this scenario (e.g. `['chart', 'stat', 'logView']`), since nothing in the existing `Scenario` type carries this and FR-006 has nowhere else to read an expectation from |

Widening `SCENARIOS`' factory type away from the CloudFront-specific `CloudFront5xxOptions`
signature (`libs/simulation/src/scenarios/index.ts:24`) to accommodate the new scenarios is
part of this same touch — flagged explicitly here since plan.md's file list must include
`libs/simulation/src/model.ts` as an edited file, not just new scenario files.

### Run
One execution of the harness against one scenario.

| Field | Type | Notes |
|---|---|---|
| `runId` | string | Locally generated, used to namespace the incident this run creates |
| `orgSlug` | string | The throwaway organization this run operates in — **reused across every run in a harness session by default** (not fresh per run); User Story 5 specifically requires its two runs share one organization, since org memory is tenant-scoped |
| `incidentId` | string | **Always fresh per run** — this, not the organization, is what FR-017's isolation guarantee is actually about |
| `scenarioKey` | string | Which scenario this run used |
| `startedAt` / `endedAt` | timestamp | Wall-clock bounds of the whole run |
| `checks` | list of Check | Every check attempted during this run |

### Check
One independently pass/fail-able validation performed during a run. Field shape adopted
directly from `@landfall/incident-sim`'s `PitfallAssertion` (`libs/incident-sim/src/types.ts:21-27`)
rather than invented in parallel (research.md R10).

| Field | Type | Notes |
|---|---|---|
| `id` | string | e.g. `investigation-concluded`, `dashboard-widgets-match-scenario`, `dashboard-live-update`, `chat-reply`, `investigator-reads-findings`, `investigator-contribution-visible`, `org-memory-cited`, `org-memory-citation-visible` |
| `verdict` | `'pass'` \| `'fail'` | Matches `PitfallAssertion.verdict` exactly |
| `evidence` | `{ seq?: number; dbRow?: { table: string; id: string } }` | Matches `PitfallAssertion.evidence` — every verdict, pass or fail, MUST carry at least one concrete reference (a timeline `seq` or a DB row), not just a free-text description (FR-014's "diagnosable without re-running", strengthened by this reuse) |
| `shortfall` | `string \| null` | Human-readable reason on `fail`; `null` on `pass` — matches `PitfallAssertion.shortfall` |
| `durationMs` | number | Addition beyond `PitfallAssertion` (that library has no timing concept) — for diagnosing timeout-related failures against the FR-005/007/008 budgets |
| `genuineEvidence` | boolean | Addition for FR-018 (anti-vacuity) — true only if the check observed scenario-specific agent-produced evidence, not merely an absence of error; a check MUST NOT report `verdict: 'pass'` with `genuineEvidence: false` |

### Report
The Run's full set of Checks plus a summary, written to a local file (under
`libs/diagnosis-agent/local-harness/.runs/`, gitignored — research.md R7) and printed.
Rendered via a `formatLedger`-style function, same convention as
`@landfall/incident-sim`'s `formatLedger` (`libs/incident-sim/src/index.ts:48-56`). Not
committed to git; a build artifact of a run, not a spec deliverable.

## Existing entities this feature reads/writes through their real API (no schema change)

### Incident / Timeline event
Already-shipped, event-sourced (Constitution Principle IV). The harness creates one
incident per run by firing the scenario's real trigger (research.md R2 — not a bare
`POST /o/:slug/incidents`) and appends real events to it (including the `chat.message`
event for User Story 3) through the existing `apps/core-api/src/incidents` API — no new
event types introduced.

### Agent-built widget (`agent.widget.*` timeline events)
Already-shipped (`apps/core-api/src/diagnosis`, feature 005). The harness reads these
directly off the incident's timeline (research.md R2a) — **not** the separate
`GET .../dashboard` projection, which only reflects manually-built dashboard versions and
404s for a purely agent-driven incident.

### OrgMemoryEntry
Already-shipped (`libs/persistence/prisma/schema.prisma:1026`, Grandbo epic). The harness
creates one via the existing `POST /o/:slug/memory` admin endpoint after Story 5's first
run (spec.md Assumptions — the harness's own deterministic contribution, not reliance on
automatic extraction).

### OrgMemoryCitation
Already-shipped (`schema.prisma:1086`, migration `0042`). The harness never writes this
directly — it is written by `diagnosis.service.ts`'s existing fire-and-forget
`recordCitation` call as a side effect of Story 5's second investigation calling
`query_org_memory`. The harness only *reads* it back via the existing
`GET /o/:slug/memory/:entryId/citations` endpoint to assert FR-013 — not a direct Prisma
query (research.md R8 — a bare Prisma read of this table returns zero rows under FORCE
RLS unless tenant context is set correctly, which the existing API endpoint already
handles).

## State transitions

None new. The harness observes the existing investigation lifecycle
(`agent.run.started` → `agent.run.concluded` / `agent.run.gaveup` / diagnosis run failed,
per `apps/core-api/src/diagnosis/diagnosis.service.ts`) rather than defining a new one.
