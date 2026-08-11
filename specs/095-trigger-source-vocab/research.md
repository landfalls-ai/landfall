# Research: One Trigger-Source Vocabulary

## Current state (verified against the live code, not the issue snapshot)

The issue that seeded this spec (#320) described the two enums as having an intersection of
exactly one value (`datadog`). That was accurate when #320 was filed, but the codebase has moved
since — the two vocabularies have partially, accidentally converged and diverged further at the
same time:

| Where | Declared as of this research | Read by |
|---|---|---|
| `libs/contracts/src/trigger-events.ts:55-64` (`TriggerSourceSchema`) | `datadog`, `cloudwatch`, `manual`, `edge-investigation`, `pagerduty`, `opsgenie` | Validates the persisted `incident.triggered` payload (`IncidentTriggeredPayloadSchema`, `:90`) |
| `libs/triggers/src/types.ts:5-11` (`TriggerSource`) | `datadog`, `coralogix`, `grafana`, `pagerduty` | Guards `normalizeTrigger`'s dispatch (`libs/triggers/src/normalize.ts:61-70`) |

Both stories #206 (PagerDuty paging) and #207 (Opsgenie webhook ingest) landed since #320 was
filed and each independently added their own source to `libs/contracts` only — `pagerduty` also
happens to already exist in `libs/triggers` (added there earlier, for a different reason: it's a
normalizable payload shape, see `normalizePagerDuty`). So today's actual intersection is
`{datadog, pagerduty}`, contracts-only is `{cloudwatch, manual, edge-investigation, opsgenie}`,
and triggers-only is `{coralogix, grafana}`.

**This changes nothing about the fix, but changes what "the union" is.** The reconciled
vocabulary must be the union of the current state of both enums (6 + 2 unique = 8 values), not
the smaller set implied by the original issue text.

There is also a pre-existing test that encodes the current split as an intentional, temporary
assertion: `libs/contracts/test/trigger-events.spec.ts:32-38` (`'is still a closed vocabulary'`)
explicitly asserts `TriggerSourceSchema.parse('coralogix')` and `'grafana'` **throw**, with an
inline comment: *"'coralogix' and 'grafana' belong to the SEPARATE TriggerSource type in
libs/triggers/src/types.ts, which story #320 will reconcile. Until then this enum must not
silently acquire them."* This test is the one pre-existing assertion this story is expected to
invert (removing the two `.toThrow()` expectations and asserting acceptance instead) — every
other test in that file and the rest of the trigger suites is expected to keep passing unmodified
(FR-010).

## Decision 1: Where does the single declaration live?

**Decision**: `libs/contracts/src/trigger-events.ts`'s `TriggerSourceSchema` remains the
canonical declaration. `libs/triggers/src/types.ts` drops its own `TriggerSource`/`TRIGGER_SOURCES`
and imports the shared type + a shared source-list constant from `@landfall/contracts` instead.

**Rationale**:
- `libs/contracts` is the repo's designated shared-definition location for cross-library
  types/schemas (constitution §14.1 / Platform Constraints), and it is already the side that
  gates what may be durably persisted — the side with the stricter obligation.
- `libs/contracts` has zero dependency on `libs/triggers` (`libs/contracts/package.json` depends
  only on `zod`), so importing `@landfall/contracts` from `libs/triggers` introduces no cycle.
  Verified via `tsconfig.base.json` path mapping and `libs/contracts/src/index.ts`'s export list
  (already exports `trigger-events.ts` in full).
- The zod schema (`TriggerSourceSchema`) already gives both the string-literal union type
  (`z.infer`) and a runtime-checkable value; `normalizeTrigger`'s dispatch guard (which currently
  checks membership via `TRIGGER_SOURCES as readonly string[]).includes(source)`) can be rewritten
  against `TriggerSourceSchema.options` (zod's own enumerated member list) with no new dependency.

**Alternatives considered**:
- *Declare the union net-new in `libs/triggers` and have `libs/contracts` import it.* Rejected:
  inverts the dependency the wrong way — `libs/contracts` is consumed by `apps/core-api`'s
  persistence-adjacent code specifically because it has no framework/library baggage; making it
  depend on a feature-011-specific library for something as basic as "list of trigger sources"
  would be a structural regression, not a fix.
- *Declare a brand-new third location neither file owns today.* Rejected: adds a migration for
  every existing import site for no benefit over reusing the side that's already authoritative
  for persistence validation.

## Decision 2: Does `source` stay one flat enum, or split into `source` + `ingest`?

**Decision**: `source` stays **one flat enum** (the union above). `ingest` is untouched and keeps
its existing, already-correct job.

**Rationale**: The issue's own design-constraint section raised this as a real question — whether
overloading `source` with both "which provider/system" and "which door did this come through" is
what produced the divergence, and whether the existing `ingest` field (`'token' | 'session' |
'sns' | 'pagerduty' | 'opsgenie'`, `trigger-events.ts:115`) is the correct home for the second
concern. Investigating concludes it is **not** a live design fork requiring a split, for three
concrete reasons:

1. **The divergence was never actually a provider/door confusion.** `ingest` already exists and
   already carries the "which credential path admitted this" concept faithfully — `token`,
   `session`, `sns`, `pagerduty`, `opsgenie` — completely separately from `source`. The two enums
   drifted apart for a mundane reason: two features (#206, #207) each added a value to
   `libs/contracts` without anyone updating `libs/triggers`, and feature 011's normalizer set
   (`coralogix`, `grafana`) was never connected to the persisted schema at all. No design
   confusion produced this; an incomplete rollout did.
2. **A split can't be applied retroactively without violating Principle IV.** `manual` and
   `cloudwatch` are already persisted as `source` values on existing `incident.triggered`
   payloads today. Moving "how it arrived" facts out of `source` and into a different field would
   require either rewriting historical events (forbidden — the timeline is immutable, Principle
   IV) or leaving old data in one shape and new data in another, which is a worse inconsistency
   than the one this story exists to fix.
3. **It's out of scope by the story's own constraint (FR-011).** This story is a vocabulary
   reconciliation, not an event-payload redesign. A `source`/`ingest` split is a much larger,
   independently-decidable change (touching every `source`-value consumer, not just the type
   declaration) that isn't needed to make `normalizeTrigger`'s output validate — union is
   sufficient and strictly additive.

**Alternatives considered**:
- *Split `source` into a provider-only field and move `manual`/`cloudwatch`/`edge-investigation`
  into (or alongside) `ingest`.* Rejected for the three reasons above — mainly that it cannot be
  done without either a migration-shaped rewrite of history or a permanent two-shape split in the
  data, neither acceptable under this story's FR-007/FR-009.
- *Introduce a new `provider` field distinct from both `source` and `ingest`, deprecating
  `source`'s provider meaning over time.* Rejected as scope creep for a P2 consistency fix, and
  because "deprecate over time" is not a testable, closeable acceptance criterion — it would leave
  the vocabulary problem half-solved rather than closed.

## Decision 3: Migration?

**Decision**: No database migration. Confirmed against `libs/persistence/prisma/schema.prisma`:
`TimelineEvent.payload` is `Json` (`schema.prisma:590`) with no typed `source` column anywhere on
`Incident` or `TimelineEvent`. The `TriggerSource` value only ever exists inside the JSON
`incident.triggered` event payload, validated at the application layer by
`IncidentTriggeredPayloadSchema`. Widening a zod enum is a code change with no schema migration
implication.

## Decision 4: Test-suite impact

**Decision**: One pre-existing test file is *expected* to change —
`libs/contracts/test/trigger-events.spec.ts`'s `'is still a closed vocabulary'` case, which
currently locks in the defect this story fixes. That is a deliberate, in-scope, recorded change
(not a violation of FR-010's "unmodified" bar, which applies to the *rest* of the suite —
specifically the core-api trigger integration suites and every other assertion in this file). All
other trigger-related tests (`apps/core-api/test/integration/*trigger*`,
`apps/core-api/test/integration/opsgenie-ingest.integration-spec.ts`, `libs/triggers`'s own
normalize tests) are expected to pass unmodified, since no normalizer behavior, route, or guard
changes.

## Summary of resolved unknowns

| Question | Resolution |
|---|---|
| Single declaration site | `libs/contracts/src/trigger-events.ts` |
| `libs/triggers` treatment | Deletes its own `TriggerSource`/`TRIGGER_SOURCES`; imports from `@landfall/contracts` |
| Reconciled vocabulary | Union of both current enums: `datadog`, `cloudwatch`, `manual`, `edge-investigation`, `pagerduty`, `opsgenie`, `coralogix`, `grafana` |
| `source` vs `source`+`ingest` split | No split — `source` stays one flat enum; `ingest` is untouched |
| Migration | None — value lives only in JSON event payload |
| Pre-existing test expected to change | `libs/contracts/test/trigger-events.spec.ts` (`'is still a closed vocabulary'` case), deliberately, in scope |
