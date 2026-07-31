# Data Model: Context-Confidence Fabric

Every entity is a **projection of the engagement event timeline** — no new tables. New event *types* are appended to the existing generic `TimelineEvent` rows (JSON payload); the core `projectState()` ignores unknown types, and a new `projectClaims()` fold in `libs/vetting` reads them, exactly as `projectVetting()` does for feature 029. Types are added to `libs/vetting/src/types.ts` alongside the shipped vetting types so the two share one vocabulary (research.md D1).

**One schema change, US4 only**: a single additive nullable `Organization.admissionPolicy Json?` column (mirrors 031's `incidentCounter` and 024's `guestJoinEnabled`), holding `{ enabled: boolean, kinds: Partial<Record<EngagementKind, Partial<AdmissionPolicy>>> }`. The per-tenant enablement flag lives **inside** that JSON, so the feature adds exactly one column; the product-level kill switch `ADMISSION_GATE_ENABLED` is separate config, and the effective gate is the **conjunction** of the two.

**Identity**: a claim is identified by the **timeline seq of its staging event** — the same referencing convention 029 uses (`targetSeq`). No new identifier scheme (research.md D11).

## Enumerations

- `ClaimClass = 'observation' | 'correlation' | 'causal' | 'directive'` — the blast-radius tier that selects the bar. Ordinary chat is **not** a claim and has no class.
- `AdmissionState = 'staged' | 'admitted' | 'withdrawn'` — plus the derived marker `stale` on an admitted claim. A demotion returns a claim to `staged`; **`contested`/`demoted` are deliberately not states** — contesting an *admitted* claim is feature 029's `flagged`/`quarantined` path (research.md D8).
- `EvidenceLevel = 'unsupported' | 'asserted' | 'corroborated' | 'reproduced'` — an **ordered lattice**, reported for explanation. **There is no 0..1 admission score** (research.md D3). Not to be confused with the shipped `PathConfidence.score` (a steering preference, feature 029).
- `AdmissionTrigger = 'bar-met' | 'auto-verified' | 'human-override' | 'grandfathered'`
- `DemotionTrigger = 'decay' | 'human-override' | 'verification-failed'`
- `Position = 'corroborate' | 'contest'` — a distinct participant's one active stance on a staged claim.
- `EngagementKind = 'incident' | 'feature' | 'security' | 'network-op' | 'change'` — only `incident` is reachable in 034; the rest ship as policy data.

## Entities

### Claim
| Field | Type | Notes |
|---|---|---|
| `seq` | number | timeline seq of the staging event — the claim's identity |
| `class` | `ClaimClass` | declared, else conservatively inferred (never lower than the text supports) |
| `author` | `ActorRef` | resolved display name/kind — never a raw id |
| `statement` | string | the assertion — **untrusted data**, display-only, never executed |
| `provenance` | `ProvenanceRef[]` | reuses the shipped dual-track/vetting shape (`sourceType`, `sourceSeq`, `quote`) |
| `descriptorRef` | string? | the portable data descriptor to re-resolve for the reproducibility signal |
| `state` | `AdmissionState` | current (latest-decision-wins) |
| `contradicts` | number[] | seqs of admitted claims this one conflicts with (raises the bar) |
| `history` | `AdmissionDecision[]` | ordered transitions (audit) |

### Corroboration / Contest
| Field | Type | Notes |
|---|---|---|
| `claimSeq` | number | the staged claim |
| `position` | `Position` | corroborate (+1) / contest (−1) — the net mirrors 029's `concur − dissent` |
| `actor` | `ActorRef` | **one active position per (actor, claim)**; a re-submission replaces |
| `reason` | string? | short, untrusted data |
| `at` | string (ISO) | |

Counting rules: the **author is excluded**; distinctness is keyed by the shipped `voterKey(actor)`; `member` / `guest` / `agent` are separated so the human and member requirements are checkable (FR-005).

