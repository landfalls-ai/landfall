> # ⚠️ ONE CLARIFICATION IS NOW WRONG — the gate ships ON, not OFF
>
> This spec's clarification records that "the gate ships disabled by default and
> is enabled per tenant by an audited admin action," reasoning from a house style
> of default-OFF for behavior-changing features. **That is no longer the shipped
> default.** `ADMISSION_GATE_ENABLED` defaults to `'true'`
> (`libs/config/src/config.schema.ts`) and `.env.example` sets it to `true`; the
> change landed with `specs/20260903-101046-shared-context-governance/` (PR #2156)
> and was extended by `specs/20260904-095747-main-context-integrity/` (PR #2174),
> which made staging through the gate the path every external agent's finding or
> hypothesis takes before it reaches another agent's context.
>
> The per-organization control still exists — Enforce / Report-only / Off, plus an
> admin's direct-admit with a required reason under Settings → Governance — but
> the product-level flag is on, and grandfathering behaves accordingly. Anything
> in this spec that reasons from "the gate is off everywhere" should be checked
> against `libs/vetting/src/claims.ts` before it is relied on.
>
> Everything else in 034 stands.

---

# Feature Specification: Context-Confidence Fabric (Admission-Gated Shared Context)

**Feature Branch**: `034-context-confidence-fabric`
**Created**: 2026-07-31
**Status**: Draft
**Input**: Pre-spec research seed `BRIEF.md` — "What Landfall is actually building is not an incident tool. It is a confidence-gated shared context fabric for mixed human+agent teams… a claim only reaches the shared context once it has earned it." The brief specifies an **admission decision** primitive (`decideAdmission(candidate, evidence, policy) -> AdmissionOutcome`), six non-negotiable invariants, tiered bars that scale with blast radius, per-kind pluggable policy, and eight open questions.

## User Scenarios & Testing *(mandatory)*

A live war room mixes human responders, guests, and their agents. Every one of them can *assert* something — a finding, a hypothesis, a causal story, a proposed action. Today those assertions land straight in the shared context: they hit the room feed and they are ingested by every agent's context window. Feature 029 added a way to take a bad one back out (flag → vote → quarantine), but by the time two people have voted a claim down, every human and every agent in the room has already read it. **An agent's context window cannot be un-polluted.**

This feature inverts the default for **claims**. A claim is **staged** when it is made: visible in an opt-in staging area that any room member can open (that is how corroboration happens), but **kept out of the main room feed and out of every other participant's agent context**. It enters the shared context only when it passes an **admission decision** — an explainable, replayable gate whose bar scales with how expensive it is to be wrong (an observation is cheap; a causal claim steers everyone's search; a directive changes the world). The decision is never an opaque score: it reports the evidence level it reached, the named contributions that got it there, and — when it falls short — the specific, actionable **shortfall** ("attach the deploy-timeline descriptor, or get one human corroboration").

This is a **generalization of shipped work, not a parallel system**. Feature 029's quarantine keeps operating exactly as it does today, on **admitted** context. The two layers stack and share one vocabulary: **admission is the gate in; quarantine is the escape hatch out.** Ordinary conversation is unchanged — humans keep talking freely and 029 keeps governing chat. Only *claims* are staged.

Three safety rules shape every story below and are non-negotiable: (1) **agents alone can never admit** — an all-agent chain of author + corroborators never crosses any bar; (2) **admission changes visibility only, never instruction** — an admitted claim is still untrusted data to an agent, which is the prompt-injection boundary; and (3) **admission is not approval** — an admitted directive still passes the existing human approval gate before anything executes.

### User Story 1 - Stage a claim and earn its admission (Priority: P1)

As any participant (human responder, guest, or agent) making an assertion in a live engagement, I want my claim to be staged and then admitted into the shared context only once it has earned the bar for its class, so that the shared context every other human and agent is steered by contains only claims that have earned confidence — and so I can see exactly what it would take to get mine in.

**Why this priority**: This is the core primitive. Without the staged→admitted decision there is nothing to enforce, nothing to explain, and no allow-list. It is demonstrable on its own.

**Independent Test**: Post a causal claim as an agent with no corroboration and confirm it stays `staged` with an explainable shortfall; add a human corroboration (or attach a re-resolvable data descriptor) and confirm it transitions to `admitted` with a recorded evidence level and named contributions — every transition reconstructable from the event timeline alone.

**Acceptance Scenarios**:

1. **Given** an open engagement, **When** a participant asserts a claim (finding, hypothesis, causal claim, or directive), **Then** the system records an attributed `staged` claim carrying its **claim class** and its provenance, and the claim is visible in the staging area but not in the main feed.
2. **Given** a staged claim, **When** the admission decision is evaluated, **Then** it produces an outcome containing: whether it is admitted, the **evidence level** it has reached, the named **contributions** that produced that level (each with what it was and why it counted), and — when not admitted — a **shortfall** stating what would get it in.
3. **Given** a staged claim of class `causal` asserted by an agent with only agent corroboration, **When** the decision is evaluated, **Then** it is **not** admitted, regardless of how many agents corroborate.
4. **Given** a staged claim, **When** a distinct participant corroborates it (or contests it), **Then** the corroboration is an attributed, appended event and the decision is re-evaluated from the timeline.
5. **Given** a staged claim whose class requires it, **When** an attached data descriptor is re-resolved by the platform against its source and the re-resolution succeeds, **Then** the verification result is recorded as an attributed event and counts as a **reproducibility** contribution.
6. **Given** a staged claim that contradicts an already-admitted claim, **When** the decision is evaluated, **Then** the required bar is **raised** (the contradiction never averages away), and the shortfall says so.
7. **Given** any claim, **When** the same timeline is replayed, **Then** the identical admission outcome is produced — the decision holds no state outside the event log.
8. **Given** a claim the author no longer stands behind, **When** the author withdraws it, **Then** it moves to `withdrawn` (never deleted) and can no longer be admitted.

---

### User Story 2 - The staging boundary actually holds (Priority: P1)

As the platform's safety owner and as a responder, I want staged (not-yet-admitted) claims to be excluded from the main room feed and from **every other participant's** agent context window — reaching only the author and the author's own agent — so that an unearned claim can never steer anyone else's investigation, human or machine.

**Why this priority**: This is where the feature earns its keep and the only thing a quarantine-after-the-fact model cannot deliver. US1 without US2 records decisions but protects nobody.

**Independent Test**: Stage a claim, then trigger an agent turn for a *different* participant and for the shared investigator agent; inspect the exact context assembled for each turn and confirm it contains zero staged claims. Then admit the claim and confirm the next turn's context contains it.

**Acceptance Scenarios**:

1. **Given** a staged claim, **When** any room member views the main engagement feed, **Then** the claim is not shown there (it appears only in the clearly-labeled, opt-in staging area).
2. **Given** a staged claim, **When** any agent other than the author's own agent assembles its context window, **Then** the staged claim is excluded and the agent cannot cite it.
3. **Given** a staged claim, **When** **the author's own agent** assembles its context window, **Then** the staged claim **is** included, clearly marked as staged and unadmitted.
4. **Given** a claim becomes admitted, **When** the next agent turn assembles its context, **Then** the claim is included for every participant (admission takes effect no later than the next turn).
5. **Given** an admitted claim, **When** an agent receives it, **Then** it is framed as **untrusted data** exactly as any other context — the evidence level is never rendered as authority or as an instruction to obey.
6. **Given** an agent reads a human's chat message that asserts something, **When** the agent wants that assertion in the shared context, **Then** the agent MUST stage it as its own claim (carrying chat as its provenance class) — an agent can never launder chat content into admitted context.
7. **Given** an admitted claim, **When** it is later flagged and quarantined by the existing vetting layer, **Then** it leaves the shared context and the agent context as it does today — admission and quarantine compose without either overriding the other's protection.
8. **Given** an admitted claim of class `directive`, **When** it is admitted, **Then** no approval, dry-run, or execution state changes — executing it still requires the existing human approval gate.

---

### User Story 3 - Explainable admission and an actionable shortfall (Priority: P2)

As a responder reading the room, I want to ask "why is this here?" of any admitted claim and get a named, provenance-backed answer — and as the author of a claim that did not get in, I want to be told the specific thing that would get it in, so the gate is usable rather than infuriating and so nobody is steered by something they cannot interrogate.

**Why this priority**: A gate whose decisions cannot be explained violates the platform's provenance rule in spirit and will be worked around. It depends on the outcome produced in US1 but is a distinct, independently demonstrable surface.

**Independent Test**: Open any admitted claim and confirm the room sees its evidence level, every named contribution with its reason, and its corroborators (by display name, never a raw id). Open any staged claim as its author and confirm a single, concrete shortfall sentence.

**Acceptance Scenarios**:

1. **Given** an admitted claim, **When** any room member inspects it, **Then** they see the evidence level reached, every contribution (what signal, why it counted), the named corroborators, and the claim class and its required bar.
2. **Given** a staged claim, **When** its author (or any member opening the staging area) inspects it, **Then** they see the concrete shortfall — the smallest set of additional evidence that would admit it.
3. **Given** claims are staged and pending, **When** a member views the room, **Then** the count of pending staged claims is visible, so the gap between the staging feed and the shared feed reads as a gate, not as lag.
4. **Given** any admission decision, **When** it is inspected, **Then** it shows no unexplained numeric score — every element of the outcome traces to a named signal derived from the timeline.
5. **Given** a claim's contributions are displayed, **When** they name participants, **Then** each is shown as a display name/initials with participant kind — never a raw identifier.

---

### User Story 4 - Per-kind admission policy with an unbreakable floor (Priority: P2)

As a tenant administrator, I want the admission bars to be tunable for the kind of work my organization is doing — speed-biased for incidents, deliberation-biased for feature work, detection-biased for security findings — while being unable to configure away the safety properties, so that policy fits the domain without anyone being able to disable the gate.

**Why this priority**: A flat bar either drowns the room in ceremony over trivia or lets a causal claim in on one nod. Making policy data rather than code is what makes the fabric general. It is valuable only once US1/US2 exist.

**Independent Test**: Switch the active policy from the incident defaults to the feature-work defaults and confirm the same claim + evidence produces a different, correctly-explained outcome, with no code change. Then attempt to configure a bar below the product floor and confirm it is rejected and audited.

**Acceptance Scenarios**:

1. **Given** the product ships defaults per engagement kind, **When** no override exists, **Then** the shipped defaults for that kind apply.
2. **Given** a tenant administrator sets an override, **When** it is applied, **Then** it is authorization-checked, audited with actor and outcome, and takes effect for subsequent decisions.
3. **Given** an override attempts to go below the **product floor** (removing the human requirement, allowing agent-only admission, disabling the staging boundary, or zeroing the corroboration requirement for causal/directive claims), **When** it is submitted, **Then** it is **rejected** and the rejection is audited.
4. **Given** an administrator wants a stricter bar for one engagement, **When** they set a per-engagement override, **Then** it may only make the bar stricter than the tenant policy, never looser.
5. **Given** a new engagement kind is introduced, **When** its policy constants are added, **Then** no change to the decision logic is required.

---

### User Story 5 - Staleness, and an honest close-out record (Priority: P3)

As a responder in a long engagement, I want admitted claims about a live system to be marked stale when their evidence ages so nobody keeps steering by a fact that was true an hour ago; and as a reviewer writing the postmortem, I want the claims that were considered but never admitted to appear in a clearly-segregated appendix, so near-misses are learnable without laundering unvetted claims into the record.

**Why this priority**: Both are refinements of a working gate — valuable, but the gate must exist and hold first.

**Independent Test**: Admit a claim under a policy with a short freshness window, advance past it, and confirm the claim is marked stale everywhere it is shown (and, if the policy enables it, demoted back to staging by an explicit recorded event — never silently). Close an engagement with staged, withdrawn, and admitted claims and confirm the close-out record segregates them correctly.

**Acceptance Scenarios**:

1. **Given** an admitted claim whose evidence is older than the policy's freshness window, **When** it is displayed or assembled into agent context, **Then** it is marked **stale** with the age of its supporting evidence.
2. **Given** a policy that enables demote-on-stale, **When** a claim goes stale, **Then** an explicit, attributed demotion event is appended and the claim returns to staging with a shortfall of "re-verify" — the transition is never silent and is fully replayable.
3. **Given** a stale claim is re-verified or re-corroborated, **When** the decision is re-evaluated, **Then** it can be re-admitted.
4. **Given** an engagement is closed, **When** the close-out record is produced, **Then** it contains a clearly-labeled **"considered, not admitted"** appendix listing each non-admitted claim with its author, class, final evidence level, and final shortfall — segregated from the record's findings and never presented as an accepted claim.
5. **Given** a claim the author withdrew before close, **When** the appendix is produced, **Then** it is represented as a count of withdrawn claims only, not by content.
6. **Given** an engagement with no staged-and-unadmitted claims, **When** the close-out record is produced, **Then** the appendix states that explicitly rather than being absent.
7. **Given** the appendix exists, **When** any agent assembles context, **Then** the appendix content is never fed to it — it is a human-facing record only.

---

### Edge Cases

- **A claim with nobody to corroborate it** (solo responder at 03:00): the observation class can auto-admit on platform-verified provenance, and a human may **force-admit** any claim; the force-admission is attributed, audited, and marked as human-overridden so the record is honest about how it got in.
- **The author corroborates their own claim**: the author never counts toward the corroboration requirement; a self-corroboration is recorded but contributes nothing.
- **Corroboration flood**: one participant, one active corroboration per claim; repeated submissions update rather than accumulate, and rate limits apply — no lone actor can admit alone above the observation class.
- **Contradiction between two staged claims**: neither is admitted on the other's account; the contradiction raises the bar for both and is surfaced in each shortfall.
- **A claim contradicting an already-admitted claim then earning admission**: both may be admitted simultaneously and are shown as mutually contradictory — the fabric never silently picks a winner; a human resolves it (or the loser is contested via the existing quarantine path).
- **Verification fails** (the attached descriptor no longer re-resolves): the failure is recorded as an attributed contribution with a negative weight and lowers the evidence level; a previously-`reproduced` claim drops to its corroboration-only level.
- **Race between admission and an agent mid-turn**: the guarantee is **next-turn**: a turn already assembling may not yet include a just-admitted claim, and no turn assembled after staging includes a staged claim.
- **A staged claim referenced by an admitted one**: an admitted claim may not import staged content by reference; the reference resolves to "unadmitted claim withheld" for every participant except the author and the author's own agent.
- **Author leaves the engagement**: their staged claims remain staged and corroborable; only a human override or the normal bar can admit them, and withdrawal is no longer possible.
- **Engagement closes with pending staged claims**: staging freezes at close; pending claims land in the "considered, not admitted" appendix (US5) and can no longer be admitted.
- **Ordinary chat**: chat is not a claim and is never staged — the room keeps talking freely and chat continues to be governed by the existing flag/vote/quarantine layer.
- **A human relays a staged claim to their own agent by hand**: the staging boundary is a guarantee about what **the platform assembles** into an agent's context, not a guarantee against a human retyping something they are allowed to read. This residual path is accepted and is why the staging area is member-visible in the first place (corroboration requires readers); it does not weaken SC-001, which is scoped to platform-assembled context.
- **A contest arrives on a claim that is already admitted**: it is handled by the existing flag/vote/quarantine path, not by the staging gate — a claim never returns to `staged` because someone disagreed; it is quarantined (wrong) or demoted by staleness (old).
- **The gate is enabled mid-engagement**: claims already in the shared context are grandfathered as admitted and labeled as such; only claims asserted after enablement are staged.

## Requirements *(mandatory)*

### Functional Requirements

**The admission decision (US1)**

- **FR-001**: Any participant (human, guest, or agent) MUST be able to assert a **claim**, and every claim MUST be recorded as **staged** by default, attributed to a named participant, carrying a **claim class** (`observation` / `correlation` / `causal` / `directive`) and its provenance.
- **FR-002**: The system MUST expose a single **admission decision** over a claim and its evidence, producing: `admit` (boolean), the **evidence level** reached, an ordered list of **contributions** (each: which signal, its weight, and why it counted), and — when not admitted — a **shortfall** describing the smallest additional evidence that would admit it.
- **FR-003**: The admission decision MUST be a **pure, total function of the appended event timeline plus the active policy** — deterministic, replayable, and holding no state outside the log. Re-running it over the same timeline MUST produce an identical outcome. (Invariant 5.)
- **FR-004**: The required bar MUST **scale with claim class** (blast radius): `observation` lowest, `correlation` medium, `causal` high, `directive` high — a single flat threshold is not permitted.
- **FR-005**: **Agents alone MUST never admit a claim.** No combination of agent author and agent corroborators may satisfy any class's bar; at least one human (member **or** guest) MUST appear among the author and corroborators for every class, and classes `causal` and `directive` MUST additionally require at least one **corroborator who is an organization member, distinct from the author** — a guest corroboration alone MUST NOT satisfy the highest-blast-radius classes. (Invariant 1.)
- **FR-006**: The **author MUST NOT count toward the corroboration requirement** for their own claim, and each participant MUST have exactly **one active corroboration/contest position per claim** (a re-submission updates, never accumulates).
- **FR-006a**: A distinct participant MUST be able to **contest a staged claim**; a contest MUST subtract from the corroboration count used by the decision (so a contested claim needs more support to clear its bar) and MUST be named in the claim's shortfall. Contesting an **admitted** claim MUST use the existing flag/vote/quarantine path rather than a second mechanism.
- **FR-007**: The system MUST support **auto-admission of `observation`-class claims on platform-verified provenance only** — the platform itself MUST have re-resolved the attached data descriptor against its source and recorded the result; an agent's assertion of verifiability MUST NOT suffice. Auto-admitted claims MUST be visibly marked as machine-admitted (not peer-reviewed) and MUST remain contestable.
- **FR-008**: A claim that **contradicts an already-admitted claim** MUST have its required bar raised (the contradiction MUST NOT be averaged into a score), and the shortfall MUST state the contradiction.
- **FR-009**: A **human MUST be able to override** the decision in both directions — force-admit a claim below its bar, or demote an admitted claim — and every override MUST be attributed, audited, marked as human-overridden in the record, and MUST take precedence over the computed decision. (Invariant 2.)
- **FR-010**: An author MUST be able to **withdraw** their own staged claim; a withdrawn claim MUST NOT be deletable and MUST NOT be admittable thereafter.
- **FR-011**: A claim that is not admitted MUST **never be silently lost** — it MUST remain visible to its author (and in the staging area) together with its current shortfall, for the life of the engagement. (Invariant 4.)
- **FR-012**: Every staging, corroboration, contest, verification, admission, demotion, withdrawal, and override MUST be an **immutable, appended, attributed, tenant-isolated, engagement-scoped event**, and no admission decision may mutate or delete the claim's originating event.

**The staging boundary (US2)**

- **FR-013**: A staged claim MUST be **excluded from the main engagement feed** for all viewers; it MUST appear only in a clearly-labeled, opt-in staging area (visible to room members so that corroboration is possible).
- **FR-014**: A staged claim MUST be **excluded from the context window assembled for every agent except the author's own agent**, such that no agent turn beginning after the claim was staged can ingest or cite it. This is the core safety property.
- **FR-015**: A staged claim MUST be **included** in the context assembled for the **author's own agent** (an agent instance bound to the author's identity), clearly marked as staged and unadmitted. The shared platform investigator agent, which has no owning human, MUST receive admitted context only.
- **FR-016**: An **admitted** claim MUST enter the shared feed and every agent's assembled context no later than the next agent turn.
- **FR-017**: Admission MUST change **visibility and ingestion only, never trust-as-instruction**. An admitted claim MUST be presented to an agent as **untrusted data** exactly as unadmitted context is today; the evidence level, contributions, and corroborators MUST NOT be rendered as authority, endorsement, or an instruction to obey. (Invariant 3 — the prompt-injection boundary.)
- **FR-018**: An agent MUST NOT be able to move content into the shared context by citing it — if an agent derives a claim from chat, an artifact, or a staged claim, it MUST stage that derivation as its own claim carrying the lower-confidence provenance, subject to the same gate.
- **FR-019**: The existing **quarantine** layer MUST continue to operate unchanged on **admitted** claims and on chat; admission MUST NOT bypass, weaken, or duplicate it. A quarantined claim MUST remain excluded regardless of its admission state.
- **FR-020**: **Admission MUST NOT constitute approval.** Admitting a `directive`-class claim MUST NOT create, advance, or satisfy any approval, dry-run, or execution state; state-changing actions MUST continue to require the existing human approval gate. (Invariant 6.)
- **FR-021**: Staging, corroboration, and contest submissions MUST be **rate-limited per participant** and authorization-checked, defaulting to deny.

