# Research: Propagate credential invalidation to every replica

## R1 — Which Redis connection carries the signal

**Decision**: A dedicated pair of `ioredis` pub/sub connections (one publish-capable, one
subscribe-only — a subscriber connection cannot issue normal commands, the same constraint
`RedisIoAdapter` already documents), opened from `AppConfigService.redisUrl`, on a **new, dedicated
channel** (`credential-cache-invalidation`), owned by a plain injectable NestJS provider using
`OnModuleInit`/`OnModuleDestroy` — not `RedisIoAdapter` itself and not a Socket.IO room broadcast.

**Rationale**: The story's own design constraint is explicit: this is a server-to-server signal
and "must not be delivered as a Socket.IO room broadcast to clients." `RedisIoAdapter`
(`apps/core-api/src/realtime/redis-io.adapter.ts`) is wired specifically to back the Socket.IO
namespace and is constructed once in `main.ts` *before* `app.listen()` because `useWebSocketAdapter`
must be set before the HTTP/WS server starts — piggybacking a second, unrelated channel onto it
would couple an internal cache-coherence signal to the realtime-gateway's own lifecycle and expose
it to anything that can reach a Socket.IO client-facing concern. A plain `ioredis` pub/sub pair is
the same primitive `RedisIoAdapter` is built on (`@socket.io/redis-adapter` itself wraps two
`ioredis` connections), reachable as an ordinary Nest provider with standard lifecycle hooks, no
pre-bootstrap wiring required.

