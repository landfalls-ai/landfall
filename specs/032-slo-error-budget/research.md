# Phase 0 Research: SLO & Error-Budget Engine

## Decision: Scheduled evaluator tick via `@nestjs/schedule` (adopt, don't build)

**Decision**: Use `@nestjs/schedule` (`@Cron`/`@Interval`) to drive the periodic burn-rate evaluation,
rather than a hand-rolled `setInterval`/timer service or a new external job-queue dependency.

**Rationale**: Constitution Principle VI directs using Nest's own building blocks over reinventing
them; `@nestjs/schedule` is the first-party, already-in-the-Nest-ecosystem answer to "run this on a
tick" and needs no new infrastructure (no new queue, no new broker) — it runs in-process on whichever
instance(s) are up. Because the evaluator is stateless and idempotent (each tick recomputes the
current answer fresh from the SLO definition + live signal data — see data-model.md), running it on
every instance without coordination is correct, not just tolerable: a duplicate concurrent tick simply
recomputes the same result. This avoids needing a distributed lock / leader-election dependency for
this slice.

**Alternatives considered**:
- **A dedicated worker/queue (e.g. BullMQ/Temporal)** — rejected for this slice: no other part of the
  platform runs background jobs this way yet, and the evaluation is cheap/idempotent enough that a
  simple in-process cron is sufficient. If a future slice needs true exactly-once side effects (e.g.
  Slice C's auto-triage), that decision should be revisited on its own terms — a Temporal adoption for
  reliable side-effecting workflows is already the platform's stated CNCF-preferred candidate for that
  shape of problem (constitution §14.4 mapping), but is not warranted for a pure read-compute-cache.
- **Hand-rolled interval timer in a plain service** — rejected: exactly the "reinventing a Nest
  building block" Principle VI warns against, with no offsetting benefit.

## Decision: Multi-window burn-rate method — Google SRE fast/slow pairing

**Decision**: Fast window = 1h long / 5m short; slow window = 6h long / 30m short — the standard
"multi-window, multi-burn-rate" alerting method from the Google SRE workbook, as named explicitly in
the source GitHub issue (#107).

**Rationale**: This is a well-established, previously-battle-tested method for distinguishing a brief
spike from a sustained mild elevation without hand-tuning bespoke thresholds; the issue names it
directly and no other pairing was specified, so adopting the reference implementation's defaults is
the lowest-risk choice (recorded in spec.md Assumptions; not a `[NEEDS CLARIFICATION]` fork because a
correct industry-standard default exists).

**Alternatives considered**: A single fixed window (rejected — cannot distinguish fast vs. slow burn,
directly contradicts spec Acceptance Scenario US2#1/#2's requirement); a fully configurable arbitrary
N-window scheme (rejected as over-engineering for this slice — nothing in the spec calls for
per-org-configurable windows; can be added later without a breaking change to `libs/slo`'s pure
function signature).

## Decision: Good/bad event mapping lives on the SLO Definition, not a new normalization layer

**Decision**: An SLO Definition stores an explicit field-path reference into its target signal
operation's RAW response shape (the total-count and bad-count fields), supplied at definition time.
The burn-rate evaluator/calculator never attempts to infer success/failure from an arbitrary provider
payload.

**Rationale**: Feature 002/013 deliberately do NOT normalize provider data — a plugin returns the raw
native response verbatim (see `libs/signals/src/model/raw.ts`); introducing an SLI-shape normalizer
here would silently reintroduce exactly the cross-provider normalization the platform rejected
elsewhere. Pushing the good/bad mapping onto the SLO Definition keeps `libs/slo`'s calculator
provider-agnostic (it only ever sees `{ good, total }` per sample window) and keeps the raw-data
principle intact. Recorded as a self-answered Clarification in spec.md.

**Alternatives considered**: A generic expression/query mini-language evaluated against the raw
payload (rejected as premature complexity — no current signal shape requires it, and it would be new
attack surface for expression evaluation); provider-specific SLI adapters (rejected — reintroduces
per-provider normalization the platform already rejected in 002 US2).

## Decision: Burn-Rate Result is ephemeral (latest-only), not event-sourced

See spec.md Clarifications for the full rationale (duplicated here for research traceability): a
scheduled evaluator firing on every tick for every SLO would generate unbounded event volume with no
current read value, since nothing downstream consumes evaluation *history* in this slice. The SLO
**Definition** remains fully event-sourced/audited (via the existing global `AuditInterceptor`,
Principle IV); only the frequently-recomputed derived number is excluded from the immutable log. This
mirrors how `libs/org-metrics` treats MTTR/MTTA — a pure fold recomputed on read, not itself persisted
as new events.

## Buy-vs-build evidence summary (Constitution Principle I)

| Capability | Adopted / Reused | Why not build new |
|---|---|---|
| Scheduled tick | `@nestjs/schedule` | First-party Nest building block; no new infra |
| Signal reads | Existing `libs/signals` `PluginRegistry` (002/013) | Already the platform's only sanctioned credentialed read path |
| Tenant isolation | Existing Postgres RLS pattern (`withTenant`) | Identical mechanism as every other tenant table |
| Audit trail | Existing global `AuditInterceptor` | Already audits every state-changing endpoint by default |
| Widget rendering | Existing `stat`/`chart` widget contracts (003) | Closed, validated contract set — no new contract type needed |
| Burn-rate math | Built (Landfall core) | This IS the platform's differentiated analytical core — explicitly in scope for Principle I's "build only the core" carve-out |