### VerificationRecord
| Field | Type | Notes |
|---|---|---|
| `claimSeq` | number | the claim whose descriptor was re-resolved |
| `outcome` | `'succeeded' \| 'failed'` | produced by the **platform**, never asserted by an agent (research.md D6) |
| `descriptorRef` | string | what was re-resolved |
| `detail` | string | short machine summary (e.g. row count, resolved window) — untrusted display data |
| `at` | string (ISO) | drives the freshness/decay calculation |

A `failed` verification is a **negative contribution** and drops a previously-`reproduced` claim to its corroboration-only rung.

### Contribution
| Field | Type | Notes |
|---|---|---|
| `signal` | `'corroboration' \| 'provenance-class' \| 'reproducibility' \| 'contradiction' \| 'human-override' \| 'grandfathered'` | the named source of evidence |
| `weight` | number | direction and magnitude of this signal's effect (negative for contradiction / failed verification) |
| `why` | string | human-readable reason — the answer to "why is this here?" |
| `actor` | `ActorRef?` | present when the signal came from a participant |

`contributions` is not decoration: FR-022/FR-026 require every element of an outcome to trace to one of these.

### Shortfall
| Field | Type | Notes |
|---|---|---|
| `text` | string | one actionable sentence (e.g. "attach a re-resolvable descriptor, or get one member corroboration") |
| `missing` | `{ corroborators?: number; memberCorroborator?: boolean; verification?: boolean; contradiction?: number[] }` | the machine-checkable gap, so the UI can render affordances rather than parse prose |

### AdmissionPolicy (per engagement kind)
| Field | Type | Notes |
|---|---|---|
| `kind` | `EngagementKind` | |
| `bars` | `Record<ClaimClass, ClassBar>` | see below |
| `freshnessMs` | number \| null | null = no decay (feature-work default) |
| `demoteOnStale` | boolean | default false — stale is a **marker**; demotion, when enabled, is an explicit event |
| `autoAdmitVerifiedObservations` | boolean | default true for `incident`, false for `feature` |

`ClassBar = { corroborators: number; requireHumanInChain: boolean; requireMemberCorroborator: boolean; verificationSubstitutesOneCorroborator: boolean }`

### PRODUCT_FLOOR (non-overridable)
The minimum any effective policy may express. `clampToFloor(policy)` is applied **inside `decideAdmission`**, so a caller that skips write-path validation still cannot weaken the gate (defense in depth, FR-029).

| Floor rule | Value |
|---|---|
| `requireHumanInChain` | forced `true` for every class |
| `requireMemberCorroborator` | forced `true` for `causal` and `directive` |
| `corroborators` for `causal`/`directive` | minimum `1` (never `0`) |
| staging boundary | never disableable by policy |
| `autoAdmitVerifiedObservations` | permitted only for `observation` class, and only with a **successful platform verification** |

### AdmissionOutcome (the decision result)
| Field | Type | Notes |
|---|---|---|
| `admit` | boolean | |
| `level` | `EvidenceLevel` | the ordered rung reached (explanation, **not** the gate) |
| `contributions` | `Contribution[]` | ordered, each with its `why` |
| `shortfall` | `Shortfall?` | present iff `admit === false` |
| `requiredBar` | `ClassBar` | the effective (floor-clamped) bar, so the UI can show what was required |
| `trigger` | `AdmissionTrigger?` | present iff `admit === true` |

### AdmissionDecision (a recorded transition)
| Field | Type | Notes |
|---|---|---|
| `claimSeq` | number | |
| `state` | `AdmissionState` | resulting |
| `trigger` | `AdmissionTrigger \| DemotionTrigger` | why |
| `decidedBy` | `ActorRef?` | present for human override |
| `outcomeSnapshot` | `AdmissionOutcome?` | the outcome at decision time (audit) |
| `at` | string (ISO) | |
| `seq` | number? | timeline seq of the deciding event |

