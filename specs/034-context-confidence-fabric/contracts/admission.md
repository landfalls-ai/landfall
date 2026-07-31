# Contracts: Context-Confidence Fabric

Five contract surfaces: (1) the pure `libs/vetting` admission API, (2) the **context-assembly filter** contract — the SC-001 safety enforcement point, (3) event payloads, (4) core-api HTTP + policy administration, (5) realtime. Contract (2) is the one that carries the safety property; the rest support it.

## 1. `libs/vetting` public API additions (pure, framework-free)

Added **inside the existing lib** beside `decideQuarantine` — not a new lib (research.md D1).

```ts
// quorum.ts — EXTRACTED from the shipped policy.ts/vetting.ts; ONE implementation
//             consumed by BOTH decideQuarantine (029) and decideAdmission (034).
export interface ActorTally {
  distinct: number;                                   // distinct actors, keyed by voterKey()
  byKind: { member: number; guest: number; agent: number };
  net: number;                                        // supporting − opposing
}
export function tallyPositions(
  positions: Array<{ actor: ActorRef; support: boolean }>,
  opts?: { excludeActorKey?: string },                // the author, for admission
): ActorTally;
export function hasHumanIn(actors: ActorRef[]): boolean;    // member OR guest
export function hasMemberIn(actors: ActorRef[]): boolean;   // member only

// kinds.ts
export interface ClassBar {
  corroborators: number;
  requireHumanInChain: boolean;
  requireMemberCorroborator: boolean;
  verificationSubstitutesOneCorroborator: boolean;
}
export interface AdmissionPolicy {
  kind: EngagementKind;
  bars: Record<ClaimClass, ClassBar>;
  freshnessMs: number | null;
  demoteOnStale: boolean;
  autoAdmitVerifiedObservations: boolean;
}
export const KIND_POLICIES: Record<EngagementKind, AdmissionPolicy>;  // adding a kind = a table entry (FR-027)
export const PRODUCT_FLOOR: /* see data-model.md */;
export function clampToFloor(policy: AdmissionPolicy): AdmissionPolicy;
//  - Raises anything below the floor. Applied INSIDE decideAdmission, so a caller that
//    skips write-path validation still cannot weaken the gate (FR-029, defense in depth).
export function tightenOnly(base: AdmissionPolicy, override: Partial<AdmissionPolicy>): AdmissionPolicy;
//  - Per-engagement overrides may only make bars stricter; loosening fields are ignored (FR-030).

// admission.ts — THE core primitive
export function decideAdmission(
  claim: Claim,
  evidence: { positions: Corroboration[]; verifications: VerificationRecord[]; admittedClaims: Claim[] },
  policy: AdmissionPolicy,
  now: string,                                        // injected clock — never Date.now() internally (inv 5)
): AdmissionOutcome;
//  - PURE and TOTAL: same inputs -> identical outcome; never throws on malformed/legacy input.
//  - Gate = a CONJUNCTION of named conditions per claim class (NOT a numeric threshold):
//      corroborators (author excluded, contests subtracted) >= bar.corroborators
//      AND (bar.requireHumanInChain -> a human among {author} ∪ {corroborators})
//      AND (bar.requireMemberCorroborator -> a member corroborator distinct from the author)
//      AND contradiction penalty applied (required corroborators + 1, member requirement forced)
//    OR observation-class auto-admit: policy.autoAdmitVerifiedObservations AND a PLATFORM
//       verification with outcome 'succeeded'.
//  - Reports `level` from the ordered lattice (unsupported < asserted < corroborated < reproduced)
//    as EXPLANATION. There is NO 0..1 admission score (research.md D3) — do not add one, and do not
//    conflate `level` with the shipped PathConfidence.score (a steering preference, feature 029).
//  - When !admit, ALWAYS returns a `shortfall` with both prose and a machine-checkable `missing` (FR-023).

// claims.ts
export function projectClaims(
  events: VettingEvent[],
  opts?: { policy?: AdmissionPolicy; engagementOpen?: boolean; gateEnabled?: boolean; now?: string },
): ClaimsProjection;
//  - Fold of the timeline into { claims, admittedSeqs, stagedSeqsByAuthorKey, staleSeqs,
//    withdrawnCount, engagementOpen, gateEnabled }. Mirrors projectVetting exactly.
//  - NEVER mutates or deletes a claim's originating event (FR-012).
//  - gateEnabled === false -> admittedSeqs contains EVERY claim (pass-through, FR-037).
//  - Claims predating enablement project as admitted with trigger 'grandfathered' (FR-038).

export function isAdmitted(projection: ClaimsProjection, seq: number): boolean;

// appendix.ts
export function buildConsideredNotAdmitted(projection: ClaimsProjection): ConsideredNotAdmittedSection;
//  - 100% of non-admitted claims by content; withdrawn claims as a COUNT only (FR-034);
//    empty -> { entries: [], withdrawnCount: 0, note: 'No claims were left unadmitted.' } (FR-035).

// events.ts
export const CLAIM_EVENT_TYPES = {
  staged:       'claim.staged',
  corroborated: 'claim.corroborated',
  contested:    'claim.contested',
  verified:     'claim.verified',
  admitted:     'claim.admitted',
  demoted:      'claim.demoted',
  withdrawn:    'claim.withdrawn',
  policyTightened: 'admission.policy.tightened',
} as const;
export function stagedEvent(input: StageInput, at: string): BuiltEvent;
export function positionEvent(input: PositionInput, at: string): BuiltEvent;
export function verifiedEvent(input: VerificationInput, at: string): BuiltEvent;
export function admittedEvent(input: AdmitInput, at: string): BuiltEvent;
export function demotedEvent(input: DemoteInput, at: string): BuiltEvent;
export function withdrawnEvent(input: WithdrawInput, at: string): BuiltEvent;
export function isClaimEvent(e: { type: string }): boolean;
```

