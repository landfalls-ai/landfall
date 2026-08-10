# Research: Explicit no-connection outcome for remediation execution

## R1 — Decouple from epic #289 story 1 (issue #290) by reusing the already-merged `resolve()`/`resolveConnection()`, not the not-yet-landed `resolveAwsCredentials()`

**Decision**: The gating check this feature adds calls the existing, already-shipped (feature 046)
pure function `resolveConnection(integrationId, connections, requestedId?)` (`libs/integrations/src/connection-resolver.ts:63`)
directly against `ConfigStore.list(tenantId)` — **not** `TenantCredentialResolver.resolve()` (which
also builds a live, credentialed plugin) and **not** story #290's planned `resolveAwsCredentials()`
method (`specs/084-remediation-credential-resolution/contracts/internal-interfaces.md`), which does
not exist on `dev` at the time of this writing.

**Rationale**:
- `resolveConnection` is pure (no I/O beyond the caller's own `ConfigStore.list()` read, no STS
  call, no secret read) — exactly matched to what a gating check needs: "does a usable connection
  exist," not "give me credentials." This also makes SC-001/SC-003's "zero AWS requests made"
  guarantee hold structurally, not by care.
- Story #290's own `data-model.md` states its new method is "cached under the same cache the
  sibling `resolve()` method uses, keyed identically by `(tenantId, 'cloudwatch', connectionId ?? '',
  '')`" — i.e., its author already designed it to share `TenantCredentialResolver`'s cache with the
  exact mechanism this feature calls. That means this feature and #290 cannot end up disagreeing
  about whether a connection is usable, and neither redoes real work the other already paid for,
  regardless of which merges first.
- This feature's own spec (Assumptions) explicitly anticipates #290 may not have landed yet on the
  branch this is implemented against, and directs the design to target #290's already-published
  contract rather than block on its merge. Calling the shared, already-merged primitive underneath
  both is the concrete way to honor that.
- Sibling story #291 (`specs/085-credential-guard-widen/`) recorded the same kind of order-
  independence explicitly ("expected to fail CI... if it merges first — that is the proof of
  correctness, not a bug to silence"); this feature does not need that fallback because it depends
  on nothing #290 introduces.

**Alternatives considered**:
- Depend on #290's `resolveAwsCredentials()` directly — rejected: couples this story's mergeability
  to an unmerged branch for no functional gain, since the pure connection-existence question this
  feature needs is already answerable today.
- Call `TenantCredentialResolver.resolve(tenantId, 'cloudwatch', connectionId)` (the full,
  credential-building read-side method) — rejected: it constructs a real, credentialed AWS plugin
  registry as a side effect of resolving `'ok'`, which is unnecessary work and an unnecessary AWS
  API surface for what is only ever used here to decide a status, and duplicates 290's own eventual
  credential build for the SAME call.

## R2 — A new `RemediationStatus` value, not a `reason`-string convention, and a duplicated (not imported) reason vocabulary

**Decision**: Add `'no-connection'` as a new member of the existing `RemediationStatus` union
(`libs/remediation/src/types.ts`). Add a new, small union `ConnectionRefusalReason = 'not-configured'
| 'ambiguous' | 'unknown-connection'` in the same file — a deliberate, minimal duplicate of the
subset of `@landfall/integrations`' `ConnectionResolution['status']` that excludes `'ok'` — rather
than importing the type from `@landfall/integrations` into `@landfall/remediation`.

**Rationale**:
- FR-001 requires distinguishability "by a top-level status alone." A new status value is the
  strongest, cheapest way to guarantee that — every consumer that already switches on
  `RemediationState.status`/`TrackProposal.status` (dual-track, scribe, the web remediation-stage
  map) gets a real, typed branch to handle rather than a string convention on `reason` a consumer
  could forget to check.
- `libs/remediation` is deliberately a small, dependency-free pure core (its own `index.ts` header:
  "No NestJS, no real writes"). Importing `@landfall/integrations` into it would be the *first*
  cross-library type dependency this lib has ever taken on, for three literal string values.
  Duplicating the three values, with an explicit code comment pointing at the source of truth PLUS
  a structural unit test asserting the duplicate stays a subset of `ConnectionResolution['status']`
  (excluding `'ok'`), is cheaper and keeps `libs/remediation` at zero external dependencies — the
  same trade the codebase has made before (`libs/remediation/src/types.ts`'s own `GuardDecision`
  reasons are a similarly small, self-contained literal union, not imported from anywhere).
- A CI-visible structural test is exactly what feature 073 and 079 already established as the
  pattern for "two vocabularies that must not silently drift" — this feature reuses that pattern
  rather than inventing a new one.

**Alternatives considered**:
- Import `ConnectionResolution['status']` from `@landfall/integrations` — rejected per the
  dependency-direction reasoning above.
- Encode the distinction only in the existing `reason: string` field on the `failed` event/status
  (no new status, no new field) — rejected: fails FR-001's "by a top-level status alone" bar
  directly, and silently reopens exactly the "a reader would have to know to inspect something"
  problem the parent issue's own design constraints call out for the `simulated` boolean.

## R3 — Reuse the existing `remediation.failed` event type; no new event type

**Decision**: The no-connection outcome is recorded via the SAME `REMEDIATION_EVENT_TYPES.failed`
event type (`libs/remediation/src/types.ts`), built by a new event-builder function
`connectionRefusedEvent()` (`libs/remediation/src/events.ts`) that adds two additive, optional
payload fields — `connectionReason: ConnectionRefusalReason` and `connectionId?: string` (the
requested connection, when one was named) — alongside the event's existing `reason: string` field
(populated from `describeResolution()`, unchanged shape, so every existing consumer that already
reads `.reason` as display text, e.g. `libs/scribe/src/postmortem.ts:166`, keeps working with zero
code change even before it is updated to recognize the new status distinctly).

**Rationale**: The parent issue's own design constraint states this directly — "whatever outcome is
introduced is a timeline event like every other transition. No schema migration — the existing
remediation event types carry a payload" — mirroring feature 027's `track` tag on
`remediation.proposed` and feature 048's `utteranceId` on `voice.segment`, both cited precedents in
this codebase for "extend an existing event's payload, do not mint a new type."

**Alternatives considered**:
- A new `remediation.no-connection` event type — rejected: an unjustified new event type when the
  existing `failed` type already carries a `remediationId`/`version`/`reason`/`executor`/`at`
  payload that fits; adding one here would need its own Complexity Tracking justification the
  Constitution Check found no need for.

## R4 — `reduceRemediation`'s fold decides the promoted status; replay of pre-feature events is unaffected

**Decision**: `reduceRemediation` (`libs/remediation/src/state-machine.ts`), on a `failed` event,
checks for `p.connectionReason`. If present, `state.status = 'no-connection'` and
`state.connectionReason`/`state.result.error` are set from the payload. If absent (every event
recorded before this feature, and every genuine adapter-reported failure recorded after it),
`state.status = 'failed'` exactly as today.

**Rationale**: This is a pure, additive branch inside an existing `switch` case — verified by
reading `state-machine.ts` directly (no other code path sets `.status = 'failed'`), so a pre-feature
timeline replays byte-identically (FR-006's replay-safety implication, and the spec's own Edge Case
"replay of a timeline recorded before this feature shipped").

## R5 — Downstream renderers verified by reading the actual code, not assumed to degrade safely

Three consumers were checked directly against their current source, because "a new union member
degrades safely" is exactly the kind of claim this codebase's own conventions (see feature 073,
079) insist on verifying rather than asserting:

