# Data Model: Main-Context Governance Visibility

**Feature**: `20260903-101046-shared-context-governance` | **Date**: 2026-09-03
**Rule of the model**: the incident timeline is the only store. Every entity below is either an
event family appended to `timeline_events` (`libs/persistence/prisma/schema.prisma:860-877`), a pure
projection over it, or an organization setting column. Nothing is a mutable incident record.

## Where each entity lives

| Entity | Kind | Location | Basis |
|---|---|---|---|
| Context Item, Main Context status, Transition, Pull list, Roster | projection | `libs/vetting/src/governance.ts` (new) | composes `projectClaims`, `projectVetting`, `projectProposals`, and the pull fold |
| Pull | event `governance.pulled` | appended by `apps/core-api/src/edge/context-pull.service.ts` (new) | R4 |
| Vote reason | additive payload field on `context.voted` | `libs/vetting/src/events.ts:73-82`, `types.ts:81-86` | R3 |
| Stated confidence on a finding | additive payload field on `claim.staged` | `events.ts:183-196` | R12 |
| Retraction delivery | routing rule + `RouteParticipant.pulledThroughSeq` | `libs/context-frame/src/route.ts`, `apps/core-api/src/edge/edge-routing.service.ts` | R5 |
| Governance Settings | columns on `organizations` | `schema.prisma:65-190`, migration `0053` | R7, R8 |
| Main Context record section | scribe section | `libs/vetting/src/governance.ts` builder, `libs/scribe/src/types.ts` re-export | R9 |
| Awaiting-decision brief | frame brief section | `libs/context-frame/src/brief.ts` | R10 |
| Protected wall item | client-only view model | `libs/warroom-ui/src/warroom/CanvasWall.tsx` | R6 |

## 1. Context Item — projection, one shape for both kinds

```ts
type ContextItemKind = 'finding' | 'proposal';
type ContextItemState =
  | 'waiting'      // finding: staged; proposal: open
  | 'in-context'   // finding: admitted and not quarantined; proposal: accepted and not quarantined
  | 'removed'      // was in-context, its anchor event is quarantined (029)
  | 'rejected'     // proposal: verdict rejected
  | 'withdrawn';   // finding or proposal withdrawn by author (content not shown)

interface ContextItem {
  kind: ContextItemKind;
  ref: { seq: number } | { proposalId: string; openedAtSeq: number; decidedAtSeq?: number };
  anchorSeq: number;             // the seq 029 flags: claim.staged seq, or proposal.decided seq
  state: ContextItemState;
  statement: string;             // '' when withdrawn
  subject?: string;              // proposals: normalized lineKey
  proposer: ActorDisplay;        // { displayName, kind, viaAgent?: string }
  proposedAt: string;            // ISO, from the staging/opening event
  statedConfidence?: number;     // 0..1, from claim.staged.confidence or the opening agent signal
  derivedLevel?: EvidenceLevel;  // findings only, from AdmissionOutcome.level (explanation lattice)
  claimClass?: ClaimClass;       // findings only
  bar: FindingBar | ProposalBar; // see below
  tally: { for: number; against: number; required: number; humanFor: number; humanAgainst: number };
  positions: Position[];         // human votes / corroborations, latest per person
  signals: AgentSignal[];        // agent evidence, never counted
  verifications: Verification[]; // claim.verified records
  entry?: EntryTrail;            // present iff the item ever entered
  removals: RemovalTrail[];      // 0..n, ordered; each may carry a restoration
  pulls: PullSummary[];          // one per member, most recent pull that included this item
  closenessToDecision: number;   // 0..1, ordering key for the waiting list (FR-009)
}

interface FindingBar  { kind: 'corroboration'; corroborators: number; requireMember: boolean; requireHuman: boolean; contradictionPenalty: number }
interface ProposalBar { kind: 'majority'; joinedHumans: number; required: number }

interface Position     { by: ActorDisplay; position: 'support' | 'oppose'; reason?: string; at: string; castVia?: 'panel' | 'web' | 'chat-bridge' }
interface AgentSignal  { by: ActorDisplay; position: 'support' | 'oppose'; confidence: number; examinedArtifacts: string[]; reason?: string; at: string }
interface Verification { outcome: 'succeeded' | 'failed'; descriptorRef: string; detail: string; by: 'verification-service'; at: string }

interface EntryTrail {
  at: string; atSeq: number;
  reason: 'bar-met' | 'auto-verified' | 'human-override' | 'grandfathered' | 'majority' | 'gate-off' | 'gate-shadow';
  requiredBar: FindingBar | ProposalBar;
  snapshot?: DenominatorSnapshot;   // proposals: proposal.decided.snapshot
  contributions: Position[];        // the positions that counted, in order
  verifiedBy: Verification[];
  overriddenBy?: ActorDisplay;      // human-override
}

interface RemovalTrail {
  flaggedBy: ActorDisplay; flagReason: string; flaggedAt: string;
  votes: Array<{ by: ActorDisplay; stance: 'concur' | 'dissent'; reason?: string; at: string }>;
  quarantinedAt: string; quarantinedAtSeq: number; trigger: QuarantineTrigger; rejectionReason: string;
  restored?: { by: ActorDisplay; reason: string; at: string };
}

interface PullSummary { member: ActorDisplay; channel: 'agent-session' | 'edge-companion'; at: string; throughSeq: number }
```

