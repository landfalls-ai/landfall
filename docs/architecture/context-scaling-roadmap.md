# Scaling the context lake: CXI now, robustness on a trigger

Date: 2026-08-15. Synthesis of `context-sharing-architecture.md` (the context-frame correctness plan) and `context-sharing-interface.md` (the CSI-style CXI driver abstraction), answering: how do we keep the option to become Tacnode-robust without paying for it today, and what, concretely, is different between Tacnode and us?

## 1. The one-sentence answer

Build the **CXI abstraction now** — it costs almost nothing extra, because the "reference driver" it requires is the same `ContextStore` port the context-frame plan's Phase 1 already needs. Do **not** build Tacnode-grade robustness now — current volume doesn't need it and buying or building it early is exactly the premature infra investment Principle I warns against. What you get for free by sequencing it this way: switching later, to Tacnode or to a self-hosted engine that mimics Tacnode's properties, becomes a **driver swap plus a conformance run**, not an application rewrite — provided the port stays honest (drivers get mechanism, never policy).

## 2. Why the timing split is safe, not a compromise

The three plans line up as one track, not three:

| Plan | What it buys | Cost |
|---|---|---|
| Context frame (artifact 1) | Correctness and signal-to-noise today: presence off the log, a real brief, ranked delivery, honest vetting wording | Days to weeks, no new infra |
| CXI (artifact 2) | A seam between core-api and storage, shaped like CSI: `ContextClass`/`ContextClaim`/`ContextSpace`, six driver services, capability negotiation, conformance suite | Roughly the cost of writing Phase 1 through a port instead of a direct call — CXI-1 is a refactor of work you're doing anyway |
| This plan | The decision rule for *when* to spend on a more robust backend, and what "more robust" concretely means for Landfall | Zero infra cost; a documented trigger list |

The reason this is safe rather than a deferred risk: CXI's whole design point (section 5 of artifact 2) is that policy, projections, identity, and tenancy semantics live in core-api and never in a driver. As long as that boundary holds, the `postgres` driver can be hardened internally, or replaced outright, with zero change to `ContextService`, the context-frame projection, the MCP surface, or the harness. The abstraction is what makes "not now" a real option instead of technical debt — the opposite of premature optimization is not "ignore scaling," it's "make the switch cheap and defer paying for it."

## 3. What "mimic Tacnode on our own infrastructure" actually means

Tacnode's pitch rests on three pillars — shared (one committed snapshot), live (sub-second ingest-to-query), semantic (SQL + vector + features in one engine) — over three memory layers: episodic (immutable), semantic (learned), state (live "now"). Mapped against what Landfall already has:

- **Episodic, versioned by construction.** Tacnode markets "all state is versioned over time as part of the core system — not reconstructed from logs or replay pipelines" as a differentiator. Landfall's timeline **already is this** — an append-only, seq-ordered event log is exactly "versioned by construction." The gap isn't the log; it's that nothing today exposes a single `version`/`asOfSeq`/`freshness_ms` snapshot contract on top of it. That's the `ContextFrame` from artifact 1's Phase 1 — cheap, already planned, no new storage engine required.
- **State, kept ephemeral.** Already the plan: presence moves to Redis with TTL (context-frame §5.2), never durable. This is the "live, mutable, right now" layer Tacnode's posts describe.
- **Semantic.** pgvector has been enabled since migration 0007 and has zero consumers. Lighting it up (context-frame Phase 2) gets most of Tacnode's "semantic" pillar inside the Postgres already running, no new engine.
- **Shared committed snapshot at scale.** This is the one pillar that is genuinely hard, and it's a **storage-engine** property, not an application one: it needs compute scaling independently of storage so concurrent writers and readers don't contend on one primary. Landfall doesn't need this yet (single-region, thousands of events per incident, one Postgres). If it ever does, the honest move is **not** to write a distributed storage engine from scratch — that's a multi-year project and an explicit non-goal — it's to point the same `postgres`-family driver at a storage-separated Postgres (Aurora, Neon, CockroachDB, or eventually a purpose-built `landfall-lake` service) that Postgres wire-compatible. Because the interface only ever asked for `Append`/`Read`/`Head`, the swap is invisible above the driver.

So "build our own Tacnode" mostly collapses to: (1) formalize the version/freshness contract we're already building, (2) turn on pgvector, (3) if and when scale demands it, swap the storage layer *underneath* the same driver contract — never a new engine written from zero, and never a change to core-api.

## 4. Tacnode vs. Landfall: the actual differences