1. **`apps/web/src/features/warroom/remediationStatus.ts`** (`deriveRemediationStatus`) — its own
   `RemediationStage` union and `switch (e.type)` are a **second, independently hand-duplicated**
   status projection (not a re-export of `RemediationState`), keyed on the raw timeline event
   `type`, not on `RemediationState.status`. Today its `'remediation.failed'` case unconditionally
   sets `stage: 'failed'`. **This does NOT degrade safely** — every no-connection outcome would
   render identically to a genuine adapter failure in the war-room chat feed, which is precisely the
   collapse FR-003/FR-005 prohibit. Requires a code change: `RemediationStage` gains
   `'no-connection'`; the `'remediation.failed'` case checks `p.connectionReason` the same way the
   reducer does. `messageRenderers.tsx:332-333` (the two `mine === 'executed'` / `mine === 'failed'`
   note branches shown to the responder inline in chat) needs a third `mine === 'no-connection'`
   branch — this is the most directly responder-facing surface Story 1 describes, so it is in scope,
   not optional polish.
2. **`libs/scribe/src/postmortem.ts`** (`RemediationLedgerEntry`, `buildSummary`) — also a
   **third**, independently hand-duplicated status field (`cur.status`), set unconditionally to
   `'failed'` in the `'remediation.failed'` case (`postmortem.ts:161-166`). Its existing
   `text: ... ${s(p.reason)}` already reads sensibly for the no-connection case with zero change
   (the `reason` field is preserved per R3), but `cur.status`/`buildSummary`'s `executed`/`failed`
   tallies (`postmortem.ts:347-348`) do NOT distinguish it — **requires a code change** for FR-007's
   "labeled with which of the three actually happened," not just a readable sentence.
3. **`libs/mcp-gateway/src/brief.ts` + `apps/core-api/src/mcp-gateway/incident-reader.ts`** — here,
   by contrast, `TrackProposal.status` (`libs/dual-track/src/types.ts:52`) is declared as
   `RemediationStatus | 'superseded'` — a genuine re-export, not a duplicate — so `tracks.fast`/
   `tracks.mitigation` (`incident-reader.ts:392`) already carry `status: 'no-connection'` correctly
   with **zero code change** to `libs/dual-track`. What DOES need a change: `BriefInput.remediation`
   (`brief.ts:60-64`) is a **pre-aggregated count triple** (`proposedCount`/`approvedCount`/
   `executedCount`) computed at `incident-reader.ts:431-433` — a no-connection outcome currently
   falls into none of the three, so it would silently vanish from the manager brief and from
   `deriveContainment`'s (`brief.ts:363-388`) containment-state derivation, which is worse than
   today (today it would at least count, wrongly, as `executedCount`). Requires: a fourth
   `noConnectionCount` field on `BriefInput.remediation`, computed alongside the other three, and a
   `deriveContainment` branch so a no-connection-only remediation state is reported (e.g. "a
   mitigation could not run — no cloud connection") rather than falling through to `state: 'unknown'`.

**Conclusion**: this feature is NOT purely an additive union with free propagation — three
independently-duplicated status projections exist in this codebase for the remediation lifecycle
(`apps/web`, `libs/scribe`, and the counted/aggregated shape in `libs/mcp-gateway`), and all three
need a small, concrete code change for FR-007/User Story 4 to actually hold. Only `libs/dual-track`
propagates the new status for free. This is recorded here precisely so the tasks phase does not
under-scope the feature to "add one union member and stop."