**Derivation rules**
- `state` for a finding: `withdrawn` if `AdmissionState==='withdrawn'`; else `removed` if `anchorSeq ∈
  quarantinedSeqs` and the item was ever admitted; else `in-context` if `anchorSeq ∈ admittedSeqs`;
  else `waiting`.
- `state` for a proposal: from `ProposalEntry.state`; `accepted` maps to `in-context` unless
  `decidedAtSeq ∈ quarantinedSeqs`, then `removed`; `rejected` and `withdrawn` map directly.
- `entry.reason`: findings from `claim.admitted.trigger`; when the gate mode at admission time was
  `off`/`shadow` (no `claim.admitted` event exists because `reconcile` early-returns,
  `admission.service.ts:272`) the reason is `gate-off`/`gate-shadow` and `entry.at` is the staging
  time. Proposals: `majority`, with `snapshot` from `proposal.decided`.
- `pulls`: for each member, the most recent `governance.pulled` whose `throughSeq ≥ entry.atSeq`.
  A member with no such pull is absent from `pulls` and shown as behind in the roster.
- `closenessToDecision`: findings `min(1, net / requiredCorroborators)`; proposals
  `max(humanFor, humanAgainst) / required`. Ties broken by age (older first).
- Withdrawn items expose `statement: ''` and no positions (FR-012).

## 2. Main Context status + roster + transitions — projection

```ts
interface GovernanceProjection {
  status: { inContext: number; waiting: number; removed: number; lastChangeAt?: string; lastChangeSeq: number;
            gateMode: 'off' | 'shadow' | 'on'; gateEnabledAt?: string;
            declaredAt: string; stage: LifecycleStage };   // FR-022: from incident.opened and the last stage.changed
  items: ContextItem[];
  roster: RosterEntry[];
  transitions: Transition[];
  headSeq: number;
}
interface RosterEntry {
  member: ActorDisplay; leaseLive: boolean;
  agents: Array<{ agentInstanceId: string; label?: string; channel: PullSummary['channel']; lastPullAt?: string; lastPullThroughSeq?: number }>;
  current: boolean;                 // some agent's lastPullThroughSeq ≥ status.lastChangeSeq
  behindSince?: string;             // status.lastChangeAt when !current and a pull exists
  noAgentBound: boolean;            // no edge.participant.joined for this human
}
interface Transition { seq: number; at: string; kind: 'entered' | 'removed' | 'restored' | 'rejected' | 'withdrawn' | 'declared' | 'stage'; item?: ContextItem['ref']; label: string }
```

- `roster` members come from `JoinedHumansService.foldRoster`'s `members` (humans only, with lease);
  agent bindings from `edge.participant.joined`; pulls from the fold.
- `transitions` fold: `incident.opened` → `declared`; `stage.changed` → `stage`; `claim.admitted` and
  `proposal.decided{accepted}` → `entered`; `context.quarantined` on an anchor seq → `removed`;
  `context.restored` → `restored`; `proposal.decided{rejected}` → `rejected`; `claim.withdrawn`,
  `proposal.withdrawn` → `withdrawn`; `claim.demoted` → `removed` with label "returned to staging".
