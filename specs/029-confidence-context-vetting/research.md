# Research: Confidence & Context Vetting

Phase 0 — decisions and rationale. The spec had **no `[NEEDS CLARIFICATION]` markers**; the open questions here are design choices resolved against the constitution and the existing codebase. Where the user's intent left a value open, the choice is recorded here and in the spec's Assumptions (informed defaults, tunable).

## D1 — Vote model + quarantine threshold + corroboration

**Decision**: One participant, **one active vote per item** (concur=wrong / dissent=valid), updatable (a re-vote replaces the prior vote, never duplicates). An item is **quarantined** when `net-concur ≥ threshold` (default `2`) **AND** `distinct concurring voters ≥ minVoters` (default `2`) — OR a **self-retraction** by the poster — OR an explicit **human override**. Human and agent votes carry equal base weight in the tally, but an **agent alone cannot satisfy `minVoters`** (an agent vote does not count toward the distinct-human-voter corroboration minimum for suppressing a human's context), and a **human override always beats the tally**.
**Rationale**: The user wants "ALL agents AND ALL humans" to vote, but Principle V (human-in-the-loop) and Principle II (default-deny, no lone actor) require that a single flooder — human or agent — cannot unilaterally suppress valid context (SC-005). A net + distinct-voter rule is the simplest tally that satisfies FR-004/FR-013 while staying a pure function of the events. Thresholds are config so an org can tune sensitivity.
**Alternatives rejected**: Simple majority (fails with 1 voter; no corroboration) — rejected. Weighted trust scores per participant — rejected: not machine-simple, invites gaming, and premature; equal weight + human override is honest and auditable.

## D2 — Who/what can vote + weighting

**Decision**: Humans, guests, and agents can all flag and vote (symmetric across `ParticipantKind = 'member'|'guest'|'agent'`). Attribution reuses `ActorRef` (`humanActorId`/`agentInstanceId` + server-stamped `displayName`/`kind`, `initialsOf()` derived) — never a raw id in any surfaced view. Agents vote via the same event path the diagnosis/chat-reactor already use (`appendSystemEvent`, `actorType='system'`, `actorId='diagnosis-agent'`).
**Rationale**: FR-001/FR-002/FR-010 + features 006/022/024 already provide the identity/attribution primitives; reusing them keeps "never a raw id" (SC-006) for free.
**Alternatives rejected**: Humans-only voting — rejected: the user explicitly wants agents to vote too. Distinct agent identity scheme — rejected: reuse the existing actor model.

## D3 — Quarantine enforcement point (the core safety property)

**Decision**: Quarantine is a **projection filter applied at the two agent-context-assembly boundaries**, not a store mutation:
1. `apps/core-api/src/diagnosis/diagnosis.service.ts` — the `ports.room.updates(_c, sinceSeq)` closure (which today filters the timeline to `ROOM_ACTIVITY_TYPES` and hands the agent a compact `{seq,type,who,text}` list). Feature 029 additionally drops any `seq` in the quarantined-seq set from `projectVetting(...)`.
2. `apps/core-api/src/diagnosis/chat-reaction.service.ts` — the `react()` timeline reads that gather findings/hypotheses/latest proposal. Same filter.
The web feed applies the equivalent filter client-side by re-projecting the `incident.event` stream (quarantined items move to an "under review" area).
**Rationale**: This is the exact point where context enters an agent (SC-001, "0% of agent context windows"). Filtering here — rather than deleting or mutating events — keeps event-sourcing intact (Principle IV, FR-018) and reuses the existing untrusted-data posture (items that pass the filter are still data, never instructions — FR-007/SC-004). The guarantee is **next-turn exclusion**: a turn already in flight when quarantine lands is recorded as having read now-quarantined context (traceable), and every subsequent turn excludes it.
**Alternatives rejected**: Delete/redact the underlying timeline event — rejected: violates immutable event-sourcing and loses audit/replay. Filter only in the store read model (not the agent closures) — rejected: would still let the agent-facing `room.updates` path leak quarantined items.

## D4 — Appeal / restore / human override

**Decision**: Quarantine is **default-reversible**. A human appends `context.restored` (re-admits the item to feed + agent context) or `context.override {decision: 'quarantine'|'restore'}` (force either way, beats the tally). All are appended, attributed events; a restored item can be re-flagged and re-contested. The projection always reflects the **latest** decision per item.
**Rationale**: FR-008/FR-009 + Principle V; prevents a correct fact from being silently lost (the user's stated risk). Latest-decision-wins mirrors the dual-track "latest supersedes" and status-widget upsert conventions.
**Alternatives rejected**: Irreversible quarantine — rejected: violates the reversibility guardrail and risks losing correct context. Auto-restore on timeout — rejected: silent, non-auditable; a human decision is required.

## D5 — How the end-summary folds into the postmortem

**Decision**: Extend `libs/scribe` — add a `WrongContextSection` interface + an optional `wrongContext?` field on `PostmortemDraft` (mirroring the existing `voice?` section), and a `buildWrongContextSection(...)` helper folded into `buildPostmortem`'s existing `switch` over the timeline. No signature change — `buildPostmortem` just reads the new vetting event types. When nothing was flagged, the section states so explicitly (FR-016).
**Rationale**: FR-015 + Principle IV (postmortem-for-free from the log). The voice section is the exact precedent for an optional projection folded in only when its events exist. Keeps the summary a pure projection.
**Alternatives rejected**: A separate summary document/endpoint — rejected: the user wants it produced "when the investigation finishes," which is exactly the postmortem draft; folding in reuses the ledger-section pattern.

## D6 — Where the decision logic lives

**Decision**: A new pure, framework-free lib **`libs/vetting`** (`types` + `events` + `policy` + `vetting` projection + `confidence` + `summary`), unit-tested in isolation; alias `@landfall/vetting` in `tsconfig.base.json`. NestJS wiring is a thin new `VettingModule` (flag/vote/appeal/override + read projections) plus the exclusion filter in `DiagnosisModule`.
**Rationale**: Mirrors `libs/dual-track` / `libs/scribe` / `libs/edge-consolidation` — pure timeline projections are the established pattern (Principle IV, testability Principle VII). Keeps the quarantine decision a pure, gate-testable function.
**Alternatives rejected**: Logic inside core-api services — rejected: harder to unit-test the tally/threshold/corroboration gate; violates the repo's pure-lib convention.

## D7 — Provenance & confidence representation

**Decision**: Reuse the canonical shapes: `confidence: number` in `[0,1]` (as findings/hypotheses/dual-track already use) for path-confidence, and `ProvenanceRef { sourceType: 'finding'|'hypothesis'|'telemetry'; sourceSeq?: number; quote: string }` (dual-track) for the citation a flag/vote references. `sourceSeq` points at the flagged timeline event; `quote` is a short verbatim snippet treated as untrusted display-only data.
**Rationale**: Principle IV (every claim carries provenance), FR-010/SC-006; consistency with 004/027 avoids a second confidence dialect.
**Alternatives rejected**: Free-text rationale only — rejected: not machine-checkable for SC-006 and diverges from the existing model.

## D8 — Confidence voting on paths vs. item-vetting reuse

**Decision**: Path-confidence is a **separate lightweight projection** (`projectPathConfidence`) over `path.confidence.voted` events keyed by hypothesis/path id, producing an attributed per-path tally and a favored direction. It shares the vote-attribution primitives with item-vetting but does **not** feed the quarantine decision (FR-012 — it is one input, never binding).
**Rationale**: US3 is a distinct, lower-priority journey; keeping it a separate projection avoids coupling "which direction is favored" with "which item is quarantined."
**Alternatives rejected**: Model paths as flaggable items — rejected: conflates steering with suppression and risks quarantining a hypothesis by low confidence (which FR-012 forbids).

## Buy-vs-build evidence (Principle I)

No infrastructure capability is introduced. Every non-core dependency (event bus/outbox, RLS tenancy, realtime fan-out, identity/attribution, rate limiting via `@nestjs/throttler`, the postmortem projection) is an already-adopted internal/OSS component reused as-is. Nothing new to evaluate.
