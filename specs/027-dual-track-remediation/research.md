# Research: Dual-Track Remediation

Phase 0 — decisions and rationale. The spec had **no `[NEEDS CLARIFICATION]` markers**; the open questions here are design choices resolved against the constitution and the existing codebase.

## D1 — Reuse feature-007 execution vs. build a parallel path

**Decision**: Each track proposal is an ordinary feature-007 remediation proposal carrying a `track` tag; approval/dry-run/execute machinery is reused verbatim.
**Rationale**: Constitution I (core-only) — the approval gate, version-binding hash (`versionOf`), guard (`canExecute`), and the dry-run `SimulationWriteAdapter` already encode the exact human-in-the-loop safety property (Principle V) the spec demands (FR-006/FR-015). Rebuilding it would duplicate the most safety-critical code.
**Alternatives rejected**: A standalone dual-track execution service — rejected: duplicates the guard/adapter and risks divergence in the safety property.

## D2 — Where the two-track decision logic lives

**Decision**: New pure, framework-free lib `libs/dual-track` (types + `projectTracks` + `proposal-builder` + widget builder + event helpers), unit-tested in isolation.
**Rationale**: Mirrors `libs/remediation`, `libs/edge-consolidation`, `libs/scribe` — pure projections of the timeline are the established pattern (Principle IV, testability Principle VII). Keeps `libs/remediation` focused on execution.
**Alternatives rejected**: Put logic inside core-api services — rejected: harder to unit-test the gate properties; violates the repo's pure-lib convention. Extend `libs/remediation` — rejected: mixes agent-facing projection with the execution guard.

## D3 — How "both tracks always present + kept current" is modeled

**Decision**: Event-sourced. Each track's current proposal is the latest `agent.remediation.proposed` event whose payload has `track === <lane>`; a refresh appends a new proposal (new version) that **supersedes** the prior one by recency. `projectTracks(events)` folds the timeline into `{ fast, mitigation }` (current + prior versions).
**Rationale**: Principle IV — supersession is an append, never a mutation; full history is retained for audit/postmortem (FR-010/FR-012). Latest-wins matches the existing status-widget upsert pattern (026).
**Alternatives rejected**: Mutable "current proposal" row — rejected: violates event-sourcing and loses history.

## D4 — Combined widget vs. two widgets

**Decision**: One widget `w-remediation` (a `logView`-style card, same realization path as `w-status`) showing both lanes, each visibly distinct, with a temporary badge + follow-up pointer on the fast fix.
**Rationale**: Spec US3/FR-009 require both tracks *together* in one place; reuses the portable widget spec + live-canvas delivery (003/005) and the single-widget upsert mechanics (026). No freeform HTML (Principle: generative UI over a portable spec).
**Alternatives rejected**: Two separate widgets — rejected: spec explicitly wants one shared picture; two cards fragment the "now vs proper" contrast.

## D5 — Honest "none available / root cause undetermined"

**Decision**: When no safe fast action exists, or the root cause is unknown, the track carries an explicit sentinel proposal (`kind: 'none'` / `rootCause: undetermined`) rather than being absent or fabricated.
**Rationale**: FR-014 + Principle IV/V (no fabrication; provenance or an explicit "insufficient evidence" note). Keeps SC-001 (both tracks always present) satisfiable truthfully.
**Alternatives rejected**: Omit the track when empty — rejected: fails SC-001 and hides that the agent considered it.

## D6 — Independent approval per track

**Decision**: Each track is a distinct `remediationId`; approval binds to that id+version. Approving one never authorizes the other.
**Rationale**: FR-007; falls out naturally from D1 (two separate 007 proposals). The version hash already invalidates an approval when a superseding proposal changes the action (FR + edge case: approval bound to a superseded version).
**Alternatives rejected**: Shared approval for both — rejected: violates FR-007 and conflates a temporary patch with the durable fix.

## D7 — Provenance representation

**Decision**: Each proposal payload carries a `provenance: ProvenanceRef[]` array, each ref pointing at a supporting finding/hypothesis/telemetry (by event seq/id + short quote), or an explicit `insufficientEvidence: true`.
**Rationale**: Principle IV ("every agent claim MUST carry provenance"), FR-008/SC-006.
**Alternatives rejected**: Free-text rationale only — rejected: not machine-checkable for SC-006.

## Buy-vs-build evidence (Principle I)

No infrastructure capability is introduced. Every non-core dependency (approval gate, event bus, widget engine, realtime) is an already-adopted internal component reused as-is. Nothing new to evaluate.