### ClaimsProjection (the `projectClaims` result)
| Field | Type | Notes |
|---|---|---|
| `claims` | `Claim[]` | every claim at its current state |
| `admittedSeqs` | number[] | **the inclusion set** consumed by the context filter + feed |
| `stagedSeqsByAuthorKey` | `Record<string, number[]>` | staged claims keyed by the author's `voterKey` — drives the author's-own-agent delta (FR-015) |
| `staleSeqs` | number[] | admitted claims past the freshness window |
| `withdrawnCount` | number | for the close-out appendix (content withheld, FR-034) |
| `engagementOpen` | boolean | when false, admission is frozen |
| `gateEnabled` | boolean | when false, `admittedSeqs` is every claim (pass-through, FR-037) |

### ViewerRef (the context-filter input that makes the boundary viewer-aware)
| Field | Type | Notes |
|---|---|---|
| `humanActorId` | string? | the human **who owns** this agent instance (feature 006/024 actor model) — empty for the shared investigator |
| `agentInstanceId` | string? | the assembling agent instance, when the viewer is an agent |
| `kind` | `ParticipantKind` | `member` / `guest` / `agent` |

Ownership rule (FR-015): a staged claim is retained for a viewer iff `viewer.humanActorId === claim.author.humanActorId` and that value is non-empty. An **ownerless** viewer is the shared platform investigator agent and receives admitted context only. Defined and consumed in `apps/core-api/src/vetting/context-filter.ts` — the single enforcement chokepoint.

### ConsideredNotAdmittedSection (close-out, folded into the postmortem)
| Field | Type | Notes |
|---|---|---|
| `entries` | `{ claimSeq, statement, authoredBy, class, finalLevel, finalShortfall }[]` | non-admitted claims; `authoredBy` is a display name, never a raw id |
| `withdrawnCount` | number | withdrawn claims — **count only**, never content (FR-034) |
| `note` | string? | states "No claims were left unadmitted." when empty (FR-035) |

Added as optional `consideredNotAdmitted?` on `PostmortemDraft`, mirroring the shipped `voice?` / `onCall?` / `wrongContext?` sections. **Never fed to any agent** (FR-036).

## New event types (payloads)

All appended immutably via the existing `appendEvent` (human) / `appendSystemEvent` (agent) paths; the standard `DomainEvent` envelope gives realtime fan-out and RLS tenancy for free. The core `projectState` ignores them.

- **`claim.staged`** — `{ claimClass, statement, provenance[], descriptorRef?, contradicts?[], ...ActorRef, at }`
- **`claim.corroborated`** — `{ claimSeq, position: 'corroborate', reason?, ...ActorRef, at }`
- **`claim.contested`** — `{ claimSeq, position: 'contest', reason?, ...ActorRef, at }`
- **`claim.verified`** — `{ claimSeq, outcome, descriptorRef, detail, at }` (appended by the **platform**; actor is the verification service, never the asserting agent)
- **`claim.admitted`** — `{ claimSeq, trigger, outcomeSnapshot, ...ActorRef?, at }` (derived transition, appended when the bar crosses — so admission is itself an auditable event, never a side effect)
- **`claim.demoted`** — `{ claimSeq, trigger: DemotionTrigger, shortfall, ...ActorRef?, at }` (decay / failed verification / human override — **never silent**, FR-032)
- **`claim.withdrawn`** — `{ claimSeq, ...ActorRef (author), at }`
- **`admission.policy.tightened`** — `{ bars, reason, ...ActorRef (admin), at }` (per-engagement, stricter-only, FR-030)

Tenant-level policy (`Organization.admissionPolicy`) and the tenant enablement toggle are **not** timeline events — they are org-row state written through the existing admin-gated, audited path (research.md D7/D9).

## State transitions