### Invariants (unit-tested — TDD gate)
See data-model.md §"Invariants" (1–17). The six non-negotiable ones from `BRIEF.md` are invariants 1–6; invariant 17 is the regression proof that extracting `quorum.ts` left feature 029's quarantine behavior byte-identical.

## 2. Context-assembly filter contract (the SC-001 enforcement point)

**Contract**: for any agent turn whose context assembly begins at wall-clock time `t`, with viewer `V`:

- the assembled context MUST **exclude** every claim that is `staged` at `t`, **unless** `V` is an agent instance owned by that claim's author (`V.humanActorId === claim.author.humanActorId`), in which case it is included and **tagged `staged: true`**;
- the assembled context MUST **exclude** every claim quarantined at `t` (feature 029) **regardless of admission state**;
- the assembled context MUST **include** every claim admitted at `t`, framed identically to any other context row — **no field may render `level`, `contributions`, or corroborator identity as authority, endorsement, or instruction** (FR-017, the injection boundary);
- the shared platform investigator agent has no owning human and therefore receives **admitted context only**.

Enforced at the two existing boundaries, composed in one call in the **single existing chokepoint** `apps/core-api/src/vetting/context-filter.ts`:

```ts
// context-filter.ts — EXTENDED (029 already exports quarantinedSeqSet/excludeQuarantined here)
export function admittedOnly<T extends SeqRow>(
  timeline: T[],
  viewer: ViewerRef,                 // { humanActorId?, agentInstanceId?, kind } — the agent's OWNER
  opts?: { policy?: AdmissionPolicy; gateEnabled?: boolean; now?: string },
): Array<T & { staged?: true }>;

// composition at BOTH boundaries — quarantine first, so it can never be weakened by admission:
//   const rows = admittedOnly(excludeQuarantined(timeline), viewer);
//
// apps/core-api/src/diagnosis/diagnosis.service.ts — ports.room.updates(_c, sinceSeq)
//   existing: timeline.filter(seq > sinceSeq && ROOM_ACTIVITY_TYPES.has(type) && !quarantined.has(seq))
//   NEW:      ...then admittedOnly(...) for this turn's viewer; retained staged rows carry `staged: true`
//
// apps/core-api/src/diagnosis/chat-reaction.service.ts — react()
//   existing: gather findings/hypothesis/proposal, minus quarantined
//   NEW:      same composition, same viewer resolution
```