**Explainability (US3)**

- **FR-022**: For every admitted claim, the system MUST surface on demand: the evidence level reached, every contribution with its reason, the named corroborators, the claim class, and the bar that was required.
- **FR-023**: For every non-admitted claim, the system MUST surface an **actionable shortfall** naming concrete missing evidence (e.g. "one human corroboration from outside your persona", "attach a re-resolvable descriptor") — a silent or generic rejection is not acceptable.
- **FR-024**: Every participant named in a decision, contribution, or corroboration MUST be shown by display name/initials and participant kind — **never a raw identifier**.
- **FR-025**: The room MUST surface a visible **count of pending staged claims** so the gate is legible as a gate rather than as latency.
- **FR-026**: The outcome MUST NOT present an unexplained aggregate score; every reported element MUST trace to a named signal derived from the timeline.

**Policy (US4)**

- **FR-027**: Admission bars MUST be expressed as **policy data keyed by engagement kind** (`incident`, `feature`, `security`, and future kinds), consumed by one decision function — adding a kind MUST require no change to the decision logic.
- **FR-028**: A **tenant administrator** MUST be able to override the shipped per-kind policy; the override MUST be authorization-checked, audited (actor, action, target, tenant, outcome), and applied to subsequent decisions.
- **FR-029**: The system MUST enforce a **non-overridable product floor**: no configuration may permit agent-only admission, remove the human requirement, disable the staging boundary, or reduce the corroboration requirement for `causal`/`directive` claims below the floor. Attempts MUST be rejected and audited.
- **FR-030**: A per-engagement policy override MUST only be able to make bars **stricter** than the tenant policy, never looser.

