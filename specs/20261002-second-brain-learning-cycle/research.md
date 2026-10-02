# Research: second brain learning cycle

Gathered 2026-10-02 by three parallel research passes. Web claims were read on the cited page unless
marked. The code map was read from `dev` at `ee3b76bb`; its three most consequential claims (the cap
of three, the bypassed merge path, no memory for Edge and CLI agents) were re-checked by hand.

## A. How a second brain stays alive

- CODE and PARA: capture, organize by actionability, distill, express; "add value to a note every time
  you touch it". https://fortelabs.com/blog/basboverview/ · https://fortelabs.com/blog/para/
- Progressive summarization, done when a note is touched.
  https://fortelabs.com/blog/progressive-summarization-a-practical-technique-for-designing-discoverable-notes/
- Zettelkasten: one thought per note, links state why. https://zettelkasten.de/introduction/
- Collector's fallacy: "kept isn't read". https://zettelkasten.de/posts/collectors-fallacy/
- Evergreen notes; maintenance approximates spaced repetition.
  https://notes.andymatuschak.org/Evergreen_notes ·
  https://notes.andymatuschak.org/Evergreen_note_maintenance_approximates_spaced_repetition
- Digital gardens: seedling, budding, evergreen; planted and last tended dates.
  https://maggieappleton.com/garden-history
- SECI spiral. https://en.wikipedia.org/wiki/SECI_model_of_knowledge_dimensions
- Double-loop learning (via Wikipedia; the HBR page showed only the intro).
  https://en.wikipedia.org/wiki/Double-loop_learning
- APQC knowledge flow (search excerpt only; the site returned 403).
  https://www.apqc.org/resource-library/resource-listing/apqcs-knowledge-flow-process-framework
- KCS v6: Solve loop and Evolve loop; "reuse is review", "flag it or fix it"; states WIP, Not
  Validated, Validated, Archived; health by reuse rate and reuse accuracy; weed, do not purge by age.
  https://library.serviceinnovation.org/KCS/KCS_v6/KCS_v6_Practices_Guide/030/025 · `/030/030` ·
  `/030/040/010/030` · `/030/040/010/065` · `/030/040/010/042` · `/030/040/010/044`

## B. Agent memory life cycle

- Generative Agents: recency, importance, relevance; reflection cites evidence.
  https://ar5iv.labs.arxiv.org/html/2304.03442
- Zep/Graphiti: temporal edges, contradiction invalidates with a timestamp, facts trace to episodes.
  https://arxiv.org/html/2501.13956
- LangMem: semantic, episodic, procedural; hot-path and background formation.
  https://langchain-ai.github.io/langmem/concepts/conceptual_guide/
- mem0 (abstract confirmed; per-fact operations from a search excerpt). https://arxiv.org/abs/2504.19413
- A-MEM. https://arxiv.org/abs/2502.12110 · MemoryBank forgetting. https://arxiv.org/abs/2305.10250
- Letta sleep-time consolidation with a reviewer. https://docs.letta.com/guides/agents/architectures/sleeptime
- Consolidation can keep a claim and lose its source constraints. https://arxiv.org/abs/2608.01679
- LongMemEval: knowledge updates, temporal reasoning, abstention. https://arxiv.org/abs/2410.10813

## C. Interfaces and products

- A graph view helps only with a linking method, filters and orphan spotting.
  https://www.arthurperret.fr/blog/2022-02-13-what-is-the-point-of-a-graph-view.html
- Glean edges carry timestamps, confidence, provenance. https://www.glean.com/blog/knowledge-graph-agentic-engine
- Guru and Notion: verification with an owner that expires; a review queue.
  https://www.getguru.com/features/verification · https://www.notion.com/help/wikis-and-verified-pages
- incident.io: post-incident flow and follow-ups; AI SRE memories re-run nightly, rewritten or forgotten.
  https://docs.incident.io/post-incident/follow-ups ·
  https://incident.io/blog/building-investigations-what-it-takes-to-build-an-ai-sre
- Datadog Bits memories from feedback, staleness review is manual.
  https://docs.datadoghq.com/bits_ai/bits_investigation/improve_accuracy/
- Cleric: reinforcement and expiry by outcome. https://cleric.ai/blog/why-your-ai-sre-needs-memory
- Traversal, Resolve, PagerDuty/Jeli, Rootly, FireHydrant: see the plan page's source list.
- Our inference: none of these pages show human-visible maturity, validation by reuse, supersession
  history or a readable cross-incident consolidation.

## D. Learning from incidents

