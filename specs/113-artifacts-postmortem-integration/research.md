# Research: Artifacts Considered in the Postmortem Summary

## R1 — Confirming the gap, exactly

**Finding**: `libs/scribe/src/postmortem.ts`'s `buildPostmortem()` is a single `switch (e.type)` over every
event on the incident's timeline, with an explicit `case` for each event family it knows about
(`agent.finding`, `agent.hypothesis.raised`, `agent.widget.*`, `edge.finding`/`edge.query`/
`edge.hypothesis`/`edge.widget`/`edge.action.proposed`, `remediation.*`, `oncall.*`,
`comms.message.drafted`, `voice.segment`) and a `default:` fallthrough (`postmortem.ts:214-223`)
that only checks whether the event belongs to the vetting/claims families (to set a boolean flag)
and otherwise does nothing. `artifact.shared` has no `case` — it silently falls into `default:` and
is discarded, contributing nothing to `summary`, `timeline`, `participants`, or any section of
`PostmortemDraft`. Confirmed by reading the file in full, not inferred from an absence search.

## R2 — The reuse target: `@landfall/artifacts`'s `projectArtifacts`

**Decision**: Reuse `projectArtifacts(events)` (`libs/artifacts/src/projection.ts:35-109`) directly
rather than writing a second fold over `artifact.shared` inside `libs/scribe`.

**Rationale**: `projectArtifacts` already does everything the spec's acceptance scenarios need,
correctly, and is already the single source of truth the war room's own artifact list is built
from:
- Filters to `artifact.shared` events (`isArtifactShared`, imported from `./events`).
- **Dedupes identical bytes** by `sha256` — "identical bytes shared twice collapse to one entry"
  (`projection.ts:70-72`) — directly satisfies FR-003/SC-003 with zero new code.
- **Disambiguates duplicate filenames** with a content-hash suffix (`projection.ts:89-97,111-117`)
  — a detail this feature does not need to re-derive.
- Produces `ArtifactView[]` (`libs/artifacts/src/types.ts`) with exactly the fields the spec's
  acceptance scenarios ask for: `filename`, `contentType`, `size`, `sharer: {displayName, initials,
  kind}`, `sharedAt`, plus `artifactId`/`openUrl`/`safeRenderMode`.
- Already resolves the uploader's identity the same way — `displayName`/`initials`/`kind`, with
  `kind` covering `'member' | 'guest' | 'agent'` — matching `ParticipantSection`'s own `kind` field
  in `libs/scribe/src/types.ts:57` exactly, so FR-002 (consistent attribution) falls out of reusing
  the same vocabulary rather than needing to be separately engineered.

