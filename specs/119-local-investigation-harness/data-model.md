# Data Model: Local Investigation & Validation Harness

No new persisted entities, no new Prisma models, no new migration. This feature introduces
zero new database schema — see `research.md` R8. The entities below are either (a) purely
in-memory/runtime constructs the harness script uses to organize its own work, or (b)
already-existing, already-shipped entities the harness reads/writes through their existing
real API surface.

## Runtime constructs (harness-internal, not persisted)

### Scenario
A named, code-defined fixture (`libs/simulation/src/scenarios/*.ts`) describing one
incident's baseline→fault→recovery shape and its true root cause, used to materialize a
fresh incident's telemetry without a real outage.

| Field | Type | Notes |
|---|---|---|
| `key` | string | Registry key in `SCENARIOS` (`libs/simulation/src/scenarios/index.ts`) |
| `phases` | ordered list | baseline / fault / recovery, each a set of metric series + log lines + change events |
| `rootCause` | string | The scenario's known-true cause, used by the harness to assert Beacon's hypothesis is substantively correct, not just present |

### Run
One execution of the harness against one scenario.

| Field | Type | Notes |
|---|---|---|
| `runId` | string | Locally generated, used to namespace the throwaway org/incident this run creates |
| `scenarioKey` | string | Which scenario this run used |
| `startedAt` / `endedAt` | timestamp | Wall-clock bounds of the whole run |
| `checks` | list of Check | Every check attempted during this run |

### Check
One independently pass/fail-able validation performed during a run.

| Field | Type | Notes |
|---|---|---|
| `name` | string | e.g. `investigation-concluded`, `dashboard-widgets-match-scenario`, `dashboard-live-update`, `chat-reply`, `investigator-reads-findings`, `investigator-contribution-visible`, `org-memory-cited`, `org-memory-citation-visible` |
| `status` | `pass` \| `fail` | |
| `expected` / `observed` | string | Free-text detail sufficient to diagnose a failure without re-running (FR-014) |
| `durationMs` | number | For diagnosing timeout-related failures against the FR-005/007/008 budgets |

### Report
The Run's full set of Checks plus a summary, written to a local file and printed
(`research.md` R7). Not committed to git; a build artifact of a run, not a spec deliverable.

## Existing entities this feature reads/writes through their real API (no schema change)

### Incident / Timeline event
Already-shipped, event-sourced (Constitution Principle IV). The harness creates one
incident per run and appends real events to it (including the `chat.message` event for
User Story 3) through the existing `apps/core-api/src/incidents` API — no new event types
introduced.

### Dashboard / Widget
Already-shipped (`apps/core-api/src/dashboards`). The harness reads the incident's
dashboard through the existing `GET .../dashboard` endpoint; it does not define a new
widget shape.

### OrgMemoryEntry
Already-shipped (`libs/persistence/prisma/schema.prisma:1026`, Grandbo epic). The harness
either waits for one to be produced automatically by Story 1's investigation, or creates
one via the existing `POST /o/:slug/memory` admin endpoint — see spec.md Assumptions.

### OrgMemoryCitation
Already-shipped (`schema.prisma:1086`, migration `0042`). The harness never writes this
directly — it is written by `diagnosis.service.ts`'s existing fire-and-forget
`recordCitation` call as a side effect of Story 5's second investigation calling
`query_org_memory`. The harness only *reads* it back via the existing
`GET /o/:slug/memory/:entryId/citations` endpoint to assert FR-013.

## State transitions

None new. The harness observes the existing investigation lifecycle
(`agent.run.started` → `agent.run.concluded` / `agent.run.gaveup` / diagnosis run failed,
per `apps/core-api/src/diagnosis/diagnosis.service.ts`) rather than defining a new one.