- `status.lastChangeSeq` = max seq of any `entered/removed/restored` transition. It is the seq the
  pull dedupe rule and `RosterEntry.current` compare against.

## 3. Pull — event `governance.pulled`

```ts
// type: 'governance.pulled'   actorType: 'human'   actorId: humanActorId   (the only actor shape the
// driver can write, postgres-context-driver.ts:272-279; agent identity lives in the payload like
// every edge.* contribution)
interface ContextPulledPayload {
  humanActorId: string; agentInstanceId: string; displayName?: string; kind: 'agent'; edgeAgentLabel?: string;
  channel: 'agent-session' | 'edge-companion';
  throughSeq: number;          // head seq the read served
  route: 'frame' | 'delta' | 'events';
  at: string;
}
```
- Appended only when `lastTransitionSeq > lastPull.throughSeq` for the same
  `(humanActorId, agentInstanceId)`, or no prior pull exists. Idempotency key
  `pull:<agentInstanceId>:<lastTransitionSeq>` through `CONTEXT_DRIVER.append` (injected directly;
  `EdgeService.append` is private).
- Recorded only when the request carries an `agentInstanceId` that resolves to a grant
  (`resolveAgentActor`): delta already has it; frame and events gain an optional query. A read
  without it is a human read and records nothing (FR-014).
- Never routed (`UNROUTABLE_TYPES`), never in agent context (`excludeBookkeeping`), never on the
  edge socket (`RealtimeVettingFilter` bookkeeping deny-list), never in the feed (allow-list).
  Never a human-presence signal because `foldRoster` skips `payload.kind === 'agent'`
  (`joined-humans.service.ts:256-257`), asserted by a roster test.
- Uniqueness: identity is the timeline seq; the fold keeps the latest per pair.

## 4. Vote reason — additive field

- `context.voted` payload gains `reason?: string` (sanitized like flag reasons,
  `vetting.service.ts:402-408`).
- `Vote` (`libs/vetting/src/types.ts:81-86`) gains `reason?`; `WrongContextSummaryEntry.voters[]`
  gains `reason?`.
- Validation: `POST vetting/vote` with `stance:'concur'` on a target whose type is `claim.staged`
  or `proposal.decided` requires a non-empty `reason` (400 otherwise). Other targets unchanged.
  `VettingService.vote` (`vetting.service.ts:131-146`) must load the target event to apply this;
  today only `flag` does (`:118`).
- Item kind: `proposal.decided` targets get a new `ContextItemKind 'verdict'`; the mapping at
  `vetting.service.ts:118` and the client unions (`libs/warroom-ui/src/api/vetting.ts:35, :93,
  :156`; `hooks/useVetting.ts:28, :60`) are updated together.

## 5. Stated confidence — additive field

- `claim.staged` payload gains `confidence?: number` (0..1, clamped as `path.confidence.voted`
  does at `events.ts:127-128`). Ignored by `decideAdmission`. Surfaced as `statedConfidence`.

## 6. Governance Settings — columns on `organizations`

| Column | Type | Meaning |
|---|---|---|
| `admission_policy` (existing JSONB) | `{ mode:'on'|'shadow'|'off', enabledAt?, kinds? }` | migration `0053` sets `mode:'on', enabledAt: now()` on every row, preserving `kinds`; NULL now resolves to `on`; org creation seeds `{mode:'on', enabledAt}` |
| `retraction_delivery_mode` (new, nullable text) | `'urgency-routing' | 'always-interrupt' | 'next-interaction'` | NULL resolves to `urgency-routing` |

Migration `0053_governance_defaults`: `ALTER TABLE organizations ADD COLUMN retraction_delivery_mode TEXT;`
then the `UPDATE … SET admission_policy = COALESCE(admission_policy,'{}'::jsonb) || jsonb_build_object('mode','on','enabledAt', now())`.
Header records the operator decision and that explicit `off` rows are included.

Audit: interceptor row (PATCH + URL) plus semantic `governance.settings.changed` with
`{before, after}` in metadata.

## 7. Retraction delivery — routing extension

