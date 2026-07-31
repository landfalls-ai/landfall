# 034 — Context-confidence fabric (BRIEF, pre-spec seed)

Status: **SUPERSEDED by `spec.md` (2026-07-31).** All 8 open questions below have been resolved
and operator-confirmed — see `spec.md`'s `## Clarifications`. This file is kept as the research
record of how the design was reached, not as the design.

> ⚠️ **Where this brief and `spec.md` disagree, `spec.md` wins.** One deliberate reversal to know
> about: this brief sketches `AdmissionOutcome { confidence: number }`, but the shipped design
> uses an **ordered lattice** (`unsupported < asserted < corroborated < reproduced`) and produces
> **no 0–1 admission score at all** — because a single float invites false precision and can
> average away a contradiction, which is the exact failure mode the feature exists to prevent.
> Do not implement the number.

## The thesis, restated

What Landfall is actually building is not an incident tool. It is a **confidence-gated shared
context fabric** for mixed human+agent teams. An incident is one instance of a general shape:

> A group of humans with different specialities, plus their agents, converge on one object,
> build up context about it in real time, and each participant needs a *different slice* of that
> context — while the shared context must not be polluted by claims that have not earned
> confidence.

The same shape covers: incident response, a security finding, a network operation, a change/
migration, and a **feature request** (product asks; DevOps, PM, app implementers and security
converge; agents and humans implement together, sharing context).

Two mechanisms are the product:

1. **Confidence** — a claim only reaches the shared context once it has earned it.
2. **Lensing** — each persona/agent reads the shared context through a slice fitted to them.

Everything else (canvas, timeline, remediation, postmortem) is an application of these two.

## What already exists — and precisely how this differs

This is a generalization of shipped work, not a greenfield feature. Read these first:

| Shipped | What it gives us |
|---|---|
| **029-confidence-context-vetting** (`libs/vetting`) | flag → vote → quarantine, as a pure fold of the timeline. States `clean \| flagged \| quarantined \| restored`. Quorum: net-concur ≥ 2 AND ≥ 2 distinct concurring voters AND ≥ 1 human, so agents alone can never silence a human. Human override wins. Hide-not-delete, reversible. Filter applied at the agent-context-assembly boundaries and the room feed. |
| **024-authenticated-guest-identity** | `{displayName, initials, kind}` participants — human/guest/agent are already first-class and always named. |
| **003/005 dashboard-engine + live canvas** | generative UI over a portable `widgets + layout + data descriptors` spec, data resolved **per-viewer** through a guardrailed proxy. Per-viewer enforcement already exists. |
| **026-chat-reactive-agent** | agents react to room chat inside a context boundary. |
| **001 event backbone** | `TimelineEvent`, append-only, totally ordered per incident, RLS tenant-isolated. |

### The core inversion (the actually-new idea)

029 is a **deny-list**: context is shared *by default* and gets quarantined when it earns
enough dissent. `vetting.ts` literally returns `quarantinedSeqs` and `isQuarantined(seq)`.

What is being asked for here is the **opposite default**: a finding is **staged/private by
default** and must *earn confidence to be promoted into* the shared context. That is an
**allow-list**, and it is what "don't pollute the main context" actually requires. A deny-list
cannot deliver it — by the time two people have voted a bad claim down, every agent and human
in the room has already ingested it, and agent context windows cannot be un-polluted.