| Dimension | Tacnode | Landfall today | Landfall target (CXI + hardened `postgres`-family driver) |
|---|---|---|---|
| Compute/storage | Separated by design; independent scaling | Coupled (one Postgres instance backs app + data) | Swappable under the same driver: vanilla Postgres now, storage-separated Postgres later, with zero core-api change |
| Consistency | "A single consistency model, so concurrent evaluations always see the same committed snapshot" | Postgres transactional consistency, but `EdgeService.append()` reads the whole log to pick `seq` — an application-level race, not a storage one | `version`/`asOfSeq` snapshot contract at the `ContextFrame`, backend-independent |
| Freshness | Sub-second ingest-to-query, stamped per query (example: "4ms \| Data freshness: 23ms") | Not measured or surfaced anywhere | `freshness_ms` in the CXI contract and the frame, by design |
| Versioning / time travel | "Versioned over time as part of the core system," native as-of queries | Event-sourced timeline is already append-only and ordered — the same property, just not exposed as a snapshot API | `TIME_TRAVEL` as a declared CXI capability once wanted; the timeline already qualifies |
| Semantic search | Native pgvector-syntax vector search + SQL + features, one engine | pgvector enabled since migration 0007, unused; CLI does substring match | `Semantic.Search` over pgvector, ranked, seq-linked (context-frame Phase 2) |
| Multi-tenancy / isolation | Tiered: Commercial/Business Critical = logical "workload isolation"; Enterprise = BYOC, "physical separation from other tenants" in the customer's own cloud | RLS under a least-privilege `landfall_app` role, one shared database, one environment | Same RLS by default; a `regulated-eu`/physically-isolated `ContextClass` is possible later as a driver or parameter, without a new vendor |
| Deployment | Hosted SaaS by default ($2-3/hr credit pricing + per-GB storage tiers); Enterprise is BYOC, contact sales | Single-region EC2/Fly, cost-capped (~$200 budget infra, spec 035) | Unchanged near-term; storage-separation only if a trigger below fires |
| Target workload | Cross-system decision-time analytics and feature serving at high concurrent write/query volume (sub-50ms fraud detection) | A war room: thousands of events per incident, a handful of concurrent investigators | Same workload shape; CXI doesn't presume Tacnode's volume regime |
| Vendor maturity / risk | Recently out of stealth — a young, VC-stage company; adopting it today means taking on that risk directly in the data path | N/A — no external dependency | Risk deferred: Tacnode (or anyone else) becomes an optional driver evaluated later against real need, never a day-one dependency |
| API surface | Postgres wire-compatible (psql, any ORM) + pgvector syntax | Internal REST + hand-rolled MCP tools | CXI's gRPC contract; Postgres wire-compatibility is a driver-internal detail, not exposed |

The net read: Tacnode is solving a **harder, different-shaped problem** (many concurrent decision-time workloads hitting shared state at high volume, across an organization) than a war room currently is. Its most marketed property — "versioned by construction" — is something Landfall's event sourcing already has in kind; what Landfall is missing is exposing that as a snapshot contract, which is a projection, not a new database.

## 5. Decision triggers — what would actually justify spending on more robustness

Stay on the `postgres` driver, refactored behind CXI, until one of these is real and measured, not anticipated:

- Sustained event-append rate saturating a single Postgres writer (a real number, not a guess — instrument `Log.Append` p99 first).
- A genuine multi-region requirement (a customer or SLA that needs sub-second freshness across regions, not just across replicas).
- A customer compliance requirement for physically isolated storage — the same shape as Tacnode's own Enterprise/BYOC tier, which would point at a `ContextClass` with a different driver, not a platform-wide migration.
- The frame's read-side p99 missing an agreed SLO under real concurrent-investigator load (measure after context-frame Phase 1 ships; today there is no SLO to miss).
- A second product wanting to reuse the context store outside Landfall's own deployment footprint (the strongest argument for standing up a real `landfall-lake` driver, since it forces the interface to be genuinely reusable).

None of these are true today. All of them are cheap to detect if `Head`/`freshness_ms`/append latency are instrumented from the start, which costs nothing extra since they're already part of the CXI contract.

## 6. Recommendation

Sequence unchanged: ship context-frame Phase 0 and Phase 1, but build Phase 1's storage access as the `ContextStore`/CXI port from day one rather than a direct call — that is the entire "build robustness-readiness now" ask, and it is not extra work, it's the same work done through a seam. Do not adopt Tacnode, and do not start building a distributed storage engine. Instrument freshness and append latency from day one so the triggers in section 5 are observed facts, not guesses, and revisit this document when one of them fires — at that point the choice is a driver evaluation (Tacnode vs. a storage-separated Postgres vs. staying put), not an architecture change.