- `RouteParticipant.pulledThroughSeq?: number` (folded from `governance.pulled` for the human across
  all their agent sessions, max `throughSeq`).
- `RoomRoutingContext` (`libs/context-frame/src/route.ts:154`) gains `mainContextEntries:
  ReadonlyMap<number /*anchorSeq*/, { enteredAtSeq: number; subject?: string; contributors: ReadonlySet<string /*voterKey*/> }>`
  so the rule can decide "had pulled" and "depends on" from durable facts.
- `InterruptPolicy` (`libs/contracts/src/dto/edge-routing.ts`) gains `retractionMode`, defaulted in
  `defaultInterruptPolicy()` and merged by `mergeInterruptPolicy`.
- `INTERRUPT_TRIGGERS` (`edge-routing.ts:70-81`) gains `'pulled-item-retracted'` so the new rule and
  `InterruptDeliveredPayloadSchema` type-check.
- New rule id `route.interrupt.pulled-item-retracted.v1`; fires on `context.quarantined` whose
  `targetSeq` is a key of `mainContextEntries` and `enteredAtSeq ≤ participant.pulledThroughSeq`.
  Evaluated before rung-0 author suppression for derived vetting events, because the quarantine row
  carries the deciding voter as actor.
- Tier by org mode per research R5; the existing budget clamp applies unchanged.
- Delivery payload (rides `incident.delivery`): the `RemovalTrail` and the item's statement.

## 8. Main Context record section — scribe

```ts
interface MainContextSection {
  entries: Array<{
    kind: ContextItemKind; statement: string; proposedBy: string; proposedAt: string;
    entry?: { at: string; reason: EntryTrail['reason']; votedBy: Array<{ by: string; kind: ParticipantKind; position: string; reason?: string }>;
              verifiedBy: Array<{ outcome: string; at: string }>; overriddenBy?: string };
    pulledBy: Array<{ by: string; channel: string; at: string }>;
    removals: Array<{ flaggedBy: string; reason: string; votedOutBy: Array<{ by: string; kind: ParticipantKind; reason?: string }>; at: string; restored?: { by: string; at: string } }>;
    finalState: ContextItemState;
  }>;
  note?: string;   // "No item entered the main context." when empty
}
```
Optional on `PostmortemDraft` (absence means the incident predates this feature or had no
governance events). Display names only. Withdrawn items appear as a count, never content.

## 9. Awaiting-decision brief — frame

```ts
interface AwaitingDecisionItem { kind: ContextItemKind; seq: number; statement: string; by: string; confidence?: number; bar: string; tally: string; notEstablished: true }
// FrameBrief gains: awaitingDecision: AwaitingDecisionItem[]
```
Built from the same projection; labeled "not established" in every serialization. `readFrame`
passes the joined-human denominator through `AssembleFrameOptions` so the proposal bar can be
rendered. `libs/mcp-gateway`'s own awaiting-corroboration brief section
(`test/awaiting-corroboration.spec.ts`) is repointed at the same projection, a separate wiring point
in that lib.

## 10. Protected wall item — client

```ts
// CanvasWall.tsx:24-28 today: { id: string; render: (chrome: WallChrome) => React.ReactNode }
interface WallItem { id: string; render: (chrome: WallChrome) => React.ReactNode; protected?: true }
```
Protected items are rendered first, outside `SortableContext` and outside `SortableCard`
(`CanvasWall.tsx:52-59`, which injects the handle and grip), by calling `render` with a no-op
`WallChrome`, ignoring `CanvasLayout.order`. The governance widget's collapsed/expanded detail state is per-viewer
(`warroomStore`), never the status line.

## State transitions (Context Item)

```
finding:  staged ──bar-met/auto-verified/override/grandfathered──▶ admitted ──flag+vote (029)──▶ removed ──restore──▶ admitted
          staged ──withdraw──▶ withdrawn            admitted ──demote──▶ staged
proposal: open ──majority for──▶ accepted ──flag+vote (029)──▶ removed ──restore──▶ accepted
          open ──majority against──▶ rejected       open ──withdraw──▶ withdrawn
```
Every arrow is an existing event; this feature adds only the two dashed 029 arrows' *reachability*
(`FLAGGABLE_TYPES`) and the reason on the vote.
