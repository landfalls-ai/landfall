# Proposal: the company second brain as a learning organism

**Date**: 2026-10-02 | **Status**: proposal for the operator, not yet a spec | **Page**:
`plan-page.html` here, published privately as `https://claude.ai/artifact/Pvu4mamnq8LheXegYNgXqo`
**Inputs**: `research.md` (web research with sources, and a map of the current code)

Operator request (2026-10-02): the second brain should be a learning organism. After every finished
incident there should be a learning cycle that draws conclusions about architecture, stability, the
business continuity plan and the ability to withstand hard incidents, and proposes how to improve the
system. Research best practice for a second brain's life cycle and give a plan.

## Where it stands today

Works: facts enter only from admitted findings and only after a person accepts them; Beacon must
consult memory (hybrid lexical and vector search); each fact keeps its source incident; the mind map
drills from category to thought; an architecture map exists and is searched alongside memory.

Stops it from learning:

1. It stores findings and draws no conclusions. At most three admitted findings are proposed, verbatim
   (`org-memory-extraction.service.ts:291`, `slice(0, 3)`); the rest are dropped silently.
2. Every accepted fact is a new entry. `createManual` deliberately bypasses `applyWrite`
   (`postgres-memory-store.ts:401`), so merge, revise and conflict detection never run. "From N
   incidents" is in practice always one.
3. A fact never changes after acceptance. No review, decay or confirmation by reuse. Downgrade needs
   `sourceClaimRef`, which accepted proposals do not carry.
4. Use is not measured. `OrgMemoryCitation` records that a Beacon query matched, nothing more.
5. Members' own agents cannot read it. Edge `get_brief` carries no memory and the CLI has no memory tool.
6. Nothing is offered when a room opens.
7. Nothing happens after the incident. The postmortem has no lessons or follow-ups, and nothing tracks
   completion.
8. No view across incidents. No recurrence detection, no per-service history; architecture elements
   carry no owner, tier or recovery objective.

## The learning cycle

Three loops, eleven stages. Stage 1 exists; stage 3 exists in a narrow form.

**Learn, after every finished incident**

1. Capture. The timeline, admitted findings, recorded fixes.
2. Distill. A background analyst drafts a learning review: a "how we got here" narrative, contributing
   factors as a set, what went well, time to detect, diagnose and mitigate, and lessons through four
   lenses.
3. Decide. People accept, edit or reject each lesson and recommendation.
4. Link. Each lesson is tied to typed resources and to earlier lessons with a reason: confirms,
   refines, contradicts, replaces.
5. Act. Each recommendation becomes an improvement with owner, priority, kind and a verifiable end state.

**Use, in every later incident**

6. Offer. When a room opens the brain offers what it knows about the affected services, to Beacon and
   to every member's agent.
7. Use is review. Each use records an outcome (helped, did not apply, wrong). Confirmed lessons
   mature; wrong ones go to review.

**Evolve, across incidents**

8. Consolidate. Merge duplicates, surface contradictions, find repeats; a repeated factor becomes a
   pattern.
9. Assess. Resilience profile (respond, monitor, learn, anticipate), continuity scorecard, open
   improvements by age.
10. Question the rules. Patterns propose changes to runbooks, alert rules, organization instructions
    and a readiness checklist for other services.
11. Verify and tend. A review queue, drills in the Demo sandbox, a monthly digest.

**Four lenses**: Architecture (single points of failure, hidden dependencies, coupling). Stability
(detection, alert gaps, change safety, capacity). Continuity (actual recovery and data loss against the
declared objective, dependencies the plan missed, plan used as written). Response (respond, monitor,
learn, anticipate; adaptations; what responders lacked).

**Maturity**: Seedling (one incident), then Growing (confirmed by helpful reuse or a second incident), then
Established (verified by a drill or held in a later incident), then Retired (replaced, dated, readable).

## Build plan

| Phase | Ships | Builds on |
|---|---|---|
| 0 Mend the foundation | Accepted facts go through merge and corroboration and keep their source finding link; no silent cap of three; members' agents can read the brain (brief plus a recall tool, CLI follow-up in its own repo); lessons offered when a room opens; use recorded with an outcome; facts tied to typed resources | `MemoryStore.applyWrite`, `buildMemoryWrites`, `get_brief`, `EntityRef` |
| 1 Learning review | Background analyst on resolve, evidence cited per sentence; review page; accept flow; postmortem gains factors, what went well, lessons, recommendations | the model seam used by `extractArchitecture`, the resolution reactor, `buildPostmortem` |
| 2 Improvements | Improvement items tracked to a verifiable end state, link out to a tracker, age and priority view, fixes suggested and never applied | `RemediationState`, `applied-externally` |
| 3 Living memory | Maturity, review queue, replace with history, nightly consolidation proposals | `OrgMemoryEvent` log, `ScheduledJobRegistry`, `expiresAt` |
| 4 Organization view | Owner, tier and recovery objectives on services; recurrence and patterns; resilience profile; continuity scorecard; readiness questions; digest and yearly summary | `ArchitectureElement`, `libs/org-metrics`, Resources |
| 5 Verify by drill | A lesson becomes a Demo sandbox scenario or game day; a passed drill marks it established | `specs/20261002-124029-practice-rooms` |

Each phase needs its own spec, plan and senior design review. Phases 0 and 1 come first.

## Guardrails

A person accepts every lesson, pattern and rule change. Drafts come from admitted findings and the
timeline, with evidence cited. No root cause field and no total resilience score. Lessons name systems
and conditions, never a person. Suggest and track, never execute (Principle V). Nothing is deleted;
retired lessons keep history and sources. Demo rooms never feed the brain. Tenant isolation as today.

## Measures

Reuse rate and reuse accuracy; time to the first relevant lesson in a new room; repeats per pattern;
open improvements by age and priority; share of established lessons verified by a drill; recovery
against objective per service. Averages such as MTTR are left out on purpose.

## Decisions for the operator

1. A model writes the first draft of the review. Today extraction uses no model by design
   (`libs/org-memory/src/subject.ts` header). Recommended: allow, evidence-cited, human-accepted.
2. Where improvements live. Recommended: a light tracker in Landfall with a link out; sync later.
3. Recovery objectives are declared by people. Recommended: optional fields on the architecture map.
4. Order. Recommended: 0 and 1, then 2, 3, 4, 5; the Demo sandbox proceeds in parallel.