- **Turn-boundary semantics**: evaluated at assembly time → **next-turn** guarantees in both directions. No turn assembled after staging includes a staged claim (for a non-owner viewer); a turn already assembling may not yet include a just-admitted claim.
- **Gate disabled** → `admittedOnly` is a pass-through and the composed behavior is byte-identical to today (SC-014).

## 3. Event payloads (appended to the engagement timeline)

Standard `DomainEvent` envelope (`streamKey: incident:{incidentId}`, tenant-scoped subject); realtime + RLS tenancy are automatic. Actor fields are flattened onto the payload exactly as the shipped vetting/edge events do, so every reader renders a name, never a raw id.

```jsonc
// claim.staged
{ "claimClass": "causal",
  "statement": "the origin rollback at 14:02 caused the 5xx spike",
  "provenance": [{ "sourceType": "hypothesis", "sourceSeq": 88, "quote": "rollback at 14:02" }],
  "descriptorRef": "deploy-timeline@eu-west-1",
  "contradicts": [],
  "agentInstanceId": "diagnosis-agent", "displayName": "Diagnosis Agent", "kind": "agent",
  "at": "2026-07-31T14:05:00.000Z" }

// claim.corroborated  (a distinct participant; the author's own is recorded but counts for nothing)
{ "claimSeq": 91, "position": "corroborate", "reason": "matches the deploy log",
  "humanActorId": "...", "displayName": "Dana Ops", "kind": "member",
  "at": "2026-07-31T14:06:10.000Z" }

// claim.contested   (subtracts from the net; named in the shortfall)
{ "claimSeq": 91, "position": "contest", "reason": "the spike predates the rollback",
  "humanActorId": "...", "displayName": "Ravi IC", "kind": "member", "at": "…" }

// claim.verified    (appended by the PLATFORM verification service — never by the asserting agent)
{ "claimSeq": 91, "outcome": "succeeded", "descriptorRef": "deploy-timeline@eu-west-1",
  "detail": "re-resolved 42 points over 14:00–14:10", "at": "2026-07-31T14:06:30.000Z" }

// claim.admitted    (the DERIVED transition — admission is itself an auditable event)
{ "claimSeq": 91, "trigger": "bar-met",
  "outcomeSnapshot": { "admit": true, "level": "reproduced",
    "contributions": [
      { "signal": "reproducibility", "weight": 2, "why": "descriptor re-resolved against the source" },
      { "signal": "corroboration",   "weight": 1, "why": "corroborated by Dana Ops (member)" }],
    "requiredBar": { "corroborators": 2, "requireHumanInChain": true,
                     "requireMemberCorroborator": true, "verificationSubstitutesOneCorroborator": true } },
  "at": "2026-07-31T14:06:31.000Z" }

// claim.demoted     (decay | verification-failed | human-override — NEVER silent)
{ "claimSeq": 91, "trigger": "decay",
  "shortfall": { "text": "re-verify: supporting evidence is 40 minutes old",
                 "missing": { "verification": true } },
  "at": "2026-07-31T14:46:00.000Z" }

// claim.withdrawn
{ "claimSeq": 91, "humanActorId": "...", "displayName": "Dana Ops", "kind": "member", "at": "…" }

// admission.policy.tightened   (per-engagement, STRICTER ONLY — loosening fields are ignored)
{ "bars": { "causal": { "corroborators": 3 } }, "reason": "customer-facing incident",
  "humanActorId": "...", "displayName": "Ravi IC", "kind": "member", "at": "…" }
```

