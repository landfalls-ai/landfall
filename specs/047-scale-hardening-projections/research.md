# Research: Scale Hardening — Rolled-Up Projections (feature 047)

Evidence behind the plan's Constitution Check, and the alternatives that were rejected. Every decision
below was made against code read in this repository, not from general practice.

---

## 1. Buy vs build — is there OSS to adopt here? (Principle I)

**Question**: read-model projection maintenance and keyset pagination are both well-trodden. Is there a
component to adopt instead of writing this?

**Evaluated**:

| Option | Verdict | Why |
| --- | --- | --- |
| **A dedicated event-store product** (EventStoreDB, Marten, Axon) with built-in projections | **Rejected** | The incident event store is Landfall's *differentiated core* (constitution I names "the event-sourced incident backbone" explicitly as build-not-buy). It already exists, in Postgres, with RLS tenant isolation, optimistic concurrency and a transactional outbox. Swapping it for a product to obtain projection support would replace a working core with a new operational dependency, lose RLS-enforced tenancy, and be an order of magnitude more change than the feature. |
| **A CQRS/projection framework layer** (`@nestjs/cqrs` sagas + `ProjectionBase`) | **Adopted where it fits; not used as the mechanism** | `@nestjs/cqrs` is already a dependency and `libs/events/src/projection-base.ts` already defines the async projection base class. It is the right tool for a projection fed off the bus — and §2 explains why this projection is deliberately not fed off the bus. No new abstraction is introduced in its place: the refresh is a few lines inside the transaction that already refolds. |
| **A materialized view** maintained by Postgres | **Rejected** | The rollup needs the resolved-status classification, the acknowledgement rule and the metrics-exclusion rule, all of which live in tested TypeScript in `libs/org-metrics`. A materialized view would re-express them in SQL — a second implementation of the same rules, in a language where they cannot be unit-tested, that must be kept in step forever. `REFRESH MATERIALIZED VIEW` is also a full recompute, which is the cost this feature exists to remove. |
| **A Postgres trigger** writing the rollup on insert into `timeline_events` | **Rejected** | Same duplicate-logic objection, plus it moves domain rules into the database where the application cannot see them, and it fires outside the application's tenant-context wrapper. |
| **Prisma pagination helpers** (`cursor` / `skip` / `take`) | **Adopted** | Prisma's native `cursor`+`take` is keyset pagination over an indexed column. Used as-is. `skip`-based offset paging is explicitly *not* used (§4). |
| **A pagination envelope library** (`nestjs-paginate` and similar) | **Rejected** | Brings a query-parameter DSL, filtering and sorting the product does not want on this endpoint, and an opinionated response envelope. The whole requirement is two parameters and one field; adopting a library here would be more surface than it removes. |

**Conclusion**: nothing infra-shaped is hand-rolled. Persistence is Prisma + Postgres, isolation is the
existing `withTenant` RLS wrapper, pagination is Prisma's own cursor support, aggregation is the existing
`libs/org-metrics` pure functions. The only genuinely new artifact is one derived table and the code that
folds into it — which is application domain logic, exactly what Principle I says to build.

---

## 2. Synchronous in-transaction refresh vs asynchronous bus projection

The textbook answer is asynchronous: append → outbox → NATS → projection handler. The repository has all
three pieces (`OutboxService`, `NatsEventBus`, `ProjectionBase`). It was still rejected, for three
reasons read off the current code:

1. **The fold is already happening, synchronously, in that transaction.** `IncidentsService.appendInternal`
   calls `refreshReadModel`, which loads the incident's full timeline and refolds it to update
   `incidents.title/status/severity` — inside the same transaction as the event insert. Computing the
   metrics rollup from **those same already-loaded rows** costs one extra `INSERT … ON CONFLICT` and zero
   extra reads. An asynchronous projection would re-read the timeline in a second process to compute
   something the write path had in hand.
2. **Read-your-writes matters on this surface.** A human resolves an incident in the war room and looks at
   the dashboard. Today the number is exact the instant the append returns. An eventual projection would
   make "resolved but MTTR hasn't moved yet" a normal, unexplainable state, and would tie the dashboard's
   correctness to outbox-relay health — a new failure mode for a number that currently has none.
