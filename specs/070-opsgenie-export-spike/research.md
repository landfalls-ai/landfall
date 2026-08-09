# Phase 0 Research: Opsgenie Export Importer Spike

No `NEEDS CLARIFICATION` markers remain in the Technical Context. The one high-impact ambiguity
this feature had (no live Opsgenie account) was resolved during specify (spec.md Clarifications).
This document records how the fixtures will be derived and what already-shipped code anchors the
mapping table, per this repo's convention of grounding specs in the actual codebase rather than
assumption.

## Decision 1: Fixture derivation method

**Decision**: Build each fixture (`users.json`, `schedules.json`, `routing-rules.json`,
`escalation-policies.json`) from Opsgenie's own published REST API reference for the
corresponding resources, using realistic example values (not placeholder text) so the fixture is
useful for reasoning about real-world shape — nested rotation layers, override structures,
escalation-step sequencing, and the fields Opsgenie's docs mark as present on export.

**Rationale**: This is the only source available without a live account (spec.md Clarifications).
Opsgenie's API reference is the authoritative description of the shape a real export would carry,
so a documentation-derived fixture is a faithful stand-in for the structural questions this spike
needs to answer (what fields exist, how concepts nest and relate) even though it cannot capture
account-specific data-quality quirks a live export might reveal.

**Alternatives considered**:
- *Wait for a live account before doing any of this spike*: rejected — the story is explicitly
  framed as "runnable independently of the go/no-go," and the whole point of doing this now is
  that Opsgenie's 2027-04-05 shutdown makes waiting risky (spec.md Edge Cases).
- *Fabricate fixtures from memory/general LLM knowledge of Opsgenie without citing the API docs*:
  rejected — spec.md FR-002 requires recorded provenance, and an uncited fixture would not meet
  that bar; the fixture must be traceable to Opsgenie's actual documented schema.

## Decision 2: Cross-check anchor — the existing Opsgenie webhook integration

**Decision**: Before finalizing the fixtures, cross-check them against the Opsgenie shapes this
repo already models in production: `apps/core-api/src/triggers/opsgenie-webhook.controller.ts`,
`opsgenie-link.service.ts`, and the fixture set in `normalize-opsgenie.spec.ts` (the
`NormalizedOpsgenieAction` shape: `opsgenieAlertId`, `title`, `entity`, `severity`, `signal`,
`raw`).

**Rationale**: This repo already has real, tested knowledge of one slice of Opsgenie's data model
— the alert/action webhook payload — because feature/story #207 built against it. Cross-checking
against that existing, already-validated knowledge is a free consistency check this spike gets for
free, and any disagreement between the newly-captured schedule/escalation-policy fixtures and the
already-shipped alert-level shapes would be a signal worth flagging (e.g. a field-naming
convention Opsgenie uses differently across its resources).

**Alternatives considered**:
- *Treat the fixtures as an independent exercise with no cross-check*: rejected — this repo
  already paid the cost of learning Opsgenie's real conventions once (story #207); ignoring that
  would be redundant effort and risk producing fixtures inconsistent with what's already shipped.

## Decision 3: Mapping table structure

**Decision**: One row per distinct Opsgenie concept (not per fixture file — a single fixture like
`schedules.json` may contain several distinct concepts: the schedule itself, its rotation layers,
and any overrides). Each row: Opsgenie concept name, Landfall status (`existing` with a Prisma
model name / `planned` with a reference to Epic #202's "if greenlit" scope / `no home yet`), and a
free-text note for fidelity risks.

**Rationale**: Matches spec.md FR-004's requirement exactly (one row per distinct concept) and
keeps the granularity useful — a reader scoping the real importer needs to know about rotation
layers and overrides specifically, not just "schedules" as one opaque bucket, since that's exactly
where the story's named failure mode ("rebuilt-schedules-from-scratch") lives.

**Alternatives considered**:
- *One row per Opsgenie API resource (4 rows total)*: rejected — too coarse to surface FR-005's
  required fidelity-risk detail (e.g. "overrides" specifically, not "schedules" generally, is
  where migrating teams reportedly lose fidelity).

## Decision 4: Effort estimate format

**Decision**: A small number of major areas (roughly one per mapping-table cluster: users,
schedule/rotation modeling, override handling, escalation-policy modeling, the importer mechanics
itself), each sized S/M/L/XL with the specific mapping-table row(s) cited, plus a closing note
checking the total against the 2027-04-05 deadline given a stated (illustrative, non-binding)
assumed start date.

**Rationale**: Matches FR-006/FR-007/FR-008/SC-004 directly — traceable, area-by-area, deadline-
aware. A single lump-sum estimate would hide exactly the "no home yet" vs. "mechanical transform"
distinction FR-007 requires.

**Alternatives considered**:
- *A single total estimate with no breakdown*: rejected — fails FR-004/FR-007's requirement that
  the estimate be traceable to specific findings and distinguish risk levels across areas.