```
(participant asserts)      -> append claim.staged                       # state: staged
                                                                        #  -> excluded from feed
                                                                        #  -> excluded from EVERY agent except the author's own
(distinct participant)     -> append claim.corroborated | claim.contested
(platform re-resolves)     -> append claim.verified {succeeded|failed}
   decideAdmission crosses the floor-clamped class bar
   OR observation + successful verification (auto)
   OR a human force-admits
                           -> append claim.admitted {trigger}           # state: admitted
                                                                        #  -> enters feed + EVERY agent's next turn
                                                                        #  -> still UNTRUSTED DATA (FR-017)
                                                                        #  -> for a directive: NO approval state changes (FR-020)
(freshness window passes)  -> marked stale; if policy.demoteOnStale:
                           -> append claim.demoted {trigger:'decay'}    # state: admitted -> staged (+ "re-verify" shortfall)
(verification later fails) -> append claim.demoted {'verification-failed'}
(author withdraws)         -> append claim.withdrawn                    # state: withdrawn (never admittable again)
(admitted claim is wrong)  -> FEATURE 029's flag -> vote -> quarantine   # unchanged; excluded regardless of admission
(engagement closes)        -> admission frozen; buildConsideredNotAdmitted() produces the appendix
```

**Invariants (unit-tested — TDD gate). The first six are `BRIEF.md`'s non-negotiables.**

1. **(Inv 1)** No combination of agent author + agent corroborators admits any claim above `observation`; and an `observation` auto-admit requires a **platform** `claim.verified {succeeded}` — an agent-supplied verification claim never suffices.
2. **(Inv 2)** A human override admits below the bar and demotes above it, in both directions, and beats the computed decision.
3. **(Inv 3)** The assembled agent context frames an admitted claim identically to any other context — the projection exposes no field that renders `level`/`contributions` as authority or instruction, and an agent-derived claim from chat/staged content must itself be staged.
4. **(Inv 4)** A non-admitted claim is always retrievable by its author with its current `shortfall`; `claim.withdrawn` hides content but never deletes the event; every non-admitted claim reaches the close-out appendix (by content, or by count if withdrawn).
5. **(Inv 5)** `projectClaims(events)` is pure and total: same events → identical outcomes; never throws on unknown/legacy events; no field derives from anything but the log plus the effective policy (decay uses an injected clock, never `Date.now()` internally).
6. **(Inv 6)** `claim.admitted` on a `directive` produces **no** change to any approval, dry-run, or execution state.
7. Empty timeline → `{ claims: [], admittedSeqs: [], stagedSeqsByAuthorKey: {}, engagementOpen: true }`.
8. A staged claim with only the author's own corroboration stays `staged` (author excluded from counting).
9. One active position per (actor, claim): repeated submissions replace, never accumulate — a lone flooder cannot admit.
10. A contest subtracts from the corroborator net and appears in the shortfall.
11. A contradiction with an admitted claim raises the required corroborator count by one and forces the member-corroborator requirement, for every class.
12. `clampToFloor` rejects/raises any policy attempting agent-only admission, `requireHumanInChain: false`, zero `causal`/`directive` corroborators, or a disabled staging boundary — asserted by calling `decideAdmission` **with** a floor-violating policy and observing floor behavior anyway.
13. A per-engagement `admission.policy.tightened` event may only raise bars; a loosening payload is ignored.
14. Decay marks `stale` by default and emits an explicit `claim.demoted` only when `demoteOnStale` is set — never a silent disappearance.
15. Gate disabled → `admittedSeqs` contains every claim (pass-through); enabling mid-engagement grandfathers pre-existing claims as `admitted` with `trigger: 'grandfathered'`, visible in the explanation.
16. Every projected claim, position, verification, and decision carries a resolved `displayName`/`kind` — no raw id surfaced.
17. Feature 029's `projectVetting`/`decideQuarantine` behavior is **unchanged** after the `quorum.ts` extraction (029's existing suites re-run green, unmodified).