3. **At-least-once delivery demands idempotent handlers.** A refresh that recomputes from the full
   timeline *is* idempotent, so the asynchronous path would need the same fold anyway. The asynchrony
   buys latency isolation the write path does not need, and costs a consistency guarantee it currently
   has.

**Recorded honestly**: this makes the append transaction do one more write. Appends are already the
platform's hot write path and already do a full refold; one narrow upsert against a primary key is not
what will limit them. If the append path is ever made incremental (the named follow-up), the projection
refresh becomes incremental with it, because it is fed by the same fold.

---

## 3. Per-incident rollup vs a single per-organization counter row

A single row per organization holding `totalIncidents`, `openIncidents`, sums and counts for the means,
and JSON buckets for severity/status would make the read O(1). Rejected:

- **Mutable buckets require delta arithmetic.** An incident's severity and status change repeatedly over
  its life; each change must decrement the old bucket and increment the new one. Getting one delta wrong
  produces a number that is quietly, permanently wrong and cannot be detected without the full recompute
  the design was meant to avoid.
- **Exclusion can flip.** A `demo.marked` or `selfmon.marked` event can arrive after other events, which
  must retroactively remove the incident's whole contribution — every count, both means, both buckets.
- **It creates a per-tenant write hotspot.** Every append in the organization would update one row,
  serialising appends across *all* incidents in the tenant. That is a scale regression introduced by a
  scale-hardening change.
- **The ratio that matters is preserved without it.** Read cost becomes a function of incident count (one
  row per real outage — tens to thousands) instead of event count (one row per chat message, presence
  heartbeat, finding, vote and voice segment). That is precisely the growth curve the issue names.

---

## 4. Cursor design — why `number` descending, and why not offset

- **`Incident.number` is already `@@unique([tenantId, number])`** (feature 031, migration `0010`),
  allocated by a row-locked increment on the organization at creation. It is immutable, monotonic per
  tenant, index-backed, and a **total order** — exactly what a keyset cursor needs.
- **The current `orderBy: { createdAt: 'desc' }` is not a total order.** Two incidents created in the same
  millisecond tie, and under a tie Postgres may return them in either order between two queries. Building
  a cursor on it would produce a paging bug that appears only under load, which is the worst kind. Moving
  to `number desc` closes it before anything depends on it, and the two orderings agree in practice
  because the number is allocated at creation. (Feature 019c's demo seeding creates incidents with
  ordinary `created_at` defaults, so it does not perturb the correspondence.)
- **Offset pagination (`skip`) was rejected**: it re-scans and discards rows, so deep pages get *more*
  expensive — the opposite of the goal — and it skips or repeats records whenever a row is inserted ahead
  of the current offset, which is routine here since new incidents always sort to the head.
- **Opaque cursor**: base64url of a small versioned string. Opaque because a client that discovers the
  cursor is "a number" will start doing arithmetic on it, and the version prefix means the encoding can
  change later without a client change. It carries no UUID, consistent with the feature 024/031 rule that
  raw identifiers are never shown.
- **Cross-tenant**: the cursor encodes a *position*, not a reference. Every query filters by the caller's
  tenant under RLS, so presenting another tenant's cursor pages the caller's own incidents from that
  numeric position and reveals nothing. Asserted by a test rather than argued.

---

## 5. Proving "no timeline reads" deterministically

The issue asks for "a benchmark showing constant-ish read cost as event count grows". Wall-clock
benchmarks are flaky in CI and prove a correlation, not the claim. The claim is structural: *the metrics
read does not read the event table*. Three ways to assert it were considered:

