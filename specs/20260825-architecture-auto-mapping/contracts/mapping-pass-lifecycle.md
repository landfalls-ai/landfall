# Contract: Mapping Pass lifecycle

Governs FR-001, FR-007, FR-013 through FR-017, FR-019.

> **Revision 2026-09-10 (post senior design review)**: the Trigger points, Concurrency, and
> Per-provider budget sections below are substantially rewritten for M2 (wrong lock primitive),
> M3 (no RLS-safe tenant enumeration was named), M4 (a DI-cycle-prone direct call), M5
> (single-connection assumption), M6 (two of three triggers ran the heavy pass inline in the
> wrong process), and S1/S2 (budget primitive and TTL). See `research.md` R13–R17 for the full
> reasoning; only the corrected design is kept below.

## Process boundary (read this first — M6)

`MappingPassService.runOne(tenantId, trigger, mappingPassId?)` — the method that actually calls
`SignalsService.invoke()`, acquires the per-org lock, and writes via `ArchitectureMapWritePort`
— **only ever executes in the background-worker process** (`BACKGROUND_ROLES` including
`'sweeps'`/`'reactors'`). Nothing in core-api's own module graph imports it. Each of the three
triggers reaches it differently, chosen so that guarantee holds structurally rather than by
convention:

| Trigger | Where it originates | How it reaches `runOne()` | Precedent |
|---|---|---|---|
| `scheduled` | A cron tick, already inside background-worker | `MappingPassSweepJob` (`@ScheduledJobProvider()`, `ownedBy: 'sweeps'`, daily) calls `runOne()` **in-process**, per tenant, after enumerating tenants (see below) | `VoiceRetentionService` (research R5) |
| `connection-changed` | An HTTP request to core-api (`IntegrationsService.configureForTenant`) | `configureForTenant` publishes a real `integration.connected` domain event on `EVENT_BUS` (not an outbox write — see research R16 for why direct `publish()` is the deliberate, documented choice here); `ArchitectureModule`'s own `IntegrationConnectedListener` (`onModuleInit` gated on `runsBackgroundRole('reactors')`, ephemeral `bus.subscribe`) calls `runOne()` **in-process** — safe because the listener's code, by construction, only runs inside background-worker | `OrgMemoryExtractionService`/`IncidentResolveRevocationListener`'s reactor shape (research R16) — **not** `GithubRepoMappingService`'s direct call, which has no AWS equivalent and would recreate a DI cycle `IntegrationsModule` doesn't otherwise have (M4) |
| `on-demand` | An HTTP request to core-api (`POST /o/:slug/architecture/mapping-passes`) | The controller creates the `MappingPass` row and outbox-enqueues an `architecture.mapping-pass.requested` event in one `withTenant` transaction (never calls `runOne()` itself); a new `MappingPassConsumerService` (background-worker, `ownedBy: 'reactors'`, durable `bus.subscribeDurable`) dequeues it and calls `runOne()` | `DiagnosisLauncher` → `DiagnosisConsumerService` (research R16) — the one existing precedent for "core-api HTTP request hands off real work to a background-role process" |

`connection-changed` uses an ephemeral (at-most-once) subscription rather than the durable queue
`on-demand` needs, because a dropped `integration.connected` event only costs the org the
same-day freshness SC-006 asks for — the already-required 24-hour scheduled pass is an
unconditional backstop. `on-demand` has no such backstop for a specific admin-requested pass, so
it gets the stronger, acked, redelivery-safe mechanism.

## Trigger points and idempotency

