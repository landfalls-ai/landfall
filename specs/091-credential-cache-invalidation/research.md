# Research: Invalidate the resolved-credential cache on save and on remove

## R1: How many cache maps actually need invalidating — verified live, not assumed

**Decision**: Invalidate all three: `cache`, `sourceCache`, and `connectionsCache`.

**Rationale**: The originating GitHub issue's own text says "both cache maps must be invalidated"
and names `cache` (`:111`) and `sourceCache` (`:115`). Reading the actual file as it exists today
shows a third map, `connectionsCache` (`apps/core-api/src/signals/tenant-credential-resolver.ts`),
added by feature 079 (`configuredConnections()`, the per-`(source, connection)` capability listing
that fixed the "2-connection collapse") — after this story's issue was filed. It is keyed and
cached under the exact same `CREDENTIAL_CACHE_TTL_MS` bound as the other two and would go stale for
the exact same reason if left uncovered: an org's per-connection listing would keep advertising a
just-removed connection, or fail to show a just-added one, for up to a minute. Left out, this story
would still leave a real, observable staleness bug — just one line downstream of the two the issue
named. FR-005 states the count explicitly (three, at time of writing) rather than leaving it
implicit, specifically so a reviewer checking this plan against the issue's original "two" does not
mistake the addition for scope creep — it is a correction found by reading the code.

**Alternatives considered**:
- *Only invalidate the two maps the issue names*: rejected — would ship with a known, already-
  identified staleness gap in `configuredConnections()`, the exact defect class the epic exists to
  close, discovered during the same research pass that would have to un-discover it to ignore it.

## R2: How to invalidate every affected cache key without enumerating connection ids

**Decision**: `invalidate(tenantId, integrationId)` deletes every entry from `cache` whose key has
the prefix `${tenantId}|${integrationId}|` (`TenantCredentialResolver.key()`'s own format is
`` `${tenantId}|${integrationId}|${connectionId}|${accountId}` ``), and unconditionally drops the
tenant's single `sourceCache` and `connectionsCache` entries (each tenant has at most one entry in
each of those two maps, keyed by a fixed sentinel like `'*sources*'`/`'*connections*'`, not by
connection — so there is nothing to enumerate there).

**Rationale**: A request naming no connection is cached under key-suffix `''`, which is not itself
a connection id and cannot be discovered by listing known connections (the connection that would
have answered it may be the one just removed — it is no longer "known"). Prefix-matching on
`(tenantId, integrationId)` catches the unnamed request, every named-connection request, and every
`accountId`-qualified variant (079) in one pass with no enumeration and no risk of missing a
variant that was cached under a connection id nobody thought to list. `Map.prototype.keys()` is
already an ordinary JS iterator; no new data structure is needed to support a prefix scan.

**Alternatives considered**:
- *Enumerate the specific connection id(s) affected and delete only those keys*: rejected per the
  issue's own stated reasoning — the unnamed-request key is not a connection id, so an enumeration
  approach structurally cannot reach it, silently leaving stale unnamed-request resolutions behind
  exactly in the revocation case this story exists to fix.
- *A separate reverse index from `(tenantId, integrationId)` to the set of live cache keys*:
  rejected as unnecessary machinery — a linear scan of one tenant's own key prefix inside a single
  process's in-memory `Map` is not a performance concern at this scale (bounded by one
  organization's own configured-connection count, not the platform's).

## R3: Where the invalidation call is wired in without a module cycle