**Staleness and close-out (US5)**

- **FR-031**: An admitted claim whose supporting evidence is older than the active policy's **freshness window** MUST be marked **stale**, with the age of that evidence, everywhere the claim is displayed and wherever it is assembled into agent context.
- **FR-032**: Where policy enables demote-on-stale, the demotion MUST be an **explicit appended, attributed event** returning the claim to staging with a "re-verify" shortfall — never a silent removal — and the claim MUST be re-admittable on fresh evidence.
- **FR-033**: On engagement close, admission MUST freeze and the close-out record MUST include a clearly-labeled **"considered, not admitted"** appendix listing each non-admitted claim with author, class, final evidence level, and final shortfall, **segregated** from accepted findings.
- **FR-034**: Claims **withdrawn** by their author before close MUST appear in the appendix as a count only, never by content.
- **FR-035**: If no claims were staged-and-unadmitted, the appendix MUST state that explicitly rather than being omitted.
- **FR-036**: The close-out appendix MUST NOT be fed into any agent's context — it is a human-facing record only.

**Enablement and compatibility**

- **FR-037**: The admission gate MUST be **disabled by default** and enabled per tenant by an authorization-checked, audited administrator action. While disabled, claim-bearing assertions MUST behave exactly as they do today (published directly, governed by the existing quarantine layer) with no change to any existing surface.
- **FR-038**: When the gate is enabled for a tenant, claims asserted **before** enablement, and claims in engagements already open at enablement, MUST be treated as **admitted** (grandfathered) so that no in-flight engagement loses context; the grandfathering MUST be visible in each such claim's explanation rather than presented as earned admission.