- Google SRE postmortem culture and workbook; action items need owner, priority, verifiable end state.
  https://sre.google/sre-book/postmortem-culture/ · https://sre.google/workbook/postmortem-culture/
- AWS Correction of Error. https://aws.amazon.com/blogs/mt/why-you-should-develop-a-correction-of-error-coe
- Howie guide: narrative, two to five themes, actions last. https://howie-guide.pagerduty.com/report/
- Etsy debriefing guide. https://extfiles.etsy.com/DebriefingFacilitationGuide.pdf
- US Army TC 25-20 After Action Review (intended, actual, sustain, improve).
- PagerDuty: no single root cause. https://postmortems.pagerduty.com/how_to_write/writing/
- Follow-through: open P1 actions age like P3.
  https://www.usenix.org/system/files/login/articles/login_spring17_09_lunney.pdf
- Learning is lost in planning and evaluation.
  https://publications.tno.nl/publication/34612238/mlSFSa/drupsteen-2014-improving.pdf
- VOID: MTTR misleads on skewed data. https://www.infoq.com/articles/incident-metrics-void/
- Unverified and not used: "under 40% of action items completed", "35 to 50% repeat rate".

## E. Resilience, architecture, continuity

- Resilience Analysis Grid, four potentials, a profile and never one score (secondary).
  https://resilienceroundup.com/issues/measuring-system-resilience-with-the-resilience-analysis-grid/
- Safety-II. https://www.era.europa.eu/system/files/2022-10/From%20Safety-I%20to%20Safety-II%20White%20Paper.pdf
- Woods: graceful extensibility, brittleness at the boundary (secondary).
- CAST (secondary). · Cook. https://how.complexsystems.fail/
- AWS Well-Architected REL12-BP02, OPS11, Operational Readiness Review; Google PRR; error budget
  policy; Principles of Chaos; AWS game days; DORA metrics (links on the plan page).
- ISO 22301 (public 2019 draft): BIA, RTO, exercising, clause 10. https://dri.ca/docs/ISO_DIS_22301_(E).pdf
- NIST SP 800-34 and CSF 2.0 (ID.IM-03, ID.IM-04, RC.RP-06).
- EU DORA Article 13. https://www.digital-operational-resilience-act.com/Article_13.html
- UK impact tolerances and lessons learned. Bank of England SS1/21; FCA SYSC 15A.5.

## F. Code map (dev at ee3b76bb)

- Model: `OrgMemoryEvent` (append-only), `OrgMemoryEntry` projection (subjectType service, dependency,
  alert_pattern, vendor, runbook, other; confidence established or unconfirmed; status active,
  conflicted, downgraded, deleted; `sourceIncidentIds`, `embedding`, `expiresAt`), `OrgMemoryCitation`,
  `MemoryProposalDecision`. Schema at `libs/persistence/prisma/schema.prisma:1383-1599`.
- Proposals are timeline events `memory.proposed` and `memory.proposal.decided`
  (`libs/contracts/src/dto/room-events.ts:177-205`).
- Write path: `org-memory-extraction.service.ts` reacts to a status change into resolved, reads claims
  admitted at close, no model, title is the statement cut to 80 characters, `slice(0, 3)` at :291.
  `memory-proposal.service.ts:184` calls `createManual`, which bypasses `applyWrite`
  (`postgres-memory-store.ts:401`). `agent.finding.durable` has a schema and no emitter.
- Read path: Beacon tool `query_org_memory` (required by the system prompt; auto-called from
  `raise_hypothesis`), `OrgMemoryReadService.findRelevant(limit 5)`, RRF over tag overlap and pgvector.
  Citations written only at `diagnosis.service.ts:780`. Hosted manager MCP has memory tools. Edge
  `get_brief` and the Go CLI have none.
- Downgrade service needs `sourceClaimRef`; accepted proposals have none.
- Postmortem: `libs/scribe/src/postmortem.ts`, a deterministic fold, computed on demand, no action
  items or lessons; saved event holds only the summary.
- Cross-incident: `similar()` is title keyword overlap; `libs/org-metrics` has totals, MTTA, MTTR by
  severity and status; alert dedup only against open incidents.
- Catalog: `ArchitectureElement` (service, component, data_store, external_dependency) with
  `depends_on` only; no owner, tier, RTO or RPO. `SloDefinition` is tied to a query, not a service.
  `EntityRef` kinds in `libs/contracts/src/entity.ts:12`.
- Reusable: `ScheduledJob` registry; the resolution reactor's started and completed marker pattern;
  single-turn structured model calls through `loadDiagnosisEngine` (`extractArchitecture`);
  `RemediationState` with `applied-externally`.