**Alternatives considered**:
- **Reuse `RedisIoAdapter`'s existing `pubClient`/`subClient`** — rejected: those are private to the
  adapter, bound to the Socket.IO server, and (per the story's constraint) a browser-facing surface;
  piggybacking would either require widening the adapter's public API for an unrelated concern or
  routing the signal through a Socket.IO room, which is explicitly disallowed.
- **NATS** (already CNCF-adopted in this codebase for other async messaging) — rejected in the
  epic (#307) and reaffirmed here: adopting a second bus for one small invalidation topic when
  Redis is already deployed and already carries cross-replica notifications is infrastructure the
  feature does not need (Principle I).
- **Move the credential cache into Redis itself** — rejected, and must stay rejected: story #308's
  own FR chose in-process specifically so plaintext tenant cloud credentials never enter the shared
  store (`tenant-credential-resolver.ts:105-110`); this story's job is to signal staleness, not to
  relocate the cache.

## R2 — Payload shape and validation

**Decision**: `{ tenantId: string; integrationId: string }`, JSON-serialized, published as-is with
no envelope, no signature, no additional metadata. On receipt: `JSON.parse` in a try/catch (parse
failure → drop + log, no throw), then `assertTenantId(payload.tenantId)` (the existing
`@landfall/persistence` guard, already used at every HTTP tenant boundary) and a small local
`assertIntegrationId` guard mirroring `assertConnectionId`'s shape
(`apps/core-api/src/integrations/secrets-backend.port.ts:36-42`, `^[A-Za-z0-9_-]{1,64}$`) — both
thrown validation errors are caught by the same handler that catches JSON-parse failures, so every
rejection path is uniform: drop, log, never escalate to a wider flush.

**Rationale**: FR-003/FR-004/SC-003 require the payload to be structurally incapable of carrying
credential material. Two identifiers, string-typed, with no nested object and no free-form field,
makes "does this payload ever contain a secret" a property of the type itself, not of discipline —
matching this codebase's existing preference for structural guarantees over review discipline
(feature 046's registry-derived capability set, feature 091's derived-not-restated invalidation
contract). Reusing `assertTenantId` rather than writing a second UUID check keeps "an id arriving
over a shared channel gets the same treatment as one arriving over HTTP" literally true, per the
story's own constraint, rather than merely similar.

**Alternatives considered**:
- **A generic/extensible envelope** (`{type, payload}`) for future-proofing — rejected: YAGNI, and
  a wider shape is a wider place for something to eventually be added carelessly. If a second kind
  of fan-out signal is ever needed, it gets its own channel.
- **Redis Streams (durable, replayable) instead of pub/sub** — rejected: the story is explicit that
  delivery is accepted as best-effort/at-most-once with the existing TTL as the backstop; a durable
  stream would add operational surface (consumer groups, trimming) to solve a durability problem
  this feature deliberately does not need solved.

## R3 — Wiring the publish call without duplicating story #308's invalidation contract

**Decision**: A new `FanoutCredentialCacheInvalidator implements CredentialCacheInvalidator`
(story #308's own port, `apps/core-api/src/signals/credential-cache-invalidator.port.ts`) decorates
the existing local invalidator: `invalidate(tenantId, integrationId)` first calls the wrapped
local `TenantCredentialResolver.invalidate(...)` synchronously (FR-010 — local invalidation must
never be contingent on the fan-out succeeding), then best-effort publishes `{tenantId,
integrationId}` to the channel, catching and logging any publish error without rethrowing
(FR-005). `IntegrationsService` keeps injecting `CREDENTIAL_CACHE_INVALIDATOR` exactly as #308
wired it — this story only changes which concrete implementation that token resolves to.

**Rationale**: #308 designed `CredentialCacheInvalidator` specifically so a second consumer (the
next credential-resolving path, per its own sibling story #310) inherits the contract with zero
bespoke wiring. The decorator preserves that: `IntegrationsService` (and any future caller) is
unaware fan-out exists at all — it calls the same interface it already calls. This also keeps
`TenantCredentialResolver.invalidate()` itself unchanged, so #308's own tests on that method
continue to hold unmodified.

**Alternatives considered**:
- **Add the publish call directly inside `TenantCredentialResolver.invalidate()`** — rejected: that
  method would then need a Redis client injected into the resolver itself, mixing "how credentials
  are cached" with "how the cache is kept coherent across replicas" in one class, and would make
  the resolver impossible to unit-test without a Redis dependency (today it has none).
- **Have `IntegrationsService` publish directly, alongside its existing `invalidator?.invalidate()`
  call** — rejected: duplicates the publish call at every future call site (exactly the gap #310
  exists to prevent one level up), and couples an unrelated service to Redis pub/sub wiring it has
  no other reason to know about.

## R4 — Subscriber wiring and receipt-side idempotency

**Decision**: A subscriber provider (co-located with the publisher, same module) subscribes to the
channel in `onModuleInit`, and on each message calls the SAME local
`TenantCredentialResolver.invalidate(tenantId, integrationId)` #308 built — not a separate
"remote invalidation" code path. Self-delivery (the publishing replica receiving its own message)
is therefore a no-op for free: `invalidate()` deletes cache entries by key prefix, and deleting an
already-deleted (or never-cached) entry is already a no-op in Map semantics, with no new logic
required (FR-006).

**Rationale**: Reusing the exact local method both closes FR-002 (the fan-out must cover the same
cached-state surface the local path covers — there is structurally only one implementation to keep
in sync) and satisfies FR-006 as a consequence of idempotent data-structure semantics rather than
an explicit self-message check, which is one fewer thing to get wrong. It also means #310's
structural test (deriving the invalidation contract from `ConfigStore`'s mutating methods) needs no
special-casing for the fan-out — the fan-out's receipt path and the original local path converge on
identical behavior by construction.

**Alternatives considered**:
- **Track and skip self-published message IDs** — rejected: adds state (a dedup set, itself needing
  a bound/eviction policy) to solve a problem that is already solved for free by the target
  operation's own idempotency.

## R5 — Cross-replica test harness

**Decision**: Reuse `startRealtimeStack()` (`apps/core-api/test/integration/bootstrap.ts`) exactly
as feature 048's `voice-streaming.integration-spec.ts` does — two independent Nest app instances
(`appA`, `appB`) sharing one Testcontainers Redis. This story's integration spec drives a save or
removal via `appA`'s HTTP surface and asserts `appB`'s in-process resolver state without any wait,
using `appB`'s own `TenantCredentialResolver` instance retrieved via `appB.get(...)` — the same
"assert against the replica that never handled the request" shape SC-004 in that spec already
proves for a different subsystem.

**Rationale**: This is the ONLY existing two-replica-sharing-one-Redis harness in the codebase; per
Principle VII (test-backed delivery) and this codebase's own convention, a new harness would be
unjustified duplication when this one already exists, is proven, and matches the exact
infrastructure shape (shared Testcontainers Redis, two Nest instances) this story needs.

**Alternatives considered**: none seriously — building a second bespoke two-replica harness for
this one feature was rejected out of hand once `startRealtimeStack()` was found by reading the
existing integration-test directory, per this repo's own "verified, not assumed" research
discipline.

## Buy-vs-build record (Principle I)

No new infrastructure component, message broker, or dependency is introduced. `ioredis` and
`@socket.io/redis-adapter` are already present in `apps/core-api/package.json` (`^5.4.0` /
`^8.3.0` respectively) for the existing Socket.IO Redis adapter; this feature adds a second,
independent use of the already-adopted `ioredis` client, not a second library. NATS (also
already adopted in this codebase for other async messaging) was evaluated and rejected in the
epic (#307) for the reason given in R1. No feature flag is needed — this is best-effort
infrastructure plumbing behind an existing, already-live code path (story #308's invalidation
call), not a new customer-facing capability.