### Key Entities *(include if feature involves data)*

- **Claim**: an assertion made by a participant that, if admitted, will steer the room — a finding, hypothesis, causal claim, or directive. Carries its author, claim class, provenance, and current admission state. A projection over the event timeline; not an independently mutated record.
- **Claim Class**: `observation` | `correlation` | `causal` | `directive` — the blast-radius tier that determines the required bar. Ordinary chat is **not** a claim class.
- **Admission State**: `staged` → `admitted` → (`demoted` back to `staged`) and `withdrawn`; quarantine (feature 029) operates orthogonally on admitted claims.
- **Evidence Level**: an ordered, explainable evidence rung — `unsupported` < `asserted` < `corroborated` < `reproduced` — reported by the decision. Deliberately **not** a single opaque 0..1 score. Distinct from, and never conflated with, the existing *path confidence* preference score.
- **Contribution**: one named signal that moved a claim's evidence level, with its weight and a human-readable reason. The answer to "why is this here?".
- **Shortfall**: the smallest concrete additional evidence that would admit a non-admitted claim.
- **Corroboration / Contest**: an attributed position taken by a distinct participant on a claim; one active position per participant per claim.
- **Verification Record**: the attributed result of the platform re-resolving a claim's attached data descriptor against its source — the reproducibility signal, and the only basis for auto-admission.
- **Admission Policy**: the per-engagement-kind bars (required corroborators, human requirements, verification requirements, freshness window, demote-on-stale), layered as product default → tenant override → stricter-only per-engagement override, bounded by a non-overridable **product floor**.
- **Admission Outcome**: the decision result — `admit`, evidence level, contributions, shortfall — replayable from the timeline.
- **Close-out Appendix ("considered, not admitted")**: the end-of-engagement projection of non-admitted claims, segregated from findings, human-facing only.
- **Participant**: the human/guest/agent asserting, corroborating, or deciding, identified by display name/initials/kind — never a raw id (reuses existing identity).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Staged (not-yet-admitted) claims reach **0%** of the context windows assembled for agents other than the author's own agent, and **0%** of the main engagement feed — verified by inspecting the exact context assembled for each turn.
- **SC-002**: An admission or demotion is reflected in the feed for all viewers and in the next agent turn's context within **5 seconds**.
- **SC-003**: **100%** of admitted claims can answer "why is this here?" with an evidence level, at least one named contribution with a reason, and named corroborators or a recorded platform verification.
- **SC-004**: **100%** of non-admitted claims display an actionable shortfall naming specific missing evidence.
- **SC-005**: **0** claims above the `observation` class are admitted through agent participation alone (no human among author and corroborators), across simulated agent-quorum flood attempts.
- **SC-006**: **0** instances occur in which an admitted claim's evidence level causes an agent to treat it as an instruction rather than as data — injection-safety holds identically for admitted and unadmitted context.
- **SC-007**: **0** state-changing actions execute on the basis of admission — **100%** of admitted directives still pass the existing human approval gate before execution.
- **SC-008**: **100%** of admission decisions are reproducible by replaying the event timeline — replay produces byte-identical outcomes and **0** decisions depend on state outside the log.
- **SC-009**: **100%** of non-admitted claims are still reachable by their author with their shortfall at any time before close, and appear (by content, or by count if withdrawn) in the close-out appendix — **0** silently lost.
- **SC-010**: A new engagement kind's admission policy is introduced with **0** changes to the decision logic (configuration only), verified by adding a kind in a test.
- **SC-011**: **0** configurations succeed that would permit agent-only admission, remove the human requirement, disable the staging boundary, or drop `causal`/`directive` corroboration below the product floor — **100%** of such attempts are rejected and audited.
- **SC-012**: **100%** of staging, corroboration, contest, verification, admission, demotion, withdrawal, and override records are attributed to a named participant (display name/kind) with **0** raw identifiers surfaced.
- **SC-013**: The staging area shows a pending-claim count that reflects a newly staged claim within **5 seconds**, so the gate is visibly a gate.
- **SC-014**: With the gate disabled, **0** observable differences exist versus today's behavior; enabling it mid-engagement causes **0** already-shared claims to disappear from the feed or from any agent's context (grandfathering holds).

