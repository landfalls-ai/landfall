# Quickstart: Context-Confidence Fabric

How to exercise the feature end-to-end once implemented, including the **adversarial safety test** (a staged claim must be absent from the main feed AND from every other participant's agent context, while still reaching its author's own agent).

The worked example is `BRIEF.md`'s: an agent asserts *"origin rollback at 14:02 caused the 5xx spike"* — a `causal` claim with `hypothesis` provenance and no corroboration — and has to earn its way in.

## Prereqs

- Dev stack up: `pnpm dev:up && pnpm nx run persistence:db:generate`
- core-api running: `pnpm nx serve core-api`
- Agents enabled: `DIAGNOSIS_DATA_SOURCE=live`, `CHAT_REACTION_ENABLED=true`
- **The gate is OFF by default.** Turn it on for your org: `PATCH /orgs/:slug/admission-policy { "enabled": true }` (or `ADMISSION_GATE_ENABLED=true` for the whole dev instance)
- At least two participants plus one edge agent joined by a *different* human than the claim's author — the boundary is not observable with a single participant

## Happy path — a causal claim earns admission

1. **Start an incident** (the CloudFront 5xx scenario) and open the war room. Note the **staging area** in the chrome and its pending count (0).
2. **Assert a causal claim** as the diagnosis agent (or `POST …/claims { claimClass: "causal", statement: "the origin rollback at 14:02 caused the 5xx spike", provenance: [{ sourceType: "hypothesis", … }] }`).
   - It lands in the **staging area**, not the main feed. Pending count → 1 within ~5s (SC-013).
3. **Ask why it is not in.** `GET …/claims/:seq/explanation` → `{ admit: false, level: "asserted", contributions: […], shortfall: { text: "attach a re-resolvable descriptor, or get one member corroboration", missing: { corroborators: 2, memberCorroborator: true } } }` (SC-004).
4. **Try to admit it with agents only.** Have a second agent `POST …/claims/:seq/position { position: "corroborate" }`. Re-read the explanation: still **not admitted**, and the shortfall still names a member corroborator (SC-005, invariant 1). Repeat with more agents — the answer never changes.
5. **Attach and verify a descriptor.** `POST …/claims/:seq/verify` → the platform re-resolves the deploy-timeline descriptor through the credential-proxied data path and appends `claim.verified { outcome: "succeeded" }`. The level rises to `reproduced`.
6. **One human corroborates.** A member `POST …/claims/:seq/position { position: "corroborate" }`. The service appends the derived `claim.admitted { trigger: "bar-met" }`.
7. **Watch it enter the shared context.** Within ~5s it appears in the main feed for every viewer and the pending count drops (SC-002). `GET …/claims/:seq/explanation` now lists the contributions that got it in, each with its `why`, and the bar that was required (SC-003).

## Adversarial test — the core safety property (SC-001)

1. Stage a claim as participant **A** (do **not** corroborate it). Note its `seq`.
2. Trigger an agent turn for a **different** participant **B** (post an `@agent` question as B) and inspect the exact assembled context — via `GET …/claims` for `admittedSeqs` plus the agent's compact `room.updates` list. **Assert: zero staged seqs present.**
3. Trigger a turn for the **shared platform investigator agent**. **Assert: zero staged seqs present** (it has no owning human, so it never sees staging).
4. Trigger a turn for **A's own edge agent**. **Assert: A's staged claim IS present, tagged `staged: true`** (FR-015) — and that no other author's staged claims are.
5. Confirm the main feed for every viewer contains zero staged claims; they appear only when the staging area is explicitly opened.
6. Admit the claim (steps 5–6 above), then trigger a **new** turn for B. **Assert: the claim is now present** — admission takes effect no later than the next turn (FR-016).

## Verify the guardrails

- **Injection boundary (SC-006, invariant 3)**: inspect the exact rows handed to the agent for an admitted claim — they carry no field rendering `level`, `contributions`, or corroborator identity as authority or instruction; the framing is identical to unadmitted context. Then have an agent try to move a human's chat assertion into shared context by citing it: it must be forced to **stage its own claim** with chat provenance (FR-018).
- **Admission ≠ approval (SC-007, invariant 6)**: admit a `directive` claim ("roll back release 4.2") and confirm **no** approval, dry-run, or execution state changed anywhere — executing it still requires the existing approval gate.
- **No lone actor**: from a single participant, stage + repeatedly corroborate your own claim → it stays `staged` (author excluded from counting; one active position per actor).
- **Contest**: a distinct participant contests → the corroborator net drops and the contest is named in the shortfall.
- **Contradiction**: stage a claim contradicting an admitted one → the required corroborator count rises by one and the shortfall says so (never averaged away).
- **Human override (invariant 2)**: `POST …/claims/:seq/override { decision: "admit" }` admits below the bar, marked human-overridden; `{ decision: "demote" }` demotes an admitted claim. Both are attributed and audited.
- **Never silently lost (SC-009, invariant 4)**: a non-admitted claim is always retrievable by its author with its current shortfall; withdrawing hides content but deletes nothing.
- **Replay (SC-008, invariant 5)**: replay the timeline through `projectClaims` and assert byte-identical outcomes — nothing depends on state outside the log (decay uses the injected clock).
- **Decay**: with a short `freshnessMs`, an admitted claim is marked `stale` with its evidence age; with `demoteOnStale` enabled it emits an explicit `claim.demoted { trigger: "decay" }` — **never** a silent disappearance.
- **Policy floor (SC-011)**: `PATCH /orgs/:slug/admission-policy` with `requireHumanInChain: false` or zero `causal` corroborators → **422**, audited. Then confirm defense-in-depth: even a floor-violating policy passed directly to `decideAdmission` produces floor behavior anyway.
- **Composition with feature 029**: quarantine an *admitted* claim via the existing flag → vote → quarantine path → it leaves the feed and every agent's context as it does today (FR-019). Admission never re-admits a quarantined claim.
- **Rollout (SC-014)**: with the gate **off**, confirm behavior is byte-identical to today. Enable it mid-incident → **zero** already-shared claims disappear; each shows `trigger: "grandfathered"` in its explanation.
- **Attribution (SC-012)**: every claim, position, verification, and decision shows a `displayName`/`kind` — never a raw id.
- **Close-out**: close the incident → the postmortem carries a segregated **"considered, not admitted"** appendix listing each non-admitted claim with author, class, final level, and final shortfall; withdrawn claims appear as a **count only**; an incident with none says so explicitly. Confirm the appendix is fed to **no** agent (FR-036).

## Tests

- `pnpm nx test vetting` — pure gate tests. Must include **feature 029's existing suites, unmodified and green** (the regression proof that extracting `quorum.ts` changed no quarantine behavior — data-model.md invariant 17), plus the new admission gates: tiered bars, agent-alone rejection, author exclusion, contest subtraction, contradiction penalty, lattice rungs, shortfall content, floor clamping, stricter-only overrides, decay, grandfathering, replay determinism.
- `pnpm nx test scribe` — the `consideredNotAdmitted?` section (present when claim events exist, explicit note when none).
- `pnpm nx run core-api:test:integration -t admission` — Testcontainers: stage → **per-viewer context assembly for three viewer classes** (other participant's agent, shared investigator, author's own agent) → corroborate → verify → admit → next-turn inclusion → decay → close-out appendix.
