# Research: Context-Confidence Fabric

Phase 0 — decisions and rationale. The spec carries **no `[NEEDS CLARIFICATION]` markers**; every open question from `BRIEF.md` (eight) plus nine surfaced during drafting is already resolved in the spec's `## Clarifications`, as **agent-made decisions pending human review**. This file records the *design* decisions those answers imply, resolved against the ratified constitution and — critically — against the code feature 029 already shipped.

## D1 — Where the decision logic lives: extend `libs/vetting`, do not create `libs/context-fabric`

**Decision**: The admission decision lands **inside the existing `libs/vetting`** as new modules (`admission.ts`, `claims.ts`, `quorum.ts`, `kinds.ts`, `appendix.ts`), sharing `types.ts`, `events.ts`, and the actor/voter primitives (`voterKey`, `isAgentActor`, `isHumanKind`, `ActorRef`, `ProvenanceRef`) with the shipped quarantine path. The corroboration counting currently inlined in `decideQuarantine`/`computeTally` is **extracted into `quorum.ts` and consumed by both** `decideQuarantine` and `decideAdmission`. The directory keeps its name; only its vocabulary broadens.

**Rationale**: `BRIEF.md` names its own top risk — *"If promotion and quarantine are specified separately they will drift. They must share one policy module and one vocabulary."* Creating `libs/context-fabric` as a sibling lib guarantees exactly that drift: two quorum implementations, two `ActorRef` normalizations, two definitions of "distinct human voter", diverging over the first three bug fixes. Extending the shipped lib makes the shared quorum a single unit-tested function and makes the composition (`admission` = gate in, `quarantine` = gate out) legible in one place.