## Clarifications

> **Autonomy note**: this feature was specified and clarified by an autonomous agent under an explicit instruction never to block on a human. Every answer below was originally an agent-made decision, chosen against the shipped behavior of feature 029, the ratified constitution, and PRODUCT_PLAN §6/§14.
>
> **REVIEW STATUS — all 17 decisions below were reviewed and CONFIRMED by the operator on 2026-07-31, with no changes.** This includes all four items marked **(product fork)**:
> 1. **Gate scope = claims only, not chat** — confirmed. The accepted consequence is that a human can still put a wrong causal claim into agent context by typing it in chat; FR-018 (an agent must re-stage anything it derives from chat) mitigates but does not eliminate this.
> 2. **Confidence is a lattice, not a 0–1 number** — confirmed, *knowingly superseding `BRIEF.md`'s own `AdmissionOutcome { confidence: number }` sketch*. `BRIEF.md` is a pre-spec research seed; where it and this spec disagree, **this spec wins**.
> 3. **Three policy layers + the four-item hard floor** — confirmed, including the floor's exact contents.
> 4. **Staged claims enter the postmortem in a segregated "considered, not admitted" appendix** — confirmed, accepting that this changes the social contract of staging.
>
> Nothing in this section is pending further review.

### Session 2026-07-31

