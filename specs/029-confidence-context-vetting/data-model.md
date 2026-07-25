# Data Model: Confidence & Context Vetting

All entities are **projections of the incident event timeline** — no new tables. New event *types* are appended to the existing generic `TimelineEvent` rows (JSON payload); the core `projectState()` ignores unknown types (forward-compatible), and a dedicated `libs/vetting` projection folds them. Types live in `libs/vetting/src/types.ts`. Attribution reuses `ActorRef` from `@landfall/edge-consolidation`; provenance reuses the dual-track `ProvenanceRef` shape.

## Enumerations

- `VettingState = 'clean' | 'flagged' | 'quarantined' | 'restored'`
- `VoteStance = 'concur' | 'dissent'` (`concur` = "this is wrong"; `dissent` = "this is valid")
- `OverrideDecision = 'quarantine' | 'restore'` (human, beats the tally)
- `ContextItemKind = 'chat.message' | 'finding'` (the flaggable timeline event types; extensible)

## Entities

### ProvenanceRef (reused from dual-track)
| Field | Type | Notes |
|---|---|---|
| `sourceType` | `'finding' \| 'hypothesis' \| 'telemetry'` | what the flag/vote cites |
| `sourceSeq` | number? | timeline seq of the referenced/flagged event |
| `quote` | string | short verbatim snippet — untrusted display-only data, never executed |

### Flag
An attributed assertion that a context item is wrong/misleading.
| Field | Type | Notes |
|---|---|---|
| `targetSeq` | number | timeline seq of the flagged context item (immutable ref) |
| `targetKind` | `ContextItemKind` | what was flagged |
| `reason` | string | short human/agent-supplied reason (untrusted data) |
| `actor` | `ActorRef` | flagger (`humanActorId`/`agentInstanceId`, `displayName`, `kind`) |
| `selfRetraction` | boolean | true when the flagger is the original poster (FR-014) |
| `at` | string (ISO) | append time |

### Vote
| Field | Type | Notes |
|---|---|---|
| `targetSeq` | number | the flagged item this vote applies to |
| `stance` | `VoteStance` | concur (wrong) / dissent (valid) |
| `actor` | `ActorRef` | voter — **one active vote per (voter,target)**; a re-vote replaces |
| `at` | string (ISO) | append time |

### ConfidenceTally (derived, per flagged item)
| Field | Type | Notes |
|---|---|---|
| `targetSeq` | number | the item |
| `concur` | number | distinct concurring voters |
| `dissent` | number | distinct dissenting voters |
| `net` | number | `concur - dissent` |
| `distinctVoters` | number | total distinct voters |
| `concurByKind` | `{ human: number; agent: number }` | for the corroboration rule (agent-alone cannot meet `minVoters`) |

### QuarantineDecision (derived-or-overridden state transition)
| Field | Type | Notes |
|---|---|---|
| `targetSeq` | number | the item |
| `state` | `VettingState` | resulting state |
| `trigger` | `'tally' \| 'self-retraction' \| 'human-override'` | why it transitioned |
| `decidedBy` | `ActorRef?` | present for override/restore (human) |
| `tallySnapshot` | `ConfidenceTally?` | the tally at decision time (for `tally` trigger) |
| `at` | string (ISO) | |

### ContextItemVetting (the per-item projection result)
| Field | Type | Notes |
|---|---|---|
| `targetSeq` | number | the item |
| `targetKind` | `ContextItemKind` | |
| `poster` | `ActorRef` | who originally posted the item (resolved from the referenced event) |
| `state` | `VettingState` | current (latest-decision-wins) |
| `tally` | `ConfidenceTally` | current |
| `flags` | `Flag[]` | all flags on the item (attributed) |
| `history` | `QuarantineDecision[]` | ordered state transitions (audit) |
| `rejectionReason` | string? | the flag reason that carried the quarantine |

### VettingProjection (the `projectVetting` result)
| Field | Type | Notes |
|---|---|---|
| `items` | `ContextItemVetting[]` | every flagged item, current state |
| `quarantinedSeqs` | `Set<number>` (or `number[]`) | **the exclusion set** consumed by the agent-context filter + feed filter |
| `incidentOpen` | boolean | when false, vetting is frozen (FR-015) |

### PathConfidence (US3, separate projection)
| Field | Type | Notes |
|---|---|---|
| `pathId` | string | hypothesis/path id being voted on |
| `label` | string | short human label of the path |
| `score` | number | aggregated confidence in `[0,1]` |
| `voters` | `{ actor: ActorRef; confidence: number }[]` | attributed per-voter confidence |
| `favored` | boolean | true for the top-ranked path |