**Precedent for this exact reuse shape**: `libs/scribe` already imports pure projection functions
from a sibling lib the same way — `import { ..., projectClaims, projectVetting } from
'@landfall/vetting'` (`postmortem.ts:7`), called after the main switch loop
(`postmortem.ts:251-265`) using a boolean flag (`hasVetting`/`hasClaims`) set during the loop to
decide whether to call the projector at all. `artifact.shared` handling follows the same two-part
shape: a lightweight flag/accumulation inside the switch loop (for participant-attribution and
timeline purposes — see R3), and a full `projectArtifacts(events)` call after the loop for the
list itself. No new cross-lib import pattern, no new dependency-declaration mechanism — `libs/scribe`
already resolves `@landfall/artifacts` the identical way it resolves `@landfall/vetting` (Nx
TS-path-mapped workspace import, confirmed no `package.json` "dependencies" entry is needed since
`@landfall/vetting` isn't listed there either).

**Alternatives considered**: Re-deriving a second, scribe-local fold directly from
`artifact.shared` payloads (dedup, disambiguation, and attribution logic duplicated a second time).
Rejected — the spec's own FR-007 explicitly forbids a second, parallel projection of the same
data, and duplicating `projectArtifacts`'s dedup/disambiguation logic would be exactly the kind of
drift risk this codebase's own established "no bespoke wiring, no second detector" precedent
(feature 046 SC-010, cited repeatedly elsewhere in this codebase) exists to prevent.

## R3 — Participant-contribution attribution (FR-002, FR-005)

**Decision**: Inside the main switch loop, add a `case 'artifact.shared':` that mirrors the
existing `edge.finding`/`edge.query`/... case (`postmortem.ts:118-144`) exactly: resolve the
participant key the same way (`` `${humanActorId}::${agentInstanceId ?? ''}` ``), increment
`contributions`, push an item string (`` `shared artifact: ${filename}` ``), and push a
`TimelineEntry`. This is what makes FR-002 (attribution matches the participant's OTHER
contributions, not a separate identity) and FR-005 (contribution count includes artifact shares)
true — participant attribution has to happen inside the existing per-event loop because that is
where every other event type's attribution already happens, and `ParticipantSection` is
accumulated incrementally across the whole loop, not rebuilt from a separate projection afterward.

**Rationale for NOT relying on `projectArtifacts`'s own `sharer` field for this part**:
`projectArtifacts`'s output is per-artifact (one `ArtifactView` per shared file), not per-participant
— it has no `agentInstanceId` field at all (only `displayName`/`initials`/`kind`, `libs/artifacts/
src/types.ts`'s `ArtifactView.sharer`), because the war room's own artifact list has never needed to
distinguish "two different edge agents belonging to the same human" the way the postmortem's
participant key already does (`humanActorId::agentInstanceId`). So participant-attribution reads
`artifact.shared`'s raw payload directly (which DOES carry `agentInstanceId`/`edgeAgentLabel`,
per `libs/artifacts/src/events.ts:43-49`), exactly like the `edge.*` case already does — while the
artifact LISTING itself (R2) reuses `projectArtifacts` verbatim. Two different needs from the same
event family, each served by the tool already built for it.

## R4 — New field on `PostmortemDraft`

**Decision**: Add `artifacts: ArtifactView[]` to `PostmortemDraft` (`libs/scribe/src/types.ts`),
always present (not optional-when-empty like `voice?`/`onCall?`/`wrongContext?`), populated as `[]`
when no artifacts were shared. This satisfies FR-004 (an incident with none is unaffected — an
empty array serializes identically to "nothing to show," and no new prose/section text is
generated) while keeping the field itself unconditionally on the type, matching `widgets`/
`participants`/`remediations`/`timeline`, which are also always-present arrays rather than optional
sections — `artifact.shared` is closer in kind to those (a list of concrete items) than to the
optional narrative sections (`voice`/`onCall`/`wrongContext`), which each represent a distinct kind
of incident (voice-collaborated, paged, contested) rather than a plain list.

**Alternatives considered**: An optional `artifacts?:` field, present only when non-empty, mirroring
`voice?`/`onCall?`. Rejected — `voice?`/`onCall?`/`wrongContext?` are optional because their
ABSENCE is itself meaningful (this incident had no voice collaboration / no paging / no contested
claims — a fact worth being silent about). An incident having zero shared artifacts is not a
distinct "kind" of incident in the same way; it is simply the common case, exactly like zero
remediations or zero widgets already renders as an empty array, not an absent field.

## R5 — Constitution & buy-vs-build

No new dependency (Principle I) — reuses an existing pure function from an existing sibling
library, following the exact cross-lib-reuse pattern (`@landfall/vetting`) already established in
the very file being changed. No new event type (Principle IV) — `artifact.shared` already exists;
this feature only teaches an existing projection to read it. No new database table, no migration
(consistent with the operator's own explicit decision, spec 113's scope boundary, to keep artifacts
event-sourced-only). No change to any write/approval path (Principle V — this is a read-only
summary projection, like every other part of `buildPostmortem()`). No change to tenant isolation
(Principle II — `buildPostmortem()` already only ever receives an already-tenant-scoped event list;
this feature adds no new data access of its own).