| Approach | Verdict |
| --- | --- |
| Time the read at 50 vs 500 events per incident, assert the ratio | **Informational only.** Recorded in quickstart as measured numbers; never a gating assertion — CI timing noise on a shared runner regularly exceeds the effect being measured. |
| `REVOKE SELECT ON timeline_events` for the duration of the read | **Rejected.** Postgres exempts superusers from privilege checks in the relevant path, and both the dev database URL and the Testcontainers fixture connect as a superuser (`specs/OPEN-WORK.md`, feature 042 research D16.4). The revoke would silently pass whether or not the code reads the table — an assertion that cannot fail is worse than none. |
| **Rename the table away for the duration of the read** | **Adopted.** `ALTER TABLE timeline_events RENAME TO …` is not subject to superuser exemption: any query naming the table fails outright. The metrics read is run while the table is renamed and must still return the correct numbers; the table is renamed back afterwards. Deterministic, no production code change, and it fails loudly the moment someone reintroduces a timeline read on that path. Foreign keys and RLS policies follow the table across a rename, so the fixture is restorable. |

The same technique cannot be used for the paginated listing, which legitimately reads only `incidents` —
there the bound is asserted directly on the returned row count.

---

## 6. Backfill strategy for pre-existing incidents

- **In-migration SQL backfill — rejected.** The fold encodes the resolved-status set, the acknowledgement
  rule ("first status change off open that is not itself resolved"), the earliest-event fallback for a
  missing `incident.opened`, and the metrics-exclusion predicate. Re-expressing all of that in a
  migration is a second implementation of tested logic, in SQL, that then has to be maintained in step.
- **A one-shot backfill script — rejected as the primary path.** It requires an operator to run it, at the
  right moment, on every environment, and a tenant created between deploy and script run is missed.
- **Lazy fold-on-read, persisted — adopted.** The metrics read already enumerates the tenant's incidents;
  incidents with no projection row are folded, persisted, and included. After the first read the set
  difference is empty forever, because the only writer of timeline events maintains the row in its own
  transaction. Cost: the first metrics read per tenant after deploy is as expensive as every metrics read
  is today — bounded, once, and self-healing. An explicit rebuild entrypoint exists for repair and for
  the rebuild-equivalence test; it is not required for correctness.

---

## 7. Where the aggregation arithmetic lives

`computeOrgMetrics(timelines)` today does two distinct jobs: fold each timeline into per-incident metrics,
then aggregate those into org metrics. Splitting it into `computeIncidentMetrics` (already public) and a
new `rollupOrgMetrics(rows)` — with `computeOrgMetrics` redefined as the composition of the two — gives
**one** definition of the aggregation arithmetic, shared by the fold path and the projection path. That
composition is what makes SC-005's "identical numbers" a structural property rather than a test that two
implementations happen to agree, and it is why the existing `libs/org-metrics` unit tests must pass
**unmodified** (SC-010): if they do, the arithmetic was extracted, not rewritten.

Rounding is the specific hazard SQL aggregation would have introduced: the mean is `Math.round` of an
integer-millisecond average, and `round(avg(...))` in Postgres uses banker's-rounding-free numeric
rounding on a `numeric` average — the two disagree on exact halves. Keeping the arithmetic in one place
removes the question.

---

## 8. Response-shape change on the listing

`GET /o/:slug/incidents` returns a bare `IncidentView[]` today. Consumers, verified by search across the
repository:

- `apps/web/src/api/incidents.ts` → `listIncidents()` → the org dashboard's Incidents tab. **The only
  consumer.**
- The manager connector and mobile MCP gateway use `McpIncidentReader`, which queries `incidents`
  directly with its own `LOOKUP_LIMIT` bound — it does not call this endpoint.
- The edge bridge / `landfall` CLI read incident **timelines** (`/events`), not the listing.
- `MultiSourceService.similar()` queries `incidents` directly with `take: 200` — already bounded, not this
  endpoint.

A conditional shape ("array when no query parameters, envelope otherwise") was rejected: it is
indistinguishable from a bug at the call site, and with a single first-party client deployed from the
same commit there is nothing to be compatible with.

---

## 9. Migration numbering

`0022_integration_connections` (feature 046) is the current head. This feature takes **`0023`**. Feature
046 is a concurrent lane; if it lands a further migration first, renumber before merge — the same
collision feature 041 hit and recorded (its `0013` → `0017` renumber).