All three eventually call the same `runOne(tenantId, trigger, mappingPassId?)` entry point —
there is exactly one execution path once code reaches background-worker, never three parallel
ones, so a bug fixed in one trigger's behavior is fixed for all three. The `on-demand` consumer's
`mappingPassId` argument lets `runOne()` resume/no-op against an already-created row (checked
first, mirroring `DiagnosisConsumerService`'s `jobSatisfied` check) rather than creating a second
row on a JetStream redelivery.

## Concurrency (Principle III — N-up safety)

- **The registry-level lock is a convenience, not the safety property** (corrected, research R5):
  `ScheduledJobRegistry`'s own `DistributedLock.tryAcquire('job:architecture-mapping-sweep',
  DEFAULT_JOB_LOCK_TTL_MS)` (10 minutes) makes it likely only one replica runs the sweep tick,
  but its cited precedent (`EscalationSweepService`) doesn't rely on a lock for correctness
  either — it relies on idempotent, at-most-once-effect writes. If this lock ever expired
  mid-sweep and a second replica started, no incorrect behavior results (see below) — just some
  redundant enumeration work.
- **The actual mutual-exclusion boundary is a dedicated, per-`(tenantId, provider,
  connectionId)` `DistributedLock`** (`@landfall/kv`, `DISTRIBUTED_LOCK` token — corrected from
  an earlier `pg_advisory_xact_lock` design, M2/research R13): keyed `mapping-pass:<tenantId>`
  (one lock per organization, covering every connection/provider that org's pass touches — not
  split further, since `runOne()` processes one org's connections sequentially within one
  execution), `MAPPING_PASS_LOCK_TTL_MS = 30 minutes` — its own constant, not the registry's
  10-minute default (S2 — sized for a whole pass's realistic worst case: up to 1,000 provider
  calls across both providers, each SDK call bounded by a low-single-digit-seconds timeout even
  with retries, well inside 30 minutes with generous headroom, while still self-healing long
  before the next 24-hour scheduled run if a pass crashes mid-flight). Acquired at the top of
  `runOne()`, released in a `finally`. If a caller (any trigger) finds the lock already held, it
  returns the currently-running pass's id (queried via the tenant's most recent `status:
  'running'` `MappingPass` row) rather than starting a duplicate (FR-014 stays satisfiable —
  "trigger a re-derivation on demand" — without a false claim that concurrent passes for one org
  ever run).
- **Why not a Postgres advisory lock**: `pg_advisory_xact_lock` releases at transaction end, but
  a Mapping Pass is not one transaction — it's many separately-committed writes (each
  `Observation` insert, each `upsertDerived()` call) interleaved with external HTTP calls, per
  this contract's own Independent Test below, which requires writes to commit independently as
  they happen. Holding one open transaction for the whole pass to keep an advisory lock alive
  would violate that requirement.

## States

```
running ──(all planned reads attempted, budget not exhausted)──▶ completed
running ──(budget exhausted on 1+ provider, OR 1+ provider unreadable, but 1+ read succeeded)──▶ partial
running ──(every planned read failed before any usable observation)──▶ failed
```

- `completed` and `partial` both produce a `summary` (FR-019) and any `Observation` rows
  gathered before the state was reached — `partial` is not "discard and retry," it is "keep
  what was found" (FR-017's "stopping cleanly and retaining partial results").
- `failed` still produces a `MappingPass` row (never silently dropped — FR-019 requires every
  pass to be observable) with `skipped` naming what could not be attempted at all.
- No state is ever silently skipped in `summary`/`skipped` reporting — FR-008's "report what a
  pass covered and what it could not" applies at every terminal state, `failed` included.

## Per-connection budget (FR-017, research R6/R15, revised 2026-09-10 for M5/S1)

`SharedRateWindow.tryAcquire(scope, max, windowMs)` (`apps/core-api/src/diagnosis/
shared-rate-window.ts`, generalized with an additive `windowMs` parameter — not a new bespoke
counter, per S1's buy-over-build correction) is checked **before** each `SignalsService.invoke()`
call, with:

- `scope = `architecture-mapping:${tenantId}:${provider}:${connectionId}`` — **per connection**,
  not per organization-per-provider (M5: an org's two AWS connections must not share one 500-call
  pot, since they're independent accounts with independent rate limits — data-model §1's revised
  `providerBudgets` shape keys the same way).
- `max = 500` (the Clarifications default, now stated per-connection in `spec.md`'s revised
  FR-017), `windowMs = MAPPING_PASS_LOCK_TTL_MS` (30 minutes, same constant as the lock above).

Once a `(provider, connectionId)` pair's window would be exceeded, that pair's reads stop for
this pass (moving remaining planned reads for it into `skipped`) while every other
provider/connection pair continues uninterrupted. Reaching a budget never throws or aborts the
pass; it is recorded and the pass proceeds to `completed`/`partial` normally. Unlike a fresh
per-pass in-memory counter, `SharedRateWindow`'s Redis-backed sliding window also bounds
*cumulative* volume across repeated on-demand triggers for the same connection within the
window — the property a bespoke local counter could not provide (research R6/R15).

## Audit (FR-018/FR-019, research R10's correction, S3)

`runOne()` calls `AuditService.record()` exactly **twice** per pass — start and finish — never
per provider call (`SignalsService.invoke()` already audits every individual call itself,
research R4). Both entries use `actorType: 'system'`, `actorId: 'system:architecture-mapper'`,
and **`outcome: 'allowed'`** always (`AuditOutcome` is the real, narrow `'allowed' | 'denied'`
enum — an authorization-style vocabulary, not a job-status one; a pass's actual terminal status
goes in `metadata`, never coerced into `outcome`):

```ts
await this.audit.record({
  tenantId, actorType: 'system', actorId: 'system:architecture-mapper',
  action: 'architecture.mapping-pass.finished',
  targetType: 'organization', targetId: tenantId,
  outcome: 'allowed',
  metadata: { mappingPassId, trigger, status, providerBudgets, summary },
});
```

## Independent Test (mirrors spec User Story 3, Acceptance Scenario 4)

Start a pass for an organization; while it is `running`, open an incident naming a service the
prior pass already mapped. Confirm the investigation's map read (via the sibling feature's own
retrieval path, out of this feature's scope per research R8) is unaffected by the in-flight
pass — i.e. this contract's `running` state never blocks a read of previously-written map
content, because writes only ever happen via `upsertDerived`/`markNotObserved` calls that each
commit independently as they occur, not as one large transaction gating visibility until the
whole pass finishes.
