# Feature Specification: One Trigger-Source Vocabulary

**Feature Branch**: `095-trigger-source-vocab`
**Created**: 2026-08-11
**Status**: Draft
**Input**: User description: "One trigger-source vocabulary — reconcile the two divergent `TriggerSource` enums (libs/contracts/src/trigger-events.ts and libs/triggers/src/types.ts) so a non-Datadog trigger source (coralogix, grafana) can be normalized AND persisted without the event store rejecting it." (GitHub issue #320, part of Epic #319)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A non-Datadog alert survives normalization all the way to the timeline (Priority: P1)

A maintainer wiring a new alert source (Coralogix, Grafana) needs the value `normalizeTrigger` produces for `source` to be a value the incident timeline will actually accept. Today it is not: `libs/triggers/src/types.ts` declares `TriggerSource` as `'datadog' | 'coralogix' | 'grafana' | 'pagerduty'`, while `libs/contracts/src/trigger-events.ts`'s `TriggerSourceSchema` (the schema that validates the persisted `incident.triggered` payload) allows `'datadog' | 'cloudwatch' | 'manual' | 'edge-investigation' | 'pagerduty' | 'opsgenie'`. `coralogix` and `grafana` are valid outputs of the normalizer and invalid inputs to the event store — a maintainer following the existing code path from "normalize a Coralogix alert" to "append it to the timeline" hits a schema rejection with no code change able to avoid it, because the two vocabularies simply disagree.

**Why this priority**: This is the blocking dependency for the rest of Epic #319 — routing the multi-source normalizers to the real ingest door (#321) cannot persist anything for `coralogix`/`grafana` until the vocabularies agree. It is also the story's entire scope: a pure consistency fix with no new user-facing behavior of its own.

**Independent Test**: Can be fully tested by calling `normalizeTrigger('coralogix', <payload>, <timestamp>)` (and the same for `'grafana'`), taking its `source` field, and validating it against `IncidentTriggeredPayloadSchema` — today this fails, after this story it succeeds. Delivers value on its own: any future caller that persists a multi-source-normalized trigger (this story's own consumer is #321, not built here) is no longer blocked by a schema mismatch discovered at runtime.

**Acceptance Scenarios**:

1. **Given** the reconciled vocabulary, **When** `normalizeTrigger` is called for every source in `TRIGGER_SOURCES` (`datadog`, `coralogix`, `grafana`, `pagerduty`), **Then** the `source` value each call produces validates against `IncidentTriggeredPayloadSchema`.
2. **Given** a test that enumerates the full source list programmatically (not a fixed set of spot-checked members), **When** a new source is added to `TRIGGER_SOURCES` in the future without a matching addition to the persisted schema, **Then** that test fails — the split cannot be silently reintroduced.

---

### User Story 2 - Every existing persisted trigger keeps validating unchanged (Priority: P1)

An operator with existing incidents in production needs the reconciliation to be strictly additive. `incident.triggered` timeline payloads already exist with `source` values `datadog`, `cloudwatch`, `manual`, `edge-investigation`, `pagerduty`, and `opsgenie` (the full current `TriggerSourceSchema`). The event store is the source of truth (Principle IV) and is never rewritten — the reconciled vocabulary must be a widening, not a redefinition, of what is already persisted.

**Why this priority**: Equal to US1 — a fix that closes the gap for new sources by breaking validation of a source already in production (e.g. renaming a value) is not a fix, it's an outage. This is the safety rail around US1's change.

**Independent Test**: Replay an existing incident's timeline (or a fixture representing one) containing pre-existing `source` values through the reconciled schema and confirm byte-identical validation success — no value that validated before this story stops validating after it.

**Acceptance Scenarios**:

1. **Given** a stored `incident.triggered` payload with `source: 'datadog'` (or `cloudwatch`, `manual`, `edge-investigation`, `pagerduty`, `opsgenie`), **When** it is validated against the post-change `IncidentTriggeredPayloadSchema`, **Then** validation succeeds exactly as it did before this story.
2. **Given** the full pre-existing core-api trigger integration test suite, **When** it is run after this story's change, **Then** it passes unmodified (no test assertions changed to accommodate the reconciliation).

---

### User Story 3 - The design decision is a recorded artifact, not an implicit implementation choice (Priority: P2)

A future maintainer reading the spec needs to know *why* the vocabulary was reconciled the way it was — specifically, whether `source` absorbed both "which monitoring provider" and "which door did this come through" as one flattened enum, or whether the existing `ingest` discriminator (`'token' | 'session' | 'sns' | 'pagerduty' | 'opsgenie'`, `libs/contracts/src/trigger-events.ts:115`) already carries the "which door" half correctly, and provider-vs-ingest overloading on `source` is what caused the original divergence.

**Why this priority**: Lower than US1/US2 because it does not gate correctness — the code works either way — but the story's own acceptance criteria require the decision to be recorded with its rejected alternative, not merely implemented silently, so a later maintainer does not have to reverse-engineer the reasoning from a diff.

**Independent Test**: Can be verified by reading the plan/research artifact this story produces and confirming it states the chosen design and the rejected alternative with reasoning, independent of the code itself.

**Acceptance Scenarios**:

1. **Given** the completed planning artifacts for this story, **When** a maintainer reads them, **Then** they find an explicit statement of which design was chosen (single flat `source` enum vs. `source` + `ingest` split) and why the alternative was rejected.

---

### Edge Cases

- What happens when a source value exists in one enum but has never actually been used by any normalizer or persisted payload (e.g. `edge-investigation`, `opsgenie`, `cloudwatch`, `manual` are contracts-only today; `coralogix`, `grafana` are triggers-only today)? The reconciled vocabulary MUST accept the full union of every value either side currently uses, not just the intersection.
- How does the system handle a value that is syntactically a string but not a member of the reconciled vocabulary (e.g. a typo, or a not-yet-supported provider)? It MUST be rejected the same way an invalid `source` is rejected today — no fabricated trigger, no silent coercion.
- What happens to `normalizeTrigger`'s own source-list guard (`TRIGGER_SOURCES` in `libs/triggers/src/types.ts`) once `libs/contracts` becomes the single declaration site? It must import the shared definition rather than redeclare a second one, per the story's own design constraint and §14.1 (shared definitions live in `libs/contracts`).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST define the set of valid trigger-source values in exactly one place. `grep -rn "TriggerSource\b" libs apps --include="*.ts"` MUST show one declaration site; every other reference is an import of that declaration.
- **FR-002**: The single declaration MUST live in `libs/contracts` (the shared-definition location per constitution §14.1), since it is the side that already validates the persisted `incident.triggered` timeline payload.
- **FR-003**: `libs/triggers`'s own trigger-source list (currently `TRIGGER_SOURCES` / `TriggerSource` in `libs/triggers/src/types.ts`) MUST be replaced with an import of the shared `libs/contracts` definition, not a second declaration.
- **FR-004**: The reconciled vocabulary MUST be a superset (union) of every value either enum currently declares — `datadog`, `cloudwatch`, `manual`, `edge-investigation`, `pagerduty`, `opsgenie` (from `libs/contracts`) and `coralogix`, `grafana` (from `libs/triggers`, not already covered above). No currently-valid value on either side becomes invalid.
- **FR-005**: `normalizeTrigger`'s dispatch guard MUST continue to reject a source string that is not a member of the (now-shared) vocabulary, exactly as it does today — this story does not relax that check.
- **FR-006**: Every value `normalizeTrigger` can emit as a `CanonicalTrigger.source` MUST validate against `IncidentTriggeredPayloadSchema`, verified by a test that enumerates the full source list the normalizer supports (not a fixed subset), so a future addition to one side without the other fails a test rather than shipping silently broken.
- **FR-007**: Every `source` value already used in a persisted `incident.triggered` timeline payload today (`datadog`, `cloudwatch`, `manual`, `edge-investigation`, `pagerduty`, `opsgenie`) MUST continue to validate against the reconciled schema, unchanged — this is an additive change to an event-sourced store (Principle IV), never a rewrite.
- **FR-008**: The design decision of whether `source` remains a single flat enum covering both "which provider" and "which ingest door" concepts, or whether the existing `ingest` discriminator (`libs/contracts/src/trigger-events.ts:115`) already separates that second concern correctly, MUST be recorded explicitly in this story's planning artifacts, including the rejected alternative and the reasoning for the choice made.
- **FR-009**: This story MUST NOT introduce a database migration. The trigger source is a value inside a JSON event payload (`incident.triggered`), not a column — this MUST be confirmed against the actual persistence layer during planning, not assumed.
- **FR-010**: The existing core-api trigger integration test suites and `pnpm test` MUST pass unmodified after this change (no test assertions altered to accommodate the reconciliation) — this is the story's own regression gate.
- **FR-011**: This story is a vocabulary reconciliation only. It MUST NOT change `POST /triggers`' shape-sniffing behavior, MUST NOT route the multi-source normalizers to the ingest door, and MUST NOT add alert-storm dedup — those are the explicitly separate, dependent stories (#321, #322) in the same epic (#319).

### Key Entities

- **TriggerSource**: The enumerated set of systems (or ingest paths) an incident's originating trigger can be attributed to. Currently declared twice with disagreeing membership; this story makes it one declaration with a membership that is the union of both prior declarations.
- **CanonicalTrigger**: The normalized shape `normalizeTrigger` produces for any supported provider payload; carries a `source` field whose type is `TriggerSource`.
- **`incident.triggered` timeline payload**: The persisted, event-sourced record of how an incident was opened; validated by `IncidentTriggeredPayloadSchema`, which embeds `TriggerSourceSchema` as its `source` field's type.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A search of the codebase for the trigger-source type declaration (`grep -rn "TriggerSource\b" libs apps --include="*.ts"`) resolves to exactly one declaration site; every other match is an import.
- **SC-002**: 100% of the values the trigger normalizer can produce validate successfully against the persisted-event schema — verified by an automated test that enumerates the full supported-source list, not a hand-picked sample.
- **SC-003**: 100% of trigger-source values already present in production-representative timeline data continue to validate after the change, with zero regressions in the existing (unmodified) trigger test suites.
- **SC-004**: The chosen vocabulary design (single enum vs. enum-plus-discriminator) is documented with its rejected alternative in the feature's planning artifacts, independently readable without inspecting the code diff.

## Assumptions

- The trigger source lives entirely inside a JSON timeline-event payload (`incident.triggered`), never in a typed database column, so no migration is required. This is stated as fact by the source issue and will be verified against the persistence layer's actual schema during planning rather than re-assumed.
- No new trigger source (beyond the six already declared across the two existing enums) is in scope for this story — reconciling the vocabulary is distinct from adding a new provider.
- This story does not change any externally-reachable HTTP behavior (no route, guard, or response shape changes) — it is confined to the shared type/schema layer and its consumers' import statements.
- `libs/contracts` is the correct home for the single declaration because it is already the side that gates what may be persisted to the event-sourced timeline, and because constitution §14.1 designates `libs/contracts` as the shared-definition location.
