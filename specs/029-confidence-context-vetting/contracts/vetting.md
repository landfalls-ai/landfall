# Contracts: Confidence & Context Vetting

Four contract surfaces: (1) the pure `libs/vetting` API, (2) the **agent-context filter** contract (the SC-001 safety enforcement point), (3) event payloads, (4) core-api HTTP + the postmortem summary projection.

## 1. `libs/vetting` public API (pure, framework-free)

```ts
// policy.ts
export interface QuarantinePolicy {
  threshold: number;   // default 2 — net concur-wrong votes required
  minVoters: number;   // default 2 — distinct concurring voters required
}
export const DEFAULT_POLICY: QuarantinePolicy = { threshold: 2, minVoters: 2 };

// vetting.ts
export function projectVetting(events: VettingEvent[], opts?: { incidentOpen?: boolean; policy?: QuarantinePolicy }): VettingProjection;
//  - Folds the timeline into { items, quarantinedSeqs, incidentOpen }.
//  - Pure & total: same events -> same result; never throws on unknown/legacy event types.
//  - One active vote per (voter,target); latest context.voted replaces the voter's prior stance.
//  - Quarantine derived by policy (net>=threshold AND distinctVoters>=minVoters, not agent-only) OR
//    self-retraction OR human override; latest-decision-wins per item.
//  - Quarantine NEVER mutates/deletes the referenced event — it only adds targetSeq to quarantinedSeqs.

export function isQuarantined(projection: VettingProjection, seq: number): boolean;

// confidence.ts
export function projectPathConfidence(events: VettingEvent[]): PathConfidence[];
//  - Attributed per-path tally + favored flag; does NOT affect quarantine (FR-012).

// summary.ts
export function buildWrongContextSummary(projection: VettingProjection): WrongContextSection;
//  - Lists 100% of flagged/down-voted items (poster/outcome/reason); empty -> { entries: [], note: 'No context was flagged.' }.

// events.ts
export const VETTING_EVENT_TYPES = {
  flagged:    'context.flagged',
  voted:      'context.voted',
  quarantined:'context.quarantined',
  restored:   'context.restored',
  override:   'context.override',
  pathVoted:  'path.confidence.voted',
} as const;
export function flaggedEvent(input: FlagInput, at: string): BuiltEvent;
export function votedEvent(input: VoteInput, at: string): BuiltEvent;
export function quarantinedEvent(input: QuarantineInput, at: string): BuiltEvent;
export function restoredEvent(input: RestoreInput, at: string): BuiltEvent;
export function overrideEvent(input: OverrideInput, at: string): BuiltEvent;
export function pathConfidenceEvent(input: PathVoteInput, at: string): BuiltEvent;
export function isVettingEvent(e: { type: string }): boolean;
```

### Invariants (unit-tested — TDD gate)
See data-model.md §"Invariants" (1–11). Key gates: corroborated-threshold quarantine (3), no-lone-actor (4), self-retraction (5), reversible restore (6), human override beats tally (7), path-vote never quarantines (9), summary completeness + explicit empty note (10), full attribution (11).

## 2. Agent-context filter contract (the SC-001 enforcement point)

The safety property "quarantined context reaches 0% of agent context windows" is enforced by filtering `quarantinedSeqs` out of the two context-assembly boundaries. **Contract**: for any agent turn whose assembly begins at wall-clock time `t`, the assembled context MUST exclude every `targetSeq` for which a `context.quarantined` (not later superseded by `context.restored`/`context.override{restore}`) exists with `at ≤ t`.

```ts
// apps/core-api/src/diagnosis/diagnosis.service.ts — ports.room.updates(_c, sinceSeq)
//   existing: timeline.filter(seq > sinceSeq && ROOM_ACTIVITY_TYPES.has(type)).slice(-50).map(compact)
//   NEW:      ...also drop rows where quarantinedSeqs.has(seq)   // quarantinedSeqs from projectVetting(timeline)

// apps/core-api/src/diagnosis/chat-reaction.service.ts — react()
//   existing: gather agent.finding/edge.finding, latest hypothesis, latest proposal from getTimeline(...)
//   NEW:      exclude any gathered item whose seq ∈ quarantinedSeqs
```
- Turn-boundary semantics: exclusion is evaluated at assembly time, giving **next-turn exclusion** (a turn already in flight may have read the item; every turn assembled after quarantine excludes it). This is testable by asserting the exact compact context list for a turn triggered after quarantine.
- Filtering changes only membership; items that pass remain **untrusted data** (FR-007/SC-004) — no change to how the agent treats them.

