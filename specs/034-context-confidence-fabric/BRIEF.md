# 034 — Context-confidence fabric (BRIEF, pre-spec seed)

Status: **research complete, spec not yet written.** Needs `/speckit.clarify` on the five
open questions at the bottom before a spec is worth writing.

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