Proposed state machine (mirroring 029's vocabulary deliberately so the two compose):

    staged ──promote-quorum──► promoted ──contest-quorum──► contested ──► demoted
      │                            │
      └──author-withdraws──────────┴──► withdrawn

- **staged** — visible to the author, the author's own agent, and anyone who explicitly opens
  the staging area. Never enters another participant's agent context. Never hits the room feed.
- **promoted** — enters the shared context and every lens that selects it.
- 029's quarantine continues to operate *on promoted items* unchanged, so the two layers stack:
  promotion is the gate in, quarantine is the escape hatch out.

Reuse `decideQuarantine`'s shape for `decidePromotion`: same quorum primitives, inverted
polarity. Keep the safety property that **an agent or agents voting alone cannot promote** —
otherwise a confident-sounding agent quorum floods the shared context, which is the exact
failure this feature exists to prevent.

## Axis 2 — Persona lenses

Each participant declares (or is assigned) a **persona** — DevOps, product, application,
security, plus each agent's role — and reads shared context through a lens: a filter/ranking
over promoted items fitted to that persona's concerns.

Constraints inherited from the constitution:
- A lens **narrows, never widens**. It can never reveal something the viewer could not
  otherwise see — tenant isolation and per-viewer data resolution still bind (003/005 already
  enforce per-viewer at render).
- A lens is a **projection**, not a copy. No second source of truth.
- Lens membership must never become an instruction to an agent. Context stays untrusted data
  (029's rule: votes change visibility/ingestion only).

## Axis 3 — Abstract the root aggregate

Today `Incident` is the root: `TimelineEvent.incidentId`, routes `/o/:slug/incidents/:id/...`,
and 031's per-org `number` with `@@unique([tenantId, number])`.

Proposal: introduce a generic root — working name **Engagement** — with `kind ∈ {incident,
feature-request, security-finding, network-op, change}`. `Incident` becomes the first kind, not
a separate table.

**Do this additively, never as a big-bang rename.** The safest path is: add `Engagement` as the
aggregate with `Incident` as a view/kind over it, keep existing routes working, and migrate
callers per-feature. A rename of the root aggregate touches RLS policies, the event store, every
projection, 031's numbering, and every route — a big-bang version of this will strand the repo
red for days, which we have just spent a session proving is expensive.

## Axis 4 — Abstract the UI

The war-room shell becomes kind-agnostic: same canvas, same chat, same side menu (031), with
kind-specific vocabulary supplied as data rather than branched in components. The canvas is
already generative and portable, so it needs the least work of the four axes.

## Proposed slices

- **US1 — staging + promotion** (the core). `libs/context-fabric` pure lib: state machine +
  `decidePromotion` quorum, as a fold over the timeline. No new tables — same pattern as 029.
- **US2 — context boundary enforcement.** Staged items excluded from every *other* participant's
  agent-context assembly and from the room feed. This is where the feature earns its keep.
- **US3 — persona lenses.** Persona model + lens projection over promoted context.
- **US4 — Engagement abstraction.** Additive root aggregate; incident becomes `kind=incident`.
- **US5 — kind-agnostic UI.** Vocabulary as data.

US1+US2 are shippable alone and deliver the stated goal ("do not publish unpromoted context").
US4 is the riskiest and should be last.

## Open questions for `/speckit.clarify`

1. **Promotion quorum.** What earns promotion? Mirror 029 (≥2 distinct voters, ≥1 human)? Or is
   author-promotes-with-one-corroboration enough? Too strict and the room stalls; too loose and
   staging is theatre.
2. **Does staged context reach the author's own agent?** Argument for: that agent is *helping*
   build the claim. Argument against: it splits agent context per participant, which multiplies
   cost and makes reproducibility harder.
3. **Auto-promotion.** Should high-provenance machine facts (a telemetry read with a verifiable
   source) bypass staging? 029 already distinguishes `sourceType: 'finding' | 'hypothesis' |
   'telemetry'` — telemetry may deserve a different default from hypothesis.
4. **Persona assignment.** Derived from existing RBAC/OpenFGA roles, or declared per engagement?
   Reusing roles is cheaper but conflates permission with interest — a security engineer may
   want the DevOps lens.
5. **Engagement naming + migration.** Is `Engagement` the right word, and can `Incident` remain
   a first-class API surface indefinitely for compatibility?

## Risks

- **Scope.** Four axes is too much for one feature. Recommend 034 = US1+US2 only, and split
  lenses/abstraction into 035/036.
- **Overlap with 029.** If promotion and quarantine are specified separately they will drift.
  They must share one policy module and one vocabulary.
- **Latency.** Real-time sharing plus a promotion gate means the shared feed is *behind* the
  staging feed by definition. That is the point, but it must be visible in the UI or it reads
  as lag.
- **Agent-context cost.** Per-persona lenses multiply distinct context assemblies. Needs a
  caching story before US3 ships.

---

# The admission decision (the core primitive)

Everything above is scaffolding for one function: **given a new claim, decide whether it is good
enough to enter the shared context that every other human and agent will be steered by.**

This is the product. Chat, canvas, timeline and remediation are surfaces around it.

## Naming hazard: do not call the container an "Event"

The natural word for "the thing people gather around" is *event*, but this codebase is
event-sourced: `TimelineEvent` is the append-only backbone and "event" already means "an
immutable fact in the log". Naming the aggregate `Event` would make `event.events` a real
expression and every conversation ambiguous.

Recommend **`Engagement`** for the container, with `kind ∈ {incident, feature, security,
network-op, change}`. Keep "event" reserved for timeline facts.

## The decision function

    decideAdmission(candidate, evidence, policy) -> AdmissionOutcome

Pure, total, no I/O — a fold over the timeline, exactly like `decideQuarantine` in
`libs/vetting/src/policy.ts`. Both must live in one module and share one vocabulary, or they
will drift into contradicting each other.

    AdmissionOutcome = {
      admit: boolean
      confidence: number        // 0..1, explainable — never an opaque score
      contributions: Array<{ signal: string; weight: number; why: string }>
      shortfall?: string        // what it would take to get in
    }

`contributions` is not decoration. A claim that enters shared context and steers six people and
four agents must be able to answer "why is this here?" — the repo already requires provenance on
every claim, and an unexplainable confidence number would violate that in spirit.

`shortfall` is what makes the gate usable rather than infuriating: *"needs one corroboration
from someone outside your persona"* is actionable; a silent rejection is not.

## Signals — grounded in what this codebase can already observe

Not invented. Each is derivable from existing state:

| Signal | Source | Notes |
|---|---|---|
| **Corroboration** | 029 votes | distinct actors; weight by actor kind. Agents alone must never suffice. |
| **Provenance class** | 029 `ProvenanceRef.sourceType` | `telemetry` (machine-verifiable) ≫ `finding` ≫ `hypothesis`. Already modelled — use it. |
| **Reproducibility** | 003/005 data descriptors | a claim backed by a descriptor that *re-resolves through the guardrailed proxy* is self-verifying. This is Landfall's unique signal and should dominate. |
| **Contradiction** | admitted context | conflicts with existing admitted context must raise the bar, not merely inform. |
| **Calibration** | 029 quarantine history | has this actor's previously-admitted context survived? Derived from the log, per-engagement. |
| **Decay** | timestamps | confidence in a claim about a live system decays; admitted ≠ admitted forever. |

**On calibration — the one to be careful with.** A persistent per-person score is a reputation
system, and reputation systems in incident tooling punish the person who investigates the scary
hypotheses. Scope it per engagement, make it a small tie-breaker, never a gate on its own, and
never surface it as a leaderboard.

## Required confidence scales with blast radius

The insight that makes this tractable: **not all claims cost the same to be wrong about.**

| Class | Example | Effect if wrong | Bar |
|---|---|---|---|
| **Observation** | "CDN 5xx is 12% in eu-west-1" | cheap; verifiable | low — auto-admit on machine provenance |
| **Correlation** | "the spike starts at the 14:02 deploy" | mild steering | medium |
| **Causal claim** | "the origin rollback caused it" | steers everyone's search | high |
| **Directive** | "roll back release 4.2" | changes the world | highest — and still goes through the 007/009 approval gate |

A flat threshold either drowns the room in ceremony over trivia, or lets a causal claim in on one
nod. Tiering fixes both. Note the bottom row: admission is **not** a substitute for the approval
gate. A directive can be admitted as *worth considering* and still require human approval to
execute. Two different gates; do not merge them.

## Policy is pluggable per engagement kind

Same machinery, different constants — this is where "as abstract as possible" pays off:

- **Incident** — speed matters (MTTR). Low bar for observations, auto-admit verifiable telemetry,
  short decay. Being slightly wrong fast beats being right after the outage ends.
- **Feature** — deliberation matters. Higher corroboration, cross-persona requirement (a design
  claim wants agreement from product *and* implementation), no decay.
- **Security** — asymmetric. Admitting a false finding is cheap; *missing* a true one is not. Bias
  toward admission with a prominent unverified marker.

One `AdmissionPolicy` interface, one decision function, per-kind constants. A new engagement kind
is a config entry, not a code change.

## Invariants that must hold

1. **Agents alone can never admit.** Mirrors 029's rule that agents alone cannot quarantine. Both
   directions must resist an agent quorum outvoting the humans in the room.
2. **A human override always wins**, in and out. Already true in 029.
3. **Admission changes visibility only — never instruction.** Admitted context stays *untrusted
   data* to an agent. This is 029's existing rule and the whole prompt-injection boundary.
4. **Staged is never silently lost.** Rejection is not deletion; it stays visible to its author
   with its `shortfall`.
5. **The decision is a projection**, replayable from the timeline. No hidden mutable score.
6. **Admission ≠ approval.** Entering shared context never authorizes an action.

## Worked example

> An agent posts: *"origin rollback at 14:02 caused the 5xx spike."*
>
> Class: **causal** → high bar. Provenance: `hypothesis` (weak). Corroboration: one agent
> (insufficient — invariant 1). Reproducibility: none attached.
> → **not admitted.** `shortfall`: *"attach the deploy-timeline descriptor, or get one human
> corroboration."*
>
> The agent attaches a data descriptor that re-resolves the deploy timeline against the source.
> Reproducibility now dominates; a human on-call concurs.
> → **admitted, confidence 0.82**, contributions listed. It now enters every lens that selects
> it, and every agent's context.
>
> Meanwhile the *unpromoted* version never reached anyone else's context window — which is the
> entire point, and what a quarantine-after-the-fact model cannot deliver.

## Open questions (in addition to the five above)

6. **Is confidence a number or a lattice?** A single 0..1 invites false precision and
   averaging away a contradiction. An ordered set (`unverified < corroborated < reproduced`) may
   be more honest and easier to explain. Leaning lattice; needs a decision.
7. **Who sets per-kind policy?** Product default, per-tenant admin override, or per-engagement?
   Tenant-level is the likely answer, but it is an admin surface with real blast radius.
8. **What happens to staged context when the engagement closes?** It never earned admission —
   does it enter the postmortem? Argument for: near-misses are exactly what postmortems should
   capture. Argument against: it is unvetted by construction.