**Decision**: A new, small `@Global()` NestJS module (`credential-invalidation.module.ts`, living
alongside `tenant-credential-resolver.ts` in `apps/core-api/src/signals/`) imports the existing
`TenantSignalsModule` and provides one binding: `{ provide: CREDENTIAL_CACHE_INVALIDATOR, useExisting:
TenantCredentialResolver }`, exporting the token. It is imported once, in `app.module.ts`, which
already imports both `IntegrationsModule` and `SignalsModule` directly today. `IntegrationsService`
receives the token via `@Optional() @Inject(CREDENTIAL_CACHE_INVALIDATOR)`, so a testing module that
instantiates `IntegrationsModule` in isolation (without the app's root module) resolves the
dependency to `undefined` and the service falls back to a no-op — it never throws
`UnknownDependenciesException` and never fails a write because the invalidator wasn't wired.

**Rationale, grounded in the actual module graph** (verified by reading both files): `IntegrationsModule`
(`apps/core-api/src/integrations/integrations.module.ts`) exports `CONFIG_STORE` and
`AwsIntegrationAdapter`; `TenantSignalsModule` (`apps/core-api/src/signals/tenant-signals.module.ts`)
already has `imports: [IntegrationsModule]` to consume exactly those two exports when constructing
`TenantCredentialResolver`. If `IntegrationsModule` were to import `TenantSignalsModule` back (the
naive way to get a handle on `TenantCredentialResolver`), that is a direct A→B→A cycle NestJS
either refuses to resolve or requires `forwardRef()` on both sides to break — and even with
`forwardRef()`, `IntegrationsModule` would then be unable to instantiate in any test that doesn't
also wire up the entire signals stack, which is worse for testability than today.

`@Global()` sidesteps the cycle entirely rather than papering over it with `forwardRef()`: the new
module's only import is the existing, one-directional `TenantSignalsModule → IntegrationsModule`
edge (unchanged), and `@Global()` makes its export reachable by any other module in the same
application graph — including `IntegrationsModule` — **without `IntegrationsModule` needing to
import it explicitly at all**, which is exactly what lets `IntegrationsService`'s `@Optional()`
injection resolve the real, resolver-backed implementation when the full app boots, and gracefully
degrade to `undefined` when it does not.

Both idioms used here (`@Global()`, `@Optional()`) are established, not invented for this story:
`@Global()` modules already exist at `apps/core-api/src/realtime/realtime.module.ts`,
`libs/config/src/app-config.module.ts`, `libs/auth/src/auth.module.ts`,
`libs/persistence/src/persistence.module.ts`, `libs/events/src/events.module.ts`; `forwardRef()` is
used at `apps/core-api/src/edge/edge.module.ts` and `apps/core-api/src/triggers/triggers.module.ts`
for an analogous problem, confirming this class of cycle has already been solved twice in this
codebase, just not with `@Global()` — this plan picks `@Global()` over `forwardRef()` specifically
because it also solves the isolated-testability requirement `forwardRef()` alone does not.

**Alternatives considered**:
- *`forwardRef()` on both `IntegrationsModule` and `TenantSignalsModule`*: rejected — solves the
  cycle but leaves `IntegrationsModule` unable to instantiate standalone (every dependency on the
  far side of the `forwardRef` must still resolve at runtime), which would force every existing
  isolated test of `IntegrationsModule`/`IntegrationsService` to additionally wire up
  `TenantSignalsModule`'s own dependency chain (`ConfigStore`, `AwsIntegrationAdapter`, etc.) just
  to construct the service under test — a much larger test-fixture blast radius than this story's
  own scope justifies.
- *Move `TenantCredentialResolver` (or a facade over it) into `libs/integrations` or another shared,
  dependency-free library both modules already import*: rejected — `TenantCredentialResolver`
  legitimately depends on `@landfall/signals`' `PluginRegistry` and belongs conceptually to the
  signals/credential-resolution domain, not the integrations-storage domain; moving it would be a
  much larger, unrelated refactor for a problem `@Global()` already solves cleanly.
- *An event-emitter (publish a "connection changed" event from `IntegrationsService`, subscribe in
  the signals module)*: rejected — `@nestjs/event-emitter` is not currently a dependency anywhere
  in this repository (verified by search), and adding one would violate the story's explicit "no
  new dependency" constraint for a problem NestJS's own DI primitives already solve.

## R4: Where the invalidation call sites live

**Decision**: `IntegrationsService.configure()` and `IntegrationsService.removeConnection()` call
the invalidator, not `PrismaConfigStore.save()`/`.remove()`.

**Rationale**: The issue explicitly offers this as the preferred alternative to a store-level
dependency ("Prefer an invalidation port the store depends on and the resolver implements, or emit
the invalidation from the service layer above both"). `IntegrationsService` already sits above
`PrismaConfigStore` (it holds the `ConfigStore` via the `CONFIG_STORE` DI token, not a concrete
class reference) and is the natural place to add a post-write side effect without touching the
store's own write-ordering guarantees (secret-before-row on save, secret-delete-before-row-delete
on remove — both explicitly preserved, untouched, per FR-006/the issue's "must not reorder"
constraint). Keeping `PrismaConfigStore` itself invalidator-free also means any future second
`ConfigStore` implementation (the still-unimplemented Vault backend referenced in `secrets-backend.port.ts`)
inherits invalidation for free the moment it is used through `IntegrationsService`, rather than
needing to re-implement the call itself.

**Alternatives considered**: (see R3's alternatives — the store-level and event-emitter options
considered there were evaluated together with this call-site question, since they were bundled in
the same "avoid a cycle" line of the original issue.)

## R5: Failure isolation — an invalidation failure must not fail the write

**Decision**: The invalidator call in `IntegrationsService` is wrapped in a synchronous try/catch
(the resolver's `invalidate()` is a synchronous `Map` operation, not I/O, so no `await` or promise
rejection path is involved) with the caught error logged via the service's existing `Logger`
instance, and execution continues — `configure()`/`removeConnection()` still return their normal
success response.

**Rationale**: FR-006 is explicit and mirrors the codebase's own established pattern (feature 041's
secret-write ordering: "an invalidation that fails must not fail the write — the pre-existing
60-second expiry remains the backstop"). Since `TenantCredentialResolver.invalidate()` only touches
in-process `Map`s with no I/O, it is not expected to throw in practice, but the try/catch is a
structural guarantee against a defensive-programming shortcut ever accidentally letting a future
change to that method (e.g. adding a metric emit that could throw) take down a write path.

## R6: Preserving the existing regression test's manual workaround

**Decision**: `apps/core-api/src/widget-data/widget-data.controller.spec.ts`'s existing test (the
one manually calling `resolver.clearCache()` immediately after `store.remove()`, confirmed by
reading the file) is left passing as-is; simplifying it to rely on the new automatic invalidation
instead of the manual call is optional polish, not a requirement of this story, since removing a
manual safety net from a test that already passes is not itself part of any FR/SC here.

**Rationale**: The test already demonstrates the exact defect this story fixes as a manual
workaround — after this change lands, that workaround becomes redundant (the automatic
invalidation would produce the same effect on its own), which is itself a form of implicit
regression coverage: if a future change accidentally breaks automatic invalidation, this specific
test would still pass (because of the manual call) while a *new* test (T0xx, added by this story)
that omits the manual call would fail and catch the regression.
