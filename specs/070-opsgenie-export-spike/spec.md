# Feature Specification: Opsgenie Export Importer Spike

**Feature Branch**: `070-opsgenie-export-spike`
**Created**: 2026-08-09
**Status**: Draft
**Input**: User description: "Opsgenie export importer spike (deadline-bound) — time-boxed research spike to exercise the Opsgenie REST export (users, schedules, routing rules, escalation policies), capture representative export-shape fixtures, produce a mapping table to Landfall concepts, and estimate effort for a real importer, ahead of Opsgenie's 2027-04-05 shutdown."
**Source**: GitHub issue [landfalls-ai/landfall#234](https://github.com/landfalls-ai/landfall/issues/234), part of Epic [#202](https://github.com/landfalls-ai/landfall/issues/202) ("Native on-call scheduling + Opsgenie importer (decision-gated)")

## Clarifications

### Session 2026-08-09

- Q: The story text says "exercise the Opsgenie REST export... against a real account," but this routine has no Opsgenie account credentials and cannot obtain any. Is live-account access a hard requirement, or can the spike proceed against Opsgenie's own published API documentation plus this repo's already-shipped Opsgenie webhook integration as anchoring context? → A: Proceed without live-account access. Build fixtures from Opsgenie's publicly documented REST export schema (their own API reference for users/schedules/routing-rules/escalation-policies) and cross-check against the shapes this repo already models for Opsgenie (`OpsgenieAlertLink`, the `normalize-opsgenie.spec.ts` fixtures, `NormalizedOpsgenieAction`). Document this substitution explicitly as an Assumption rather than silently treating documentation-derived fixtures as equivalent to a live export — a real account, if one becomes available before implementation, should be used to validate the fixtures rather than replace this spike's findings outright.

## User Scenarios & Testing *(mandatory)*

Epic #202 records a strategic bet gated on a decision this routine cannot make (sibling story #232, currently escalated to a human — see that issue). This story is explicitly carved out as **independent of that gate**: whatever the go/no-go outcome, someone will eventually need to know what an Opsgenie export actually contains and how well it maps onto Landfall's existing model, because Opsgenie stops operating on 2027-04-05 and every one of its customers needs a landing place for their schedules, rotations, and escalation policies. Waiting for the go/no-go before doing this research risks discovering the mapping gaps too late to act on them.

This is a research/documentation spike, not a feature build. The deliverable is knowledge captured as artifacts — fixtures, a mapping table, an effort estimate — not a working importer, not a new API endpoint, not a new production code path. It directly feeds sibling story #232's eventual scope cut ("what v1 includes and excludes") whenever that story is unblocked.

### User Story 1 - Capture what an Opsgenie export actually contains (Priority: P1)

As the person who will eventually decide whether and how to build a real Opsgenie importer, I want representative, concrete examples of what Opsgenie's export data looks like for users, schedules, routing rules, and escalation policies, so that any future importer work starts from real shapes instead of guesses.

**Why this priority**: Every other part of this spike (the mapping table, the effort estimate) depends on having concrete data to look at. Without captured shapes, the rest of the spike has nothing to reason about.

**Independent Test**: Produce a set of fixture files, one per Opsgenie concept (users, schedules, routing rules, escalation policies), each containing realistic example data with enough structural detail (field names, nesting, relationships between concepts) to reason about a mapping, and confirm each fixture's provenance (documentation-derived vs. live-account-derived) is recorded.

**Acceptance Scenarios**:

1. **Given** Opsgenie's published REST API documentation for the export-relevant resources, **When** the spike is run, **Then** a fixture is produced for each of: users, schedules, routing rules, and escalation policies, each reflecting the real field structure Opsgenie's API documents.
2. **Given** a captured fixture, **When** it is reviewed, **Then** its provenance is stated explicitly (derived from Opsgenie's public API documentation, since no live account was available) rather than implied to be a literal account export.
3. **Given** this repo's own already-shipped Opsgenie integration (the webhook `Create`/`Acknowledge`/`Close` action handling), **When** the fixtures are captured, **Then** the alert-level shapes already modeled there (e.g. priority, tags, responders) are cross-checked for consistency with the newly-captured schedule/escalation-policy fixtures, so the spike's output agrees with what this codebase already knows about Opsgenie's data.

---

### User Story 2 - Know where each Opsgenie concept would live in Landfall (Priority: P1)

As the person who will eventually scope a real importer (or decide not to build one), I want a concept-by-concept mapping from Opsgenie's model to Landfall's, including an honest "no home yet" where nothing corresponds, so that the scope and the gaps are both visible before any commitment is made.

**Why this priority**: This is the actual analytical output of the spike — the fixtures from US1 are only useful once they're translated into "what would this become in Landfall." Equal priority to US1 because one is not useful without the other.

**Independent Test**: Produce a table listing every Opsgenie concept captured in US1's fixtures, each with either a named existing (or planned, per Epic #202's scope-if-greenlit) Landfall concept it would map to, or an explicit "no home yet" if nothing in Landfall's current or planned model corresponds.

**Acceptance Scenarios**:

1. **Given** the fixtures from US1, **When** the mapping table is produced, **Then** every distinct Opsgenie concept present in the fixtures (e.g. a user, a schedule, a rotation layer, an override, a routing rule, an escalation policy step) has exactly one row.
2. **Given** a mapping row, **When** a corresponding Landfall concept already exists in the shipped schema, **Then** the row names it precisely (e.g. by its Prisma model name).
3. **Given** a mapping row, **When** no Landfall concept exists yet but Epic #202's "if greenlit" scope names one, **Then** the row references that planned concept rather than inventing a new one.
4. **Given** a mapping row, **When** neither an existing nor a planned Landfall concept corresponds, **Then** the row is marked "no home yet" rather than forced into an ill-fitting existing concept.
5. **Given** the reported failure mode named in the story ("rebuilt-schedules-from-scratch" — migrating teams losing schedule fidelity), **When** the mapping table is reviewed, **Then** it explicitly calls out which Opsgenie scheduling constructs are hardest to preserve faithfully (e.g. complex rotation patterns, timezone handling, layered overrides) so that failure mode is named rather than only implied.

---

### User Story 3 - Have a defensible effort estimate for a real importer (Priority: P2)

As the person who will eventually weigh whether building a real Opsgenie importer is worth it, I want a rough, reasoned effort estimate grounded in the mapping table's findings, so that the eventual go/no-go decision (sibling story #232) has real data to work from instead of a guess made from nothing.

**Why this priority**: Depends on US1 and US2 existing — an estimate without the mapping work behind it would be an unfounded number. Lower priority than US1/US2 because the estimate is a summary of their findings, not new analytical work.

**Independent Test**: Produce a short, structured estimate (e.g. by rough size — S/M/L/XL — per major mapping area, or a total range) with the reasoning for each size visibly tied to specific mapping-table findings (e.g. "rotation math: L, because Opsgenie's override layering has no direct Landfall analog per the mapping table").

**Acceptance Scenarios**:

1. **Given** the completed mapping table, **When** the effort estimate is produced, **Then** each major area of the estimate cites the specific mapping-table row(s) driving its size.
2. **Given** the estimate, **When** it is reviewed, **Then** it distinguishes "no home yet" areas (which likely require new Landfall data modeling, a larger and riskier estimate) from areas with an existing or planned home (smaller, more mechanical transformation work).
3. **Given** the Opsgenie 2027-04-05 shutdown date, **When** the estimate is produced, **Then** it notes whether the estimated effort, combined with any realistic start date, leaves enough runway before the deadline — surfacing the time pressure rather than only the labor size.

---

### Edge Cases

- **Opsgenie's public API documentation is incomplete or ambiguous for some field.** The fixture and mapping table note the ambiguity explicitly rather than silently guessing a shape and presenting it as certain.
- **A concept genuinely has no Landfall analog and none is planned even in Epic #202's "if greenlit" scope** (e.g. a very Opsgenie-specific routing feature). Marked "no home yet" with a one-line note on why, rather than omitted.
- **The spike's findings later turn out to disagree with a real account export**, once one becomes available. This spike's fixtures are documentation-derived and explicitly flagged as such (per the 2026-08-09 clarification) precisely so this disagreement, if it happens, is expected and easy to reconcile rather than a surprise.
- **This spike produces no code, only documents.** A reviewer expecting a runnable importer or a new API endpoint from this story is working from the wrong scope — the spike's acceptance criteria (fixtures, mapping table, effort estimate) are the entire deliverable.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The spike MUST produce one fixture per captured Opsgenie concept (at minimum: users, schedules, rotation/routing rules, escalation policies), each reflecting Opsgenie's real, documented field structure.
- **FR-002**: Each fixture MUST record its provenance (documentation-derived vs. live-account-derived).
- **FR-003**: The spike MUST cross-check newly-captured fixtures against the Opsgenie shapes this repo already models (the existing webhook action handling and its fixtures) and note any inconsistency found.
- **FR-004**: The spike MUST produce a mapping table with one row per distinct Opsgenie concept found in the fixtures, each row stating either a specific existing Landfall concept, a specific planned (Epic #202 "if greenlit" scope) Landfall concept, or an explicit "no home yet."
- **FR-005**: The mapping table MUST explicitly identify which Opsgenie scheduling constructs are hardest to preserve faithfully, addressing the story's named "rebuilt-schedules-from-scratch" failure mode.
- **FR-006**: The spike MUST produce an effort estimate for a real importer, broken down by major mapping area, with each area's size reasoning tied to specific mapping-table findings.
- **FR-007**: The effort estimate MUST distinguish "no home yet" areas from areas with an existing or planned Landfall home.
- **FR-008**: The effort estimate MUST address the 2027-04-05 Opsgenie shutdown deadline — whether the estimated effort leaves adequate runway.
- **FR-009**: The spike MUST NOT introduce any new production code path, API endpoint, or database schema change — its deliverables are documentation artifacts (fixtures + mapping table + estimate) only.
- **FR-010**: The spike's deliverables MUST be usable as direct input to sibling story #232's eventual scope-cut decision, once that story is unblocked.

### Key Entities

- **Export Fixture**: A captured, representative example of one Opsgenie concept's export shape (a user, a schedule, a rotation/routing rule, or an escalation policy), tagged with its provenance. Not a Landfall data model — a reference artifact.
- **Mapping Table Row**: One Opsgenie concept, paired with either a named existing Landfall concept, a named planned Landfall concept, or "no home yet," plus a note where relevant (e.g. a fidelity risk).
- **Effort Estimate**: A structured, reasoned sizing of the work a real importer would require, broken down by the mapping table's findings and checked against the 2027-04-05 deadline.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Every Opsgenie concept named in the story's acceptance criteria (users, schedules, routing rules, escalation policies) has a captured fixture with recorded provenance.
- **SC-002**: 100% of distinct Opsgenie concepts appearing in the fixtures have a corresponding mapping-table row (no orphaned concept left unmapped).
- **SC-003**: The mapping table explicitly names the hardest-to-preserve scheduling constructs (addressing the "rebuilt-schedules-from-scratch" failure mode) rather than leaving it implicit.
- **SC-004**: The effort estimate is traceable — a reader can follow each size back to the specific mapping-table finding(s) that justify it, with no un-cited number.
- **SC-005**: Sibling story #232, whenever it is unblocked, can use this spike's mapping table and effort estimate directly as scope-cut input without needing to redo the underlying research.

## Assumptions

- No live Opsgenie account is available to this routine. Fixtures are built from Opsgenie's publicly documented REST API schema for the relevant export resources (users, schedules, routing rules, escalation policies) and cross-checked against this repo's already-shipped Opsgenie webhook integration (`apps/core-api/src/triggers/opsgenie-webhook.controller.ts`, `opsgenie-link.service.ts`, `normalize-opsgenie.spec.ts`) — this is a considered, explicitly-flagged substitution for a live export, not a silent equivalence (2026-08-09 clarification).
- "Landfall's current data model" for mapping purposes means `libs/persistence/prisma/schema.prisma` as it exists on `dev` at spike time, plus the concepts Epic #202 names as in-scope "if greenlit" (schedule/rotation/override/escalation-policy models) for concepts that don't exist yet but are already planned.
- The spike is time-boxed per the story's own framing ("deadline-bound") — the depth of investigation is bounded by what a single focused research pass can produce from documentation, not an exhaustive reverse-engineering of every Opsgenie API edge case.
- This spike's findings inform, but do not themselves constitute, the go/no-go decision on native on-call scheduling — that decision belongs to sibling story #232, which is a separate, currently-escalated story outside this spike's scope.
- No entitlement/pricing/premium-tier questions are addressed here — those belong to story #232's scope cut, not this research spike.