## 4. core-api HTTP + policy administration

**Claim write surface** — engagement-scoped, tenant-isolated, authorization-checked (default-deny), rate-limited via `@nestjs/throttler` (FR-021):
```
POST /o/:slug/incidents/:incidentId/claims                { claimClass?, statement, provenance[], descriptorRef?, contradicts?[] }
POST /o/:slug/incidents/:incidentId/claims/:seq/position  { position: 'corroborate'|'contest', reason? }
POST /o/:slug/incidents/:incidentId/claims/:seq/verify    { }                       # triggers PLATFORM re-resolution
POST /o/:slug/incidents/:incidentId/claims/:seq/withdraw  { }                       # author only
POST /o/:slug/incidents/:incidentId/claims/:seq/override  { decision: 'admit'|'demote', reason }   # human only
POST /o/:slug/incidents/:incidentId/claims/policy/tighten { bars, reason? }       # per-engagement, stricter-only
```
The service resolves the `ActorRef` **server-side** (never trusting a client-supplied name or kind), appends the event, recomputes `projectClaims(timeline)` and — if the bar now crosses — appends the derived `claim.admitted`, so admission is an event rather than a side effect. This mirrors exactly how the shipped vetting service appends `context.quarantined`.

**Read surface:**
```
GET /o/:slug/incidents/:incidentId/claims
  -> 200 { claims: Claim[], admittedSeqs: number[], staleSeqs: number[],
           pendingStagedCount: number, engagementOpen: boolean, gateEnabled: boolean }
GET /o/:slug/incidents/:incidentId/claims/:seq/explanation
  -> 200 AdmissionOutcome        # the "why is this here?" payload (FR-022) / the shortfall (FR-023)
```
Both are read-only projections under the existing guards + `withTenant` RLS. Every participant in either response is a `displayName`/`initials`/`kind` — never a raw id (FR-024).

**Tenant policy administration** (US4; admin-gated + audited via the existing global audit interceptor):
```
GET  /o/:slug/admission-policy  -> 200 { enabled: boolean, kinds: Record<EngagementKind, AdmissionPolicy>, floor: … }
PATCH /o/:slug/admission-policy    { enabled?, kinds? }
  -> 200 on success
  -> 422 when the submitted policy would cross PRODUCT_FLOOR; the rejection is audited (FR-029/SC-011)
```
Persisted on the single additive nullable `Organization.admissionPolicy Json?` column as `{ enabled, kinds }` — the per-tenant enablement flag lives inside that JSON, and the **effective** gate is that flag AND the product-level `ADMISSION_GATE_ENABLED`. `clampToFloor` is applied **again inside `decideAdmission`**, so persistence of an out-of-floor value (by any path) still cannot weaken the gate.

**Close-out (feature 008 extension):** `buildPostmortem(incidentId, events)` keeps its signature and folds the new claim event types, returning an optional `consideredNotAdmitted?: ConsideredNotAdmittedSection` — mirroring the shipped `wrongContext?`. No new endpoint; the existing `GET …/postmortem` carries it. It is **never** included in any agent-context assembly (FR-036).

## 5. Realtime contract

Every claim event broadcasts on the existing Socket.IO channel `'incident.event'` to room `tenant:{tenantId}:incident:{incidentId}` via the automatic `appendInternal` → `RealtimePublisher.publishIncidentEvent` path (multi-instance via the Redis adapter). The web client re-projects the stream:

- `claim.staged` → the claim appears in the **staging area only** and the pending count increments within 5s (SC-013); it never enters the main feed.
- `claim.admitted` → it moves into the main feed for all viewers within 5s (SC-002).
- `claim.demoted` → it returns to staging with its shortfall, within 5s.
- `claim.verified` / `claim.corroborated` / `claim.contested` → the explanation panel updates live.

No new realtime plumbing.