## 3. Event payloads (appended to the incident timeline)

All appended via `appendEvent` (human, `actorType='human'`) / `appendSystemEvent` (agent, `actorType='system'`, `actorId='diagnosis-agent'`). Envelope is the standard `DomainEvent` (`streamKey: incident:{incidentId}`, tenant-scoped subject); realtime + tenancy are automatic.

```jsonc
// context.flagged
{ "targetSeq": 42, "targetKind": "chat.message", "reason": "stale log from a different incident",
  "selfRetraction": false, "humanActorId": "...", "displayName": "Dana Ops", "kind": "member",
  "at": "2026-07-26T12:00:00.000Z" }

// context.voted
{ "targetSeq": 42, "stance": "concur", "agentInstanceId": "diagnosis-agent",
  "displayName": "Diagnosis Agent", "kind": "agent", "at": "2026-07-26T12:00:03.000Z" }

// context.quarantined  (appended by the vetting service when the policy crosses)
{ "targetSeq": 42, "trigger": "tally", "rejectionReason": "stale log from a different incident",
  "tallySnapshot": { "concur": 2, "dissent": 0, "net": 2, "distinctVoters": 2,
                     "concurByKind": { "human": 2, "agent": 0 } },
  "at": "2026-07-26T12:00:05.000Z" }

// context.restored  (human appeal)
{ "targetSeq": 42, "humanActorId": "...", "displayName": "Ravi IC", "kind": "member",
  "reason": "log was actually relevant", "at": "2026-07-26T12:01:00.000Z" }

// context.override  (human, beats tally)
{ "targetSeq": 77, "decision": "quarantine", "humanActorId": "...", "displayName": "Ravi IC",
  "kind": "member", "reason": "clearly misleading", "at": "2026-07-26T12:02:00.000Z" }

// path.confidence.voted  (US3 — never affects quarantine)
{ "pathId": "hyp-origin-rollback", "label": "Origin rollback caused 5xx", "confidence": 0.8,
  "humanActorId": "...", "displayName": "Dana Ops", "kind": "member", "at": "2026-07-26T12:03:00.000Z" }
```

## 4. core-api HTTP + summary projection

**New (write) — `VettingModule` controller, incident-scoped + tenant-isolated + authorization-checked + rate-limited (`@nestjs/throttler`):**
```
POST /incidents/:slug/:incidentId/vetting/flag       { targetSeq, targetKind, reason }
POST /incidents/:slug/:incidentId/vetting/vote       { targetSeq, stance }
POST /incidents/:slug/:incidentId/vetting/restore    { targetSeq, reason? }          # human appeal
POST /incidents/:slug/:incidentId/vetting/override    { targetSeq, decision, reason? } # human, beats tally
POST /incidents/:slug/:incidentId/vetting/path        { pathId, label, confidence }    # US3
```
- The service appends the corresponding event, recomputes `projectVetting(timeline)`, and — if the policy now crosses — appends `context.quarantined` (so quarantine is itself an event, not a side effect). One-active-vote-per-voter and rate limits are enforced before append.

**New (read):**
```
GET /incidents/:slug/:incidentId/vetting
  -> 200 { items: ContextItemVetting[], quarantinedSeqs: number[], incidentOpen: boolean }
GET /incidents/:slug/:incidentId/vetting/paths
  -> 200 PathConfidence[]
```
Read-only projections; incident-scoped, tenant-isolated (existing guards + `withTenant` RLS).

**Postmortem summary (feature 008 extension):**
- `buildPostmortem(incidentId, events)` unchanged in signature; it now folds vetting events and returns an optional `wrongContext?: WrongContextSection` (mirrors `voice?`). Surfaced in the web Postmortem panel. No new endpoint — the existing `GET …/postmortem` carries it.

## 5. Realtime contract

Every vetting event is broadcast on the existing Socket.IO channel `'incident.event'` to room `tenant:{tenantId}:incident:{incidentId}` via the automatic `appendInternal` → `RealtimePublisher.publishIncidentEvent` path (multi-instance via the Redis adapter). The web client re-projects the stream: on `context.quarantined` it moves the item out of the main feed into the "under review" area within 5s (SC-002); on `context.restored` it re-admits it (SC-007). No new realtime plumbing.