**Alternatives rejected**: A new `libs/context-fabric` lib (the brief's own proposal) — rejected for the drift reason above; the brief's own risk section is the argument against its own suggestion. Renaming `libs/vetting` → `libs/context-fabric` — rejected: a directory rename touches every import in core-api and `tsconfig.base.json` for zero functional gain, and the repo has just paid for a big-bang-rename lesson (035's runbook).

## D2 — The admission quorum: tiered bars, one shared corroboration primitive

**Decision**: `decideAdmission(claim, evidence, policy) -> AdmissionOutcome` is pure, total, no I/O — a fold over the timeline exactly like `decideQuarantine`. The gate is a **conjunction of named conditions**, evaluated per claim class:

| Class | Distinct corroborators (author excluded) | Human requirement | Verification |
|---|---|---|---|
| `observation` | 0 if platform-verified, else 1 | ≥1 human in {author} ∪ {corroborators} | auto-admit path requires a **successful platform re-resolution** |
| `correlation` | ≥1 | ≥1 human in {author} ∪ {corroborators} | — |
| `causal` | ≥2, **or** ≥1 with a successful verification | ≥1 **member** corroborator distinct from the author | raises level, can substitute for the 2nd corroborator |
| `directive` | as `causal` | as `causal` | as `causal` |

Contests subtract from the corroborator count (`net`), mirroring 029's `net = concur − dissent`. A contradiction with an already-admitted claim adds **+1** to the required corroborator count and forces the member-corroborator requirement regardless of class.

**Rationale**: 029 already encodes `net ≥ threshold AND distinct ≥ minVoters AND concurByKind.human ≥ 1`; this is the same three-part shape with inverted polarity and a per-class constant, which is what lets `quorum.ts` serve both. The tiering is the brief's own key insight — a flat threshold "either drowns the room in ceremony over trivia, or lets a causal claim in on one nod".

**Alternatives rejected**: Mirroring 029's flat `net ≥ 2 AND ≥ 2 distinct` for all classes — rejected: makes every trivial observation cost two people's attention during an outage. Author-promotes-with-one-corroboration for everything — rejected: fails invariant 1 for causal claims when both parties are agents.

## D3 — Confidence is an ordered evidence lattice, not a 0..1 score (deviates from the brief)

**Decision**: `AdmissionOutcome` reports `level: 'unsupported' | 'asserted' | 'corroborated' | 'reproduced'` (ordered, explainable) plus `contributions[]` and `shortfall?`. **No numeric admission score is produced or stored.** The gate itself is the condition conjunction of D2; the lattice is the explanation of *how far* the evidence got.

**Rationale**: The brief's own argument (its open question 6, "leaning lattice") is correct and sharpened by invariant 5: a single float invites false precision, averages a contradiction away instead of raising the bar, and cannot be gate-tested exactly. An ordered rung is assertable in a unit test (`expect(outcome.level).toBe('corroborated')`) where a float requires a tolerance.

**Deviation recorded**: `BRIEF.md`'s own `AdmissionOutcome` sketch specifies `confidence: number // 0..1`. This design deliberately does not implement that field. Flagged in the spec's Clarifications as a product fork.

**Vocabulary hazard**: feature 029 already ships `PathConfidence.score: number` in `[0,1]` — a *steering preference* over candidate investigation paths. That is a different quantity and stays untouched. `types.ts` must document the distinction so the two never merge into one "confidence" field.

**Alternatives rejected**: `confidence: number` as the brief sketched — rejected above. A lattice *and* a derived number — rejected: the number would immediately become the thing people sort and threshold on, re-importing every problem the lattice avoids.

## D4 — Enforcement: extend the ONE existing filter module, compose with quarantine

**Decision**: `apps/core-api/src/vetting/context-filter.ts` already exists as the single place feature 029 enforces exclusion, exporting `quarantinedSeqSet()` and `excludeQuarantined()`. Feature 034 adds `admittedOnly(timeline, viewer, policy)` **to that same file**, and the two compose in one call at each boundary:

```
assembled = admittedOnly(excludeQuarantined(timeline, qPolicy), viewer, aPolicy)
```

The two enforcement boundaries are unchanged from 029 — `apps/core-api/src/diagnosis/diagnosis.service.ts` (`ports.room.updates`, the `read_room_activity` tool) and `apps/core-api/src/diagnosis/chat-reaction.service.ts` (`react()`). The web feed applies the equivalent filter by re-projecting the `incident.event` stream, moving staged claims into an opt-in staging area.

**Rationale**: One module, one composition, no second enforcement path to forget. Quarantine is evaluated first so that a quarantined claim stays excluded regardless of admission state (FR-019), and neither filter can weaken the other.

**Alternatives rejected**: A separate `admission-filter.ts` — rejected: two files that must both be called at two boundaries is four chances to miss one; the SC-001-class safety property must have exactly one chokepoint. Filtering inside the agent SDK — rejected: puts the trust boundary on the far side of the boundary it is supposed to guard.

## D5 — Viewer-scoped assembly: one shared admitted base plus a small staged delta

**Decision**: `admittedOnly` takes a `viewer: ActorRef`. For the shared platform investigator agent (no owning human) and for every agent whose owner is not the claim's author, staged claims are dropped. For an agent instance bound to the author (`humanActorId` match — the shipped feature 006/024 actor model), that author's own staged claims are retained and **tagged `staged: true`** in the compact row handed to the agent.

Cost is bounded by construction: the admitted set is computed once per turn from the timeline projection and shared; the per-author delta is that author's own staged claims only, typically a handful. There is **no** per-persona or per-role assembly in 034 (persona lenses are out of scope), so the combinatorial blow-up the brief warns about does not arise here.

**Rationale**: The brief's open question 2 argues both sides; the author's agent is helping build the claim, and the platform already knows which human an edge-agent instance belongs to. Making the staged portion a delta rather than a distinct assembly answers the reproducibility/cost objection without splitting the shared context.

**Note against Principle III**: this makes agent-context assembly viewer-dependent for the first time. It remains stateless and a pure projection (any instance can serve any turn), so no principle is violated — but it is the seam where persona lenses would later multiply cost, and a caching story is a prerequisite for that follow-on feature, not for this one.

**Alternatives rejected**: Staged reaches no agent at all — rejected: the author's agent is the natural place to build a claim up to the bar, and forbidding it pushes people back into unstaged assertions. Staged reaches every agent of every participant who opened the staging area — rejected: makes the boundary depend on UI state, which is untestable and unenforceable.

## D6 — Reproducibility: the platform re-resolves the descriptor; the agent never self-certifies

**Decision**: The `reproduced` rung and the `observation` auto-admit path both require a **platform-executed** re-resolution of the claim's attached data descriptor through the existing guardrailed, credential-proxied data path (`libs/dashboard-engine`'s `DataProxy` / `SignalsDataProxy`, which holds no credentials itself and delegates to the `@landfall/signals` credential proxy). The result — success/failure, the resolved values' shape, and the time — is appended as an attributed `claim.verified` event. A verification **failure** is recorded as a negative contribution and drops a previously-`reproduced` claim back to its corroboration-only rung.

**Rationale**: This is what keeps invariant 1 intact through the auto-admission carve-out: the admitting authority is the platform's own machine check, not the agent's assertion that its claim is verifiable. It is also the brief's "Landfall's unique signal" — a claim backed by a descriptor that re-resolves is self-verifying in a way no vote is.

**Alternatives rejected**: Trusting an agent-supplied `verified: true` flag — rejected: it is exactly the prompt-injection surface the feature exists to close. Re-running the full widget build — rejected: far heavier than needed; only the data descriptor must re-resolve.

## D7 — Policy layering, storage, and the non-overridable floor

**Decision**: Three layers, narrowest-wins, bounded by a floor enforced **in the pure lib** (so no caller can bypass it):

1. **Product defaults per kind** — constants in `libs/vetting/src/kinds.ts` (`incident` speed-biased with a short freshness window; `feature` deliberation-biased, no decay; `security` detection-biased, admit-with-a-prominent-unverified-marker). Adding a kind is a table entry.
2. **Tenant override** — US4 only. One **additive nullable JSON column** `Organization.admissionPolicy Json?` plus a migration, mirroring how 031 added `incidentCounter` and 024 added `guestJoinEnabled`. Admin-gated (existing RBAC), audited via the existing global audit interceptor.
3. **Per-engagement override** — an appended timeline event that may only **tighten** relative to the tenant policy.

`clampToFloor(policy)` in `kinds.ts` is applied unconditionally inside `decideAdmission`, so a floor violation cannot be reached even by a caller that skips validation; the write path additionally rejects and audits the attempt.

**Rationale**: Tenant-level is the natural admin surface with a shipped precedent (`Organization.guestJoinEnabled`), but the brief flags real blast radius. Enforcing the floor at the *decision* rather than only at the *write* turns "an admin can switch the safety property off" into "an admin can tune within safe bounds" — a defense-in-depth reading of Principle II.

**Alternatives rejected**: Env/config only, no tenant override — rejected: makes the fabric un-tunable per domain, which is the point of per-kind policy. A generic settings table — rejected: heavier than one nullable column, and no other feature needs it yet. Storing the tenant policy as an event — rejected: there is no org-level event stream; the org row is the tenant.

## D8 — Composition with feature 029: no second demotion mechanism

**Decision**: 034 adds only the gate **in**. Contesting an *admitted* claim is the shipped flag → vote → quarantine path, unchanged and untouched. 034 introduces exactly one additional demotion path — **decay** — which is semantically distinct ("stale", not "wrong"), defaults to *mark-only*, and when policy enables demote-on-stale emits an explicit, attributed, replayable `claim.demoted { trigger: 'decay' }` event returning the claim to `staged` with a "re-verify" shortfall.

**What happens to 029's quarantine**: nothing. `decideQuarantine`, `projectVetting`, `quarantinedSeqs`, the `context.*` event types, the wrong-context postmortem section and every existing test keep their current behavior and their current semantics. The only change to 029's code is the **extraction** of its corroboration counting into the shared `quorum.ts` (a refactor with identical behavior, guarded by 029's existing gate tests). The brief's proposed `contested`/`demoted` states in its own state machine are therefore **not built** — they map onto 029's `flagged`/`quarantined`.

**Rationale**: Directly retires the brief's stated overlap risk. Two mechanisms for "this claim is wrong" would drift within a release.

**Alternatives rejected**: A 034-native contest/demote quorum — rejected as above. Deprecating 029 in favor of a unified admission-only model — rejected: chat is not a claim and still needs a deny-list; and a shipped, tested safety mechanism is not something to replace speculatively.

## D9 — Rollout: default-OFF per tenant, with grandfathering

**Decision**: `ADMISSION_GATE_ENABLED` (product-level, default `false`) plus a per-tenant admin toggle. While off, claim-bearing events publish exactly as today and `admittedOnly` is a pass-through. On enablement, every claim already on the timeline — and every claim in an engagement already open — projects as `admitted` with `trigger: 'grandfathered'`, surfaced as such in its explanation rather than as earned admission.

**Rationale**: House style — the remote MCP gateway (`MCP_GATEWAY_ENABLED`), real comms egress, and the chat reactor (`CHAT_REACTION_ENABLED`) all shipped default-OFF. Grandfathering is what makes enabling mid-engagement non-destructive (SC-014); without it, flipping the switch would yank live context out of every open room.

**Alternatives rejected**: Ship on by default — rejected: changes the behavior of every live incident on deploy. Stage retroactively (treat historical claims as unadmitted) — rejected: violates SC-014 and would blank out running war rooms.

## D10 — Close-out appendix folds into the existing postmortem projection

**Decision**: Extend `libs/scribe` exactly as 029 did — add a `ConsideredNotAdmittedSection` type and an optional `consideredNotAdmitted?` field on `PostmortemDraft` (which already carries optional `voice?`, `onCall?`, and `wrongContext?` sections), built by folding the new claim event types inside `buildPostmortem`'s existing switch. No signature change, no new endpoint.

**Rationale**: FR-033 + Principle IV (postmortem-for-free from the log). The `wrongContext?` section added by 029 is the exact precedent, which also keeps the two records adjacent and comparable in the same document — "considered but not admitted" next to "admitted then voted wrong" is a genuinely useful pairing for a reviewer.

**Alternatives rejected**: A separate close-out document/endpoint — rejected: duplicates a projection that already exists and splits the record.

## D11 — Claim identity and class inference

**Decision**: A claim is identified by the **timeline seq of its staging event**, exactly as 029 identifies a context item by `targetSeq` — no new identifier scheme, and corroborations/contests/verifications reference that seq. The claim class is **declared** by the asserter; when absent it is inferred **conservatively** from the assertion's shape (anything asserting causation → `causal`; anything proposing an action → `directive`; a bare measurement with a descriptor → `observation`; otherwise `correlation`). Inference never selects a class *lower* than what the text supports.

**Rationale**: Reusing `seq` as the identity keeps the projection a pure fold and reuses 029's referencing convention. Fail-safe inference means a mis-declared or undeclared class errs toward more scrutiny, never less.

**Alternatives rejected**: A generated claim id — rejected: a second identifier for the same thing. Requiring an explicit class — rejected: would break every existing agent finding on enablement (D9's grandfathering aside) and creates a hard failure mode where a fail-safe default exists.

## Buy-vs-build evidence (Principle I)

Feature 034 introduces **no infrastructure capability**. The event bus/outbox, RLS tenancy, realtime fan-out, identity/attribution, rate limiting (`@nestjs/throttler`), the credential-proxied data path, the audit interceptor, the approval gate, and the postmortem projection are all already-adopted components reused unchanged. What is built is Landfall-core domain logic (the admission decision), which Principle I explicitly reserves for in-house work.

One component *was* evaluated and rejected, because it is genuinely adjacent:

- **Open Policy Agent / Rego (CNCF), and AWS Cedar** as the home for the admission rules. **Rejected.** Both are request-time *authorization* engines evaluating a policy over static input attributes to an allow/deny. The admission decision is a **fold over an append-only domain event log** that must return a domain-shaped explanation (`level`, `contributions[]` with human-readable reasons, `shortfall`) and be replayable byte-identically (SC-008). Encoding it in Rego would add a second policy language and a runtime to the critical path of every agent turn, make the pure-function unit gates (which are the SC-005/SC-008 evidence) harder to write, and still leave the explanation object to be assembled in TypeScript. The genuinely policy-shaped part — the non-overridable product floor — is a dozen lines of clamping, which does not justify the dependency.
- **Authorization itself remains bought**: the endpoints guarding staging, corroboration, override, and policy administration use the existing RBAC guards and the adopted Zanzibar-style fine-grained engine. Only the domain decision is built.