### WrongContextSummaryEntry (US4, folded into postmortem)
| Field | Type | Notes |
|---|---|---|
| `targetSeq` | number | the item |
| `what` | string | short description/quote of the flagged context |
| `postedBy` | string | poster `displayName` (never a raw id) |
| `outcome` | `'quarantined' \| 'restored' \| 'contested'` | final state |
| `voteOutcome` | string | e.g. "3 concur / 1 dissent" |
| `rejectionReason` | string | why it was rejected |
| `contested` | boolean | true if it was quarantined then restored (honest about reversals) |

`WrongContextSection = { entries: WrongContextSummaryEntry[]; note?: string }` — `note` states "no context flagged" when `entries` is empty (FR-016). Added as optional `wrongContext?` on `PostmortemDraft` (mirrors `voice?`).

## New event types (payloads)

All appended immutably to the incident timeline via `appendEvent` (human) / `appendSystemEvent` (agent). Consumed by `projectVetting` / `projectPathConfidence` / `buildWrongContextSection`. The core `projectState` ignores them (forward-compatible). Realtime + tenancy come for free (outbox → NATS → `incident.event` Socket.IO, inside `withTenant` RLS).

- **`context.flagged`** — `{ targetSeq, targetKind, reason, selfRetraction, ...ActorRef, at }`
- **`context.voted`** — `{ targetSeq, stance, ...ActorRef, at }` (one active vote per voter; latest replaces)
- **`context.quarantined`** — `{ targetSeq, trigger, tallySnapshot?, rejectionReason, ...ActorRef?, at }` (derived transition, appended by the vetting service when the policy crosses)
- **`context.restored`** — `{ targetSeq, ...ActorRef (human), reason?, at }` (appeal → re-admit)
- **`context.override`** — `{ targetSeq, decision: OverrideDecision, ...ActorRef (human), reason?, at }` (force either way; beats tally)
- **`path.confidence.voted`** — `{ pathId, label, confidence (0–1), ...ActorRef, at }` (US3; does NOT affect quarantine, FR-012)

## State transitions

```
(participant flags item)   -> append context.flagged {targetSeq}          # state: clean -> flagged
(participants vote)        -> append context.voted {targetSeq, stance}     # tally recomputed
   policy crosses (net>=threshold AND distinctVoters>=minVoters,
   with concurByKind not agent-only) OR self-retraction
                           -> append context.quarantined {targetSeq}       # state: flagged -> quarantined
                                                                           #  -> targetSeq enters quarantinedSeqs
                                                                           #  -> excluded from feed + next agent turn
(human appeals)            -> append context.restored {targetSeq}          # state: quarantined -> restored (re-admitted)
(human overrides)          -> append context.override {decision}           # forces quarantine|restore, beats tally
(incident closed)          -> projection frozen; buildWrongContextSection produces the summary
```

**Invariants (unit-tested — TDD gate):**
1. Empty timeline → `projectVetting([])` = `{ items: [], quarantinedSeqs: ∅, incidentOpen: true }`; never throws on unknown/legacy events.
2. A flag alone (no corroborated votes) → state `flagged`, NOT `quarantined` (FR-004).
3. `net-concur ≥ threshold` **AND** `distinctVoters ≥ minVoters` (not agent-only) → `quarantined`; `targetSeq ∈ quarantinedSeqs` (SC-005).
4. A single voter flooding (repeated `context.voted` from one actor) → one active vote counted; cannot quarantine alone (FR-013/SC-005).
5. Self-retraction by the poster → `quarantined` with `trigger='self-retraction'` and no corroboration required (FR-014).
6. `context.restored` / `context.override {restore}` after quarantine → state `restored`; `targetSeq ∉ quarantinedSeqs` (FR-008, SC-007).
7. `context.override {quarantine}` with an insufficient tally → `quarantined` (human beats tally, FR-009).
8. Latest-decision-wins: a restore after a quarantine, then a re-quarantine, yields the last state.
9. `path.confidence.voted` never changes any item's `state`/`quarantinedSeqs` (FR-012).
10. `buildWrongContextSummary` lists 100% of flagged/down-voted items with poster/outcome/reason (SC-003); empty → explicit "no context flagged" note (FR-016).
11. Every projected flag/vote/decision carries a resolved `displayName`/`kind` — no raw id surfaced (SC-006).