- Q: **What is a "claim"? Does the staging gate apply to ordinary chat?** → A: **No — the gate applies only to claims (findings, hypotheses, causal claims, directives). Ordinary chat is never staged and continues to be governed by feature 029's flag/vote/quarantine.** *Rationale*: staging every chat message would require the room to promote "hi" before anyone could read it, making the war room unusable; the brief's own worked example is an agent-asserted causal claim. This yields the clean split **029 governs conversation (deny-list); 034 governs claims (allow-list)**. *Agent-made decision pending human review.* **(product fork — the maximal reading of the brief would stage everything.)**
- Q: **(BRIEF Q1) What earns promotion?** → A: **A tiered bar by claim class, not a single quorum**: `observation` = platform-verified provenance (auto-admit) or 1 corroborator; `correlation` = ≥1 corroborator distinct from the author; `causal`/`directive` = ≥2 distinct corroborators of which ≥1 human, **or** 1 human corroborator plus a successful platform verification. Every class additionally requires ≥1 human among author ∪ corroborators. *Rationale*: mirrors 029's `net-threshold + distinct-voter + ≥1-human` shape (so the two share one quorum module) while answering the brief's own "too strict stalls the room, too loose is theatre". *Agent-made decision pending human review.*
- Q: **(BRIEF Q2) Does staged context reach the author's own agent?** → A: **Yes** — an agent instance bound to the author's identity sees the author's staged claims (marked as staged); no other agent does, and the shared platform investigator agent (which has no owning human) never does. *Rationale*: that agent is helping build the claim, and the existing actor model already binds an edge agent instance to the human who joined it. The cost objection is mitigated by assembling one shared admitted base plus a small per-author staged delta rather than N independent context windows. *Agent-made decision pending human review.*
- Q: **(BRIEF Q3) Should high-provenance machine facts bypass staging?** → A: **Yes, but only for `observation`-class claims and only when the platform itself re-resolved the attached descriptor** — an agent's claim of verifiability is never sufficient. Auto-admitted claims are visibly marked machine-admitted and stay contestable. *Rationale*: this keeps invariant 1 intact — the admitting authority is the platform's own verification, not the agent's say-so. *Agent-made decision pending human review.*
- Q: **(BRIEF Q4) How is persona assigned?** → A: **Out of scope for 034.** Persona lenses are deferred to a follow-on feature. When they land, persona should be **declared per engagement, defaulting from the org role, and never an input to authorization** (a lens narrows, never widens). *Rationale*: keeping persona out of the authz path prevents it becoming a privilege-escalation vector; deferring it keeps 034 shippable. *Agent-made decision pending human review.*
- Q: **(BRIEF Q5) Is `Engagement` the right root aggregate, and when?** → A: **Reserve the word, do not build it in 034.** 034 ships the per-kind policy *mechanism* keyed by engagement kind, with only `incident` reachable; the additive `Engagement` aggregate is a separate, later feature. *Rationale*: the brief's own risk section says a root-aggregate rename touches RLS, the event store, every projection and route, and would strand the repo red; the policy keying costs nothing today and makes the later migration cheap. *Agent-made decision pending human review.*
- Q: **(BRIEF Q6) Is confidence a number or a lattice?** → A: **An ordered evidence lattice (`unsupported` < `asserted` < `corroborated` < `reproduced`) reported for explanation, with the gate itself being a conjunction of named, testable conditions** (corroborator count, human requirement, verification requirement, contradiction penalty). **No 0..1 admission score is produced.** *Rationale*: the brief's argument holds — a single float invites false precision and averages away a contradiction, which is precisely the failure mode this feature exists to prevent; a lattice plus explicit conditions is honest, explainable, and gate-testable. *Tradeoff*: less expressive for ranking; mitigated by the contributions list. *Note*: feature 029's existing `[0,1]` **path confidence** is a different quantity (a steering preference) and is deliberately left alone — the two MUST NOT be conflated. *Agent-made decision pending human review.* **(product fork — this deviates from the brief's own `AdmissionOutcome.confidence: number`.)**
- Q: **(BRIEF Q7) Who sets per-kind policy?** → A: **Three layers with a hard floor**: shipped product defaults per kind → tenant-admin override (authorization-checked + audited) → per-engagement override that may only be *stricter*; and a **non-overridable product floor** that no layer can cross (no agent-only admission, no removing the human requirement, no disabling the staging boundary, no zeroing `causal`/`directive` corroboration). *Rationale*: tenant-level is the natural admin surface and has an existing precedent (the admin-gated, audited org guest-join setting), but the blast radius the brief flags is real — the floor converts "an admin can switch off the safety property" into "an admin can tune within safe bounds". *Agent-made decision pending human review.* **(product fork — the floor's exact contents are a policy judgment.)**
- Q: **(BRIEF Q8) What happens to staged context when the engagement closes?** → A: **It enters the close-out record, in a clearly-labeled, segregated "considered, not admitted" appendix** that is never fed to any agent; author-withdrawn claims appear as a **count only**, not by content. *Rationale*: invariant 4 forbids silently losing staged context and near-misses are exactly what postmortems should capture; segregation + labeling answers the "unvetted by construction" objection without laundering claims into the findings. The withdraw-before-close affordance preserves the author's ability to retract. *Agent-made decision pending human review.* **(product fork — publishing staged content at close changes the social contract of staging; a reviewer may prefer author-opt-in.)**
- Q: **Should per-actor calibration (has this actor's admitted context survived?) be a signal in 034?** → A: **No — explicitly out of scope.** *Rationale*: the brief itself flags reputation systems as punishing the person who investigates the scary hypotheses; it would also make the decision depend on cross-engagement history, breaking the "pure projection of *this* engagement's timeline" property (FR-003/SC-008). Revisit only as a per-engagement tie-breaker that is never a gate and never a leaderboard. *Agent-made decision pending human review.*
- Q: **Does decay auto-demote admitted claims?** → A: **Default: mark stale only.** Policy may enable demote-on-stale, but only via an explicit, attributed, replayable demotion event — never a silent removal. *Rationale*: satisfies the brief's per-kind decay requirement (incidents want short decay) while honoring invariant 5's "no hidden mutable score"; a silent time-triggered disappearance would read as spooky action to the room mid-outage. *Agent-made decision pending human review.*
- Q: **Does 034 build a second contest/demotion mechanism, or reuse 029's?** → A: **Reuse 029's quarantine as the escape hatch out.** 034 adds only the gate *in*; contesting an already-admitted claim is the existing flag → vote → quarantine path, unchanged. Decay-demotion is the one additional (non-vote) demotion path and is distinct in meaning ("stale", not "wrong"). *Rationale*: directly addresses the brief's stated overlap risk — one policy module, one vocabulary, no drift. *Agent-made decision pending human review.*

### Session 2026-07-31 (ambiguity scan of the drafted spec)

A second pass over the drafted spec against the clarification taxonomy surfaced five further gaps. Same autonomy rule applies — each answer below is an **agent-made decision pending human review**.

- Q: **What happens to the assertion surfaces that already publish directly today (agent findings, hypotheses, proposals)? Is this a breaking change to every live incident?** → A: **The gate ships disabled by default and is enabled per tenant by an audited admin action (FR-037); when enabled, claims that predate enablement — and claims in already-open engagements — are grandfathered as admitted and labeled as such (FR-038).** *Rationale*: house style in this repo is default-OFF for behavior-changing features (the remote MCP gateway, real comms egress, and the chat reactor all shipped this way), and grandfathering means no in-flight engagement loses context the moment an admin flips the switch. *Agent-made decision pending human review.*
- Q: **Do guests count toward the human requirement?** → A: **Yes for the baseline "≥1 human in the chain" rule, but no for the `causal`/`directive` corroborator requirement, which requires an organization member (FR-005).** *Rationale*: guests are already modelled as full room participants but lower-trust and admin-gated; letting a guest contribute evidence while reserving the highest-blast-radius endorsement for a member is the least-privilege reading, and it is directly testable. *Agent-made decision pending human review.*
- Q: **Can a staged claim be contested, and what does that do?** → A: **Yes — a contest from a distinct participant subtracts from the corroboration count and is named in the shortfall (FR-006a). Contesting an already-admitted claim uses the existing flag/vote/quarantine path, not a second mechanism.** *Rationale*: mirrors the shipped `net = concur − dissent` tally shape so both directions share one quorum module; building a second dissent mechanism is exactly the drift the brief warns about. *Agent-made decision pending human review.*
- Q: **The spec says "engagement" throughout, but the `Engagement` aggregate is out of scope — is this terminology drift?** → A: **"Engagement" is used as the domain word for the object a room forms around; in 034 its only instantiation is an incident and no aggregate, route, or stored record is renamed.** The policy table is keyed by engagement kind so the later abstraction is a data change, not a rewrite. *Rationale*: adopting the vocabulary now costs nothing and prevents a second renaming later; the brief's own naming analysis reserves "event" for timeline facts and "engagement" for the container. *Agent-made decision pending human review.*
- Q: **Can a human who opens the staging area simply paste a staged claim to their own agent, defeating the boundary?** → A: **Yes, and this residual path is explicitly accepted.** The boundary is a guarantee about what the **platform** assembles into agent context, not a guarantee against human retransmission of something they are permitted to read; the staging area must be member-visible for corroboration to be possible at all. SC-001 is scoped accordingly. *Rationale*: overclaiming an unenforceable property would make the success criterion untestable and would invite a false sense of containment. *Agent-made decision pending human review.*

## Assumptions

- **Scope boundary**: 034 delivers the admission gate, its boundary enforcement, its explanation surface, per-kind policy, and staleness/close-out. **Persona lenses (brief Axis 2), the `Engagement` root aggregate (Axis 3), and the kind-agnostic UI (Axis 4) are explicitly out of scope** and belong to follow-on features, per the brief's own risk section.
- **Generalization, not replacement**: feature 029's flag/vote/quarantine remains shipped and unchanged in behavior; 034 shares its vocabulary, quorum primitives, and enforcement point rather than introducing a competing mechanism.
- **Claim classes are declared, with a conservative default**: an asserter states the class; when absent, the class is inferred conservatively (a claim asserting causation defaults to `causal`, never to `observation`), so the gate fails safe.
- **"The author's own agent"** is resolvable today: the shipped actor model binds an agent instance to the human who joined it, and the shared platform investigator agent has no owning human.
- **The reproducibility signal reuses the existing portable data-descriptor + guardrailed per-viewer data proxy**; "verified" means the platform re-resolved the descriptor against its source and recorded the result, subject to the same per-viewer enforcement that exists today.
- **Only the `incident` engagement kind is reachable in 034**; `feature` and `security` policy constants ship as data and become reachable when the root aggregate generalizes.
- **Identity, attribution, presence, the event backbone and its realtime fan-out, tenant isolation, rate limiting, the approval gate, and the close-out/postmortem projection are provided by the existing platform** and are reused, not rebuilt.
- **Freshness windows are policy data with conservative defaults** (short for incidents, none for feature work); exact values are tunable within the product floor.
- **Engagement lifecycle (open vs. closed)** is available from the existing event backbone and gates when admission freezes and the close-out appendix is produced.
- **"Engagement" is domain vocabulary, not a new stored aggregate** in 034: the only instantiation is an incident, and no record, route, or identifier is renamed. The policy table is keyed by engagement kind purely so the later abstraction is a data change.
- **The staging boundary is a platform-assembly guarantee, not an information-flow guarantee against humans.** A member who opens the staging area may relay what they read; this is accepted (and necessary — corroboration requires readers) and SC-001 is scoped to platform-assembled agent context accordingly.
- **The gate is off until an administrator turns it on**, so the feature can ship without changing any live engagement's behavior, and can be evaluated tenant by tenant.
