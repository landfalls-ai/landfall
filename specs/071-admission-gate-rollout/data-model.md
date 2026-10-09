# Phase 1 Data Model: Enable the Admission Gate Safely

This feature introduces **no new schema, table, column, or event type**. It
documents the existing entities its test coverage and runbook exercise, so
the task breakdown has an unambiguous reference for "what already exists"
versus "what this spec adds" (spec.md's FR-008 boundary).

## Existing entities this feature exercises (unchanged)

### `GateMode` (`libs/vetting/src/types.ts` via `admission-gate.service.ts`)

```
type GateMode = 'off' | 'shadow' | 'on'
```

- `off`: `gateEnabled: false`. Every claim is treated as admitted (feature 034's
  pre-existing pass-through behavior).
- `shadow`: `gateEnabled: false` (enforcement is off), but the real bars are
  evaluated in parallel and the would-be-excluded set is reported via
  `ShadowExclusion[]` / logged as `admission.shadow.would-exclude`. Not
  persisted anywhere beyond the log line and the web badge.
- `on`: `gateEnabled: true`. Claims that have not crossed their class's bar
  are excluded from agent-facing context (diagnosis, chat-reaction, edge
  reads, and — per this spec's US1 — the manager brief).

### `Organization.admissionPolicy` (Prisma JSON column, existing)

```
StoredAdmissionPolicy {
  enabled?: boolean            // legacy; superseded by `mode` when both present
  mode?: GateMode
  enabledAt?: string           // ISO timestamp; stamped on first non-off write, preserved after
  kinds?: Partial<Record<EngagementKind, Partial<AdmissionPolicy>>>  // tighten-only overrides
}
```

This spec's tests read and write this column directly (Decision 2 in
research.md) to seed each gate-mode test case; it does not add a field to it.

### `EffectiveGate` (return type of `AdmissionGateService.effectiveGate`, existing)

```
EffectiveGate {
  policy: AdmissionPolicy
  gateEnabled: boolean   // false for BOTH 'off' and 'shadow'
  mode: GateMode
  gateEnabledAt?: string
}
```

This is the value every brief-assembly call site (`incident-reader.ts`,
lines ~288, ~462) already branches on. This spec's US1 tests assert on the
**brief's output**, not on this type directly — but the plan.md Technical
Context's "no production code change" constraint (FR-008) depends on this
type's shape not needing to change for the tests to be written.

### `ShadowReportRecord` (`apps/core-api/src/vetting/shadow-report.ts`, existing)

```
ShadowReportRecord {
  event: 'admission.shadow.would-exclude'
  slug: string
  incidentId: string
  boundary: 'diagnosis' | 'chat-reaction' | 'edge-timeline'
  viewerKind?: string
  count: number
  seqs: number[]
  byClass: Record<string, number>
  missing: Record<string, number>   // keys: corroborators, memberCorroborator,
                                     //       humanInChain, verification, contradiction
}
```

This is the raw material the friction-measurement method (US2,
`contracts/friction-measurement-method.md`) documents how to query and read.
Note `boundary` does not currently include a manager-brief/MCP value — see
Assumptions below.

## New artifacts this feature adds (documents, not data)

- **Rollout/rollback runbook** (`contracts/admission-gate-runbook.md`): a
  document, not a data entity. No schema.
- **Friction-measurement method** (`contracts/friction-measurement-method.md`):
  a document, not a data entity. No schema.

## Assumption carried from spec.md, restated for implementers

If US1's new tests find that the manager brief's admission-gate check does
**not** emit its own `ShadowReportRecord` with a `boundary` value describing
itself (i.e., shadow-mode friction data from brief reads is invisible to the
friction-measurement method), that is a real, separate, out-of-scope gap —
record it as a follow-up in this spec's `quickstart.md` rather than silently
expanding this spec's scope to add a fourth `boundary` value (which would be
a production code change, forbidden by FR-008).
