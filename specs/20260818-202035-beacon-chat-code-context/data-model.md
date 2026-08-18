# Phase 1 Data Model: Beacon Real-Time Chat & Code-Context Investigator

No new tables and no new top-level event categories. Every entity below is either a new *variant* of an existing event-sourced type (Constitution Principle IV: the timeline stays the single source of truth) or a new field/state on an existing store. This section documents shape, not migrations — none are needed (append-only event payloads and an existing Org Memory table both already tolerate new fields/kinds without a schema change, matching the precedent set by `specs/20260817-095429-warroom-review-fixes`'s "zero migrations, three additive event types").

## Agent Turn Record

Not a new table — a new *disposition* of the existing `agent.message` timeline event (`AGENT_MESSAGE_EVENT`, `apps/core-api/src/diagnosis/reaction-events.ts:3`).

| Field | Type | Notes |
|---|---|---|
| `text` | string | the reply body, same as today |
| `disclosedAsTemplated` | boolean | **`false`** for every reply this feature produces (was always `true` before); the field name/shape is unchanged, only which value is now reachable |
| `groundedIn` | array of resource/seq references | NEW — what tool results/evidence this specific reply is based on, satisfying FR-006's "cites what it looked at"; empty/absent only for a `disclosedAsTemplated:true` legacy-path reply if that path is kept as a fallback |
| `respondingTo` | seq reference | existing pattern (a reply already references its source `chat.message` seq) — unchanged |
| `subInvestigationId` \| `humanActorId` scope | string, optional | present when the reply was produced inside a sub-investigation's scope (US3/FR-008), so `filterChatEvents()` continues to place it in that trail |

**Validation rules**: `groundedIn` MUST be non-empty whenever `disclosedAsTemplated` is `false` (a genuine turn always cites something, per FR-006) — mirrors the existing `RaiseHypothesisInputSchema`'s `evidence` non-empty rule (`libs/contracts/src/dto/agent.ts`) as precedent for "a claim without evidence is invalid," applied here to a reply rather than a hypothesis.

**Lifecycle**: append-only, like every other timeline event; no update/delete. A failed/timed-out turn (FR-007) still appends a reply event, with `text` carrying the honest failure message and `groundedIn` empty — never silence, per the spec's edge case.

## Directed-Turn Rate Window (D2)

New shared (not in-process) state backing FR-003/FR-009.

| Field | Type | Notes |
|---|---|---|
| key | `incidentId` (main room) or `(incidentId, subInvestigationId)` (US3) | two independent budgets, per FR-009 |
| window | rolling 60s, same semantics as today's `rateOk()`/`markReacted()` | only the storage backend changes (Redis/Valkey instead of `Map`), not the algorithm |
| `maxPerMin` | existing `CHAT_REACTION_MAX_PER_MIN` config, reused as-is | no new config surface required unless Phase 2 tasking finds the sub-investigation budget needs its own distinct default |

## Code Finding Widget

A new `WidgetTypeSchema` variant (`'codeFinding'`), not a new entity class — see `contracts/codefinding-widget.md` for the exact payload shape. Backed by the already-shipped `CodeRefSchema` (`libs/contracts/src/dto/agent.ts:31-42`) plus a captured snippet; no new persistent table (the payload lives on the `agent.widget.requested`/`agent.widget.executed` event pair, same as every other widget type).

| Field | Type | Notes |
|---|---|---|
| `codeRef` | `CodeRefSchema` (existing) | provider/owner/repo/ref/path/lineStart/lineEnd/pullRequestNumber/permalink — unchanged shape, reused |
| `snippet` | `{ lines: string[]; startLine: number }` | NEW — captured at finding time per Clarification Q3; never re-fetched on render |
| `findingSeq` | number | which `agent.finding`/`edge.finding` event this widget presents — provenance link |

## Service→Repository Mapping (automatic)

Extends the existing manual mapping shape already persisted by the GitHub integration (`specs/20260818-github-repo-integration`'s `repoMappings`) with provenance and confirmation state. Storage: an Org Memory entry (`apps/core-api/src/org-memory/org-memory.repository.ts`), not a new table — matches FR-017's "retrievable as part of the organization's durable memory" requirement directly, since Org Memory is that durable store.

| Field | Type | Notes |
|---|---|---|
| `serviceId` | string | the known service being mapped |
| `owner` / `repo` / `path?` | string | same shape as the existing manual mapping |
| `provenance` | `'manual' \| 'automatic'` | NEW — distinguishes an admin-entered mapping from the auto-pass's output |
| `status` | `'confirmed' \| 'pending-confirmation'` | NEW — a manual entry is always `confirmed`; an automatic entry is `confirmed` only above the (Phase 2-determined) confidence threshold, else `pending-confirmation`, per FR-015 |
| `confidence` | number (0–1), optional | present for automatic entries; absent for manual ones |

**Validation rules**: FR-016 — the automatic pass MUST NOT write a `provenance:'automatic'` entry over an existing `provenance:'manual'` entry for the same `serviceId`; the write path checks-then-skips rather than overwrites. A `pending-confirmation` entry MUST render/behave distinctly from a `confirmed` one everywhere it's surfaced (FR-015/SC-008) — enforced at the read/UI layer, not just by the stored field existing.

## ConnectedPlugin (widened, research D15 follow-up)

`libs/signals/src/registry/registry.ts:31-46`'s existing interface (`source`, `operations`, `connectionId?`, `label?`, `accountId?`) gains one new optional, generic field — not GitHub-specific, so any future plugin can use the same slot:

| Field | Type | Notes |
|---|---|---|
| `contextHint?` | string | plain descriptive text (e.g. a repo-mapping summary) folded into `opening-context.ts`'s narrative — explicitly never assigned into `ctx.scope`, preserving that file's existing prompt-injection-proof invariant (confirmed by direct source reading this session) |

No other `ConnectedPlugin` field changes.
