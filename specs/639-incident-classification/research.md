# Research: Incident classification — security vs. infra/app "color"

All decisions below were made against the live source in this repo (cited per decision), not
from memory of similar systems. No `NEEDS CLARIFICATION` markers remain in `plan.md`'s Technical
Context; every one was resolved here or in `spec.md`'s Clarifications section.

## Decision 1 — Read-model shape: two plain nullable columns, not a Prisma enum

**Decision**: Add `category String?` and `categoryConfirmed Boolean @default(false)` to the
`Incident` Prisma model (`libs/persistence/prisma/schema.prisma:740-767`, N2 citation fix — the
model starts at line 740, not 739), following the exact
pattern already used for `status`/`severity`/`title` — plain nullable projected columns, not a
`@@map`-ped Prisma enum.

**Rationale**: The schema already draws this line deliberately. `status`/`severity`/`title` are
`String?` because their vocabulary is event-sourced and lives in TS contracts
(`apps/core-api/src/incidents/incident-events.ts`), open to forward-compatible values the fold
doesn't yet recognize (`applyEvent`'s `default: return state` case exists precisely so an
unrecognized value never crashes the projection). By contrast, `BuzzDeliveryKind`/
`BuzzDeliveryStatus` (schema.prisma:848-871) ARE real Prisma enums, but they back a
derived-index table (`BuzzDelivery`), not the `Incident` read model itself, and their vocabulary
is fixed by an external system's own small state machine, not by an evolving product
classification. `category` is squarely in the first camp: the epic's own text says "the shape
should not assume exactly two values forever," which a DB enum actively resists (every new value
needs a migration) and a `String?` column does not.

**Alternatives considered**:
- A Prisma enum `IncidentCategory` column — rejected: forces a migration for every new category
  value, works against the epic's explicit "extensible, not hardcoded" constraint, and breaks
  precedent with the other three read-model columns on the same table.
- A separate `IncidentClassification` join/history table — rejected as unnecessary: the timeline
  (`TimelineEvent`) already IS the classification's history (every suggestion and every override
  is its own row there); a second table would duplicate what event-sourcing already gives for
  free, violating Principle IV's "current state is a projection, not an independently mutated
  record" by inventing a second source of truth.

## Decision 2 — Two new event types, not one, with asymmetric fold semantics

**Decision**: Add `category.suggested` (system actor, non-authoritative until confirmed) and
`category.changed` (human actor, always authoritative) to `INCIDENT_EVENT_TYPES`
(`apps/core-api/src/incidents/incident-events.ts:11-25`). `applyEvent`'s new cases:

**N1 (nit, framing correction)**: `INCIDENT_EVENT_TYPES` is NOT an enforced registry that gates
what the fold understands — nothing reads this array to decide whether `applyEvent` should
recognize a type; that switch statement is the actual, sole mechanism. The constant has no real
importers (`buzz-reactor.service.ts` only references it in a comment, not as an import) — it exists
as a documentation-and-type-union list (`IncidentEventType`), and `applyEvent`'s own `default:
return state` is what makes an event type this array doesn't list harmless. An implementer should
not go looking for a registry-style enforcement mechanism here the way `TriggerProviderRegistry`
(a genuinely different, enforced registry) exists for trigger sources.
- `category.suggested` sets `category` **only if `categoryConfirmed` is still `false`**, and never
  touches `categoryConfirmed`. A later suggestion (e.g. a repeat/retriggered signal) must never
  silently overwrite a human's prior decision — this is the one place this feature's fold is NOT
  a simple last-write-wins override, unlike `severity.changed`/`stage.changed`, and that asymmetry
  is deliberate, not an oversight.
- `category.changed` sets `category` to the payload's value and `categoryConfirmed` to `true`,
  unconditionally — a human's decision always wins, matching the vetting posture's "override
  always wins over the tally" rule (`libs/vetting`'s `OverrideInput` pattern, `specs/029-
  confidence-context-vetting`/`specs/034-context-confidence-fabric`).

**Rationale**: This is the fold-level enforcement of "the suggestion is never silently
authoritative" (epic #639's own scope line) and of FR-006/FR-007's "confirm or override in one
action, always recorded." Two event types (rather than one event type with a `confirmed` flag in
its payload) mirage the existing `severity.proposed`/`severity.changed` split exactly — same
naming convention (`.proposed`/`.suggested` for the system's guess, `.changed` for the human's
decision), so a reader already familiar with severity's shape reads this one for free.

**Alternatives considered**:
- Fold `category.suggested` unconditionally like `severity.changed` does (last write wins,
  ignoring `categoryConfirmed`) — rejected: a retriggered/repeat signal after a human has already
  corrected the classification would silently revert their decision, which is exactly the
  "silently authoritative" failure mode the epic explicitly warns against.
- Never fold `category.suggested` into the read model at all (full mirror of `severity.proposed`,
  which is deliberately NOT folded — see the `incident.triggered` case's comment block in
  `incident-events.ts`) — rejected and recorded as a considered-and-rejected alternative in
  `spec.md`'s Clarifications: issue #643's acceptance criteria require the suggestion visible "at
  a glance" immediately, which an unfolded event cannot satisfy without the UI separately
  querying and folding the timeline itself (duplicating the projection logic in the client).

**Post-review fix (M4, must-fix)**: the `category.changed` case as originally drafted here set
`categoryConfirmed: true` unconditionally alongside `category: readString(...) ?? state.category`.
That is reachable and wrong — the append boundary (`AppendEventSchema.payload:
z.record(z.string(), z.unknown())`) does not validate this event's payload shape (see Decision 6's
own note that no human-only event type is payload-validated there), so a member session appending
`{category: ''}` or omitting `category` would have produced `category: null, categoryConfirmed:
true`, breaking the published contract's core invariant. Fixed in `data-model.md` §3: a new
`readCategory` helper treats an empty/missing/non-string value as absent, and `category.changed`
is now a no-op — never partially applying — when it reads one. See `data-model.md` for the final
code and `incident-events.spec.ts`'s "malformed category.changed payloads never confirm on
nothing" block for the regression coverage.

## Decision 3 — Mapping table lives in `libs/contracts`, keyed by today's `TriggerSource` literals only

**Decision**: New file `libs/contracts/src/incident-category.ts` exports `INCIDENT_CATEGORIES`,
`IncidentCategory`, `IncidentCategorySchema`, `TRIGGER_SOURCE_CATEGORY_MAP: Partial<Record<
TriggerSource, IncidentCategory>>`, and `suggestCategoryForSource(source): IncidentCategory |
null`. The map is keyed only by trigger sources that are valid members of
`TRIGGER_SOURCES` (`libs/contracts/src/trigger-sources.ts:25-59`, N2 citation fix — the
`TRIGGER_PROVIDER_IDS`/`INTERNAL_TRIGGER_SOURCES`/`TRIGGER_SOURCES` block spans 25-59, not 22-53)
as of this feature: `sentry` →
`app`; `cloudwatch`/`datadog`/`coralogix`/`grafana` → `infra`; every other current source
(`pagerduty`, `opsgenie`, `github`, `alertmanager`, `buzz`, `remote`, `manual`,
`edge-investigation`) has **no entry**, meaning `suggestCategoryForSource` returns `null` for
them.

**Rationale for placement**: `libs/contracts` is already the single shared vocabulary package for
cross-cutting incident concepts (`trigger-sources.ts`, `trigger-events.ts`, `dto/incidents.ts`)
that both `apps/core-api` and `apps/web` import — making the mapping importable by a future
epic's backend code (#640's routing resolver, #641's Cortex XDR trigger provider) without
depending on `apps/core-api` internals, satisfying FR-014.

**Rationale for the specific mapping** (a recorded judgment call, not a hard fact — see `spec.md`
Assumptions): Sentry is application-level error/exception tracking (`app`); CloudWatch, Datadog,
Coralogix, and Grafana are infrastructure/platform observability tooling (`infra`). No
currently-registered source maps to `security`, because no security-signal vendor (GuardDuty,
Security Hub, WAF, CrowdStrike, Cortex XDR, Okta, Sentinel) has a registered `TriggerProvider`
yet — those arrive via sibling epics #627 (AWS-native cloud security signals — GuardDuty/Security
Hub/WAF), #630 (CrowdStrike), and #641 (Cortex XDR) (N6: verified by name against `gh issue view`
for all three — the original draft here named only #630/#641 and missed #627), each of which will
add both a new `TRIGGER_SOURCES` literal (via `trigger-sources.ts`'s existing additive-widening
pattern — see e.g. `grafana`'s or `remote`'s own admission comments there) and, per FR-003, a
single new line to `TRIGGER_SOURCE_CATEGORY_MAP` — no other file changes.

The remaining sources (`pagerduty`, `opsgenie`, `alertmanager`, `github`, `buzz`, `remote`,
`manual`, `edge-investigation`) are deliberately left unmapped: they are either generic relays
that forward an alert whose true originating system this platform does not see through (PagerDuty,
Opsgenie, Alertmanager), a source-control signal with no inherent security/infra/app lean
(GitHub), a chat-platform or generic remote passthrough (Buzz, remote), or internal/human sources
with no vendor signal at all (manual, edge-investigation). Guessing a category for these would
violate FR-004's "honest unclassified, never a guessed default."

**Alternatives considered**:
- Put the mapping in `apps/core-api/src/triggers/` (co-located with `TriggersService`) — rejected:
  the whole point of FR-014 is that #640/#641 must read this without depending on
  `apps/core-api`'s internals; a shared read contract belongs in `libs/contracts`, mirroring where
  `TRIGGER_SOURCES` itself already lives.
- Map every registered source to a best-guess category (e.g. treat all of PagerDuty/Opsgenie/
  Alertmanager as `infra` since that's their common use) — rejected per FR-004 and the epic's own
  "never a guessed default" language: a relay's category is a property of what's behind it, not
  of the relay itself, and this codebase already has a "raw, don't guess" precedent for exactly
  this shape of ambiguity (constitution v2.2.0's "raw telemetry on the wire, shaping owned by the
  source").

## Decision 4 — Ingest insertion point: one shared `TriggersService.ingest()` private method

**Decision**: Append `category.suggested` as a third seeded event (seq 2) inside
`TriggersService.ingest()` (`apps/core-api/src/triggers/triggers.service.ts:866-936`),
immediately after the existing `severity.proposed` append (seq 1), using
`suggestCategoryForSource(normalized.source)`. If the mapping returns `null`, **no event is
appended** (an absent classification is represented by the absence of a `category.suggested`
event, not by an event carrying a null/"unclassified" payload value) — consistent with how
`alertSource` etc. already stay `null` simply because their originating event never fires for
paths that don't produce it.

**Rationale**: `ingest()` is already the single method every automated trigger path funnels
through (`ingestAutomated`, `ingestBuzz`, `ingestGrafana`, `ingestPagerDuty`, `ingestGithub`,
`ingestOpsgenie`, `ingestAlertmanager`, `ingestManual`, `ingestEdgeInvestigation` all call it) —
adding the suggestion here, once, covers every trigger path with no per-provider special-casing,
directly satisfying FR-002/FR-003's "single mapping, no change elsewhere per new source."
Hand-declared incidents that never call `ingest()` at all (`DeclareIncidentButton`'s
`POST .../incidents`) get no `incident.triggered` and therefore no `category.suggested` either —
exactly the FR-004/edge-case behavior the spec calls for.

**Alternatives considered**:
- Compute the suggestion lazily at read time (in `projectState`/`getState`) instead of appending
  an event — rejected: violates FR-005's explicit "recorded as a distinct, auditable event," and
  Principle IV's provenance requirement (a suggestion the timeline never recorded cannot be
  audited or explained after the fact).

**Post-review fix (S3, should-fix)**: the append is now wrapped in a non-fatal `try`/`catch` that
logs and continues on failure, rather than letting an exception propagate. Before this fix, a
409/failure appending `category.suggested` (e.g. an unexpected seq race) would have propagated out
of `ingest()` and 500'd the provider's webhook for an event that carries no information the
incident actually needs to exist — the `incident.triggered`/`severity.proposed` events and the
incident row itself had already committed by that point. See `data-model.md` §5 for the final code.

## Decision 5 — Read surface: extend `IncidentState` and `IncidentView`/`listIncidents`, no new endpoint

**Decision**: `category`/`categoryConfirmed` become fields on the existing `IncidentState`
interface (folded, single-incident detail reads via `GET .../:id/state`) and on `IncidentView`/
the `listIncidents` Prisma `select` (`apps/core-api/src/incidents/incidents.service.ts:732-793`,
which already selects `status`/`severity` straight from the denormalized columns for the org
dashboard's list — this feature's two new columns join that same `select`, not the separate
marker-event fold path `IncidentTileFields` uses for `selfMonitoring`/`alertSource`/etc.).

**Rationale**: `IncidentStateSchema.state` (`libs/contracts/src/dto/incidents.ts`) is already a
loosely-typed `z.record(z.string(), z.unknown())` — no contracts-package schema migration is
required for the field to start flowing through the existing `GET .../:id/state` response; adding
the field to the `IncidentState` TS interface is sufficient, and this is exactly why `contracts/`
(Phase 1) documents the shape formally in prose/TS rather than relying on the OpenAPI schema to
self-describe it — satisfying FR-013/FR-014/SC-006 without inventing a bespoke endpoint just for
this feature, which future features could otherwise mistake for the "real" read path.

**Alternatives considered**: A dedicated `GET .../:id/category` endpoint — rejected: unnecessary
surface-area growth; the existing state endpoint already exists as the one general-purpose read
path every field on `IncidentState` uses, and #640/#641 should read the same way everything else
already does, not a bespoke path apply only to this field (this was itself a Clarification
target: "must be reachable through the existing general-purpose state surface").

**Post-review fixes (M1 must-fix, M5 must-fix)**: this Decision's own text was correct about
WHERE the fields join (`IncidentState`, `IncidentView`/`listIncidents`'s select) but the plan it
fed into never actually added them to `toIncidentView` — the function both `create()` and
`listIncidents()` funnel through to SHAPE their response — so the fields would have been read from
Postgres and then silently dropped before reaching any client. See `data-model.md` §4 for the
fixed `toIncidentView` and the full consumer chain the review traced (`useIncidentMeta.ts` was the
most consequential miss: `WarRoomHeader` reads exclusively from `IncidentMeta`, so the war-room
badge (Decision 7) had no data source at all without it). Separately, the published read
contract's `category` field is typed `string | null`, not the closed `IncidentCategory` union this
Decision's own header implies — see `contracts/incident-category-read-contract.md` §1 for why, and
`data-model.md`'s `IncidentState.category` for the corrected type.

## Decision 6 — Human-only gate: `category.changed` reuses the existing member-session check verbatim

**Decision**: Add `category.changed` to `HUMAN_ONLY_EVENT_TYPES`
(`libs/contracts/src/dto/incidents.ts:28-38`). No new authorization policy, CASL rule, or role
check is introduced.

**Rationale**: `HUMAN_ONLY_EVENT_TYPES` already gates `status.changed`/`stage.changed`/etc. with a
single check (refused from an edge/guest-scoped principal, allowed from any member session —
`apps/core-api/src/incidents/incidents-human-only-events.spec.ts`). No existing incident-timeline
human action in this codebase requires anything finer-grained than that; introducing a stricter
gate solely for classification would be an unrequested, inconsistent escalation in the privilege
model (recorded as FR-015 / a Clarification answer in `spec.md`).

## Decision 7 — UI: extend existing composition, don't build a second display

**Decision**: `WarRoomHeaderProps` (`libs/warroom-ui/src/warroom/WarRoomHeader.tsx`) gains
`category`/`categoryConfirmed` primitive props rendered via a new `CategoryBadge` component
alongside the existing `severity`/`status` badges, plus a `categorySlot` render-prop (mirroring
the existing `stageSlot`/`resolveSlot` pattern) into which the page composing the header places a
new `CategoryOverrideControl`. `OrgDashboardPage.tsx`'s `IncidentRow` gains the same `CategoryBadge`
next to its existing severity/alert-source badges, reading straight off the now-extended
`IncidentView`.

**Post-review correction (file location)**: the label map (`incidentCategoryLabel.ts`) lives in
`libs/warroom-ui/src/lib/`, NOT `apps/web/src/lib/` as this Decision originally said. `CategoryBadge`
is the one component that renders a category, and it lives in `libs/warroom-ui` — a map under
`apps/web` would be unreachable from there (the dependency graph runs `apps/web` → `libs/
warroom-ui`, never the reverse). `OrgDashboardPage.tsx` imports `CategoryBadge` straight from
`@landfall/warroom-ui` rather than keeping its own duplicate map the way `alertSourceLabel.ts` is
its own copy (that one labels a different enum only `apps/web` renders directly).

The override control is a new `CategoryOverrideControl` + `useCategoryOverride` hook, built the
same way `ResolveControl`/`useResolveIncident` are built on `useHumanEvent` (read current tail seq,
append `category.changed` with `expectedSeq`, retry once on a seq conflict, invalidate both the
events cache and the `['incident-state', slug, incident]` cache on settle). **S4 (should-fix)**:
`StageControl.tsx` is cited alongside `ResolveControl` as precedent — it is the closer structural
template for a compact, always-rendered header-slot control (a current-value display plus a small
set of forward choices) than `ResolveControl`'s conditional resolve/reopen toggle is.

**M3 (must-fix)**: the badge's "suggested, unconfirmed" visual treatment is a literal text prefix
— `"Suggested: <label>"` — not a new `Badge`/`Tone` variant. See `data-model.md` §6.2 for the full
resolution (the plan's original "outlined/dashed" language described a `ds/Badge.tsx` variant that
does not exist in `ds.css`; this Decision's own §7 diagram already used the text-prefix form, so
every artifact now agrees on that one approach).

**Rationale**: Issue #643 explicitly forbids "a second, disconnected display" and requires the
override reachable "in one obvious action" from the badge itself — the slot-based composition
`WarRoomHeader` already uses for `stageSlot`/`resolveSlot` is the existing mechanism for exactly
this ("a control that lives next to the state it changes, composed in by the page, not baked into
the presentational header component").

**Alternatives considered**: A settings-panel-based classification editor — explicitly rejected
by issue #643's own acceptance criteria ("not hunt for a settings screen").
