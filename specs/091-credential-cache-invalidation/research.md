# Research: Invalidate the resolved-credential cache on save and on remove

**2026-09-11 refresh note**: R1, R5, and R6 below are unchanged from the 2026-08-10 draft (re-verified
against current code and still accurate). R2, R3, and R4 are rewritten — the original versions made
two claims that no longer (or never actually did) match the live tree; both are called out inline
where they were wrong, not silently replaced, since a future reviewer comparing this file against
the original branch should be able to see exactly what changed and why.

## R1: How many cache maps actually need invalidating — verified live, not assumed

**Decision**: Invalidate all three: `cache`, `sourceCache`, and `connectionsCache`.

**Rationale**: The originating GitHub issue's own text says "both cache maps must be invalidated"
and names `cache` (`:111` at filing time, `:207` today) and `sourceCache` (`:115` at filing time,
`:211` today). Reading the actual file as it exists today shows a third map, `connectionsCache`
(`apps/core-api/src/signals/tenant-credential-resolver.ts:216-219`), added by feature 079
(`configuredConnections()`, the per-`(source, connection)` capability listing that fixed the
"2-connection collapse") — after this story's issue was filed. It is keyed and cached under the
exact same `CREDENTIAL_CACHE_TTL_MS` bound as the other two and would go stale for the exact same
reason if left uncovered: an org's per-connection listing would keep advertising a just-removed
connection, or fail to show a just-added one, for up to a minute. Left out, this story would still
leave a real, observable staleness bug — just one line downstream of the two the issue named.
Re-verified 2026-09-11: still exactly three maps — no fourth was added between the original draft
and this refresh. FR-005 states the count explicitly (three, at time of writing) rather than leaving
it implicit, specifically so a reviewer checking this plan against the issue's original "two" does
not mistake the addition for scope creep — it is a correction found by reading the code.

**Alternatives considered**:
- *Only invalidate the two maps the issue names*: rejected — would ship with a known, already-
  identified staleness gap in `configuredConnections()`, the exact defect class the epic exists to
  close, discovered during the same research pass that would have to un-discover it to ignore it.

## R2: How to invalidate every affected cache key without enumerating connection ids — CORRECTED 2026-09-11

**2026-08-10 draft said** (WRONG, kept here struck through for the record): ~~`invalidate(tenantId,
integrationId)` deletes every entry from `cache` whose key has the prefix
`${tenantId}|${integrationId}|`~~ — this assumed `TenantCredentialResolver.key()`'s format was
`` `${tenantId}|${integrationId}|${connectionId}|${accountId}` ``. **Re-reading the live method
(`tenant-credential-resolver.ts:261-284`) during the 2026-09-11 refresh shows this is false**: the
key format is

```ts
return `${tenantId}|${source}|${connectionId}|${accountId}`;
```

keyed by the telemetry **source id** (`'cloudwatch'`, `'guardduty'`, `'datadog'`, `'buzz'`, …), not
the integration id. The method's own inline comment (`:267-283`) explains this is a deliberate fix
from 627-aws-security-signals, discovered as a live, test-caught bug: several sources legitimately
share one integration (all four AWS-backed sources — `cloudwatch`/`guardduty`/`securityhub`/`wafv2`
— share the `'aws'` integration), and keying by integration id alone made `resolve('guardduty',
'conn')` and `resolve('cloudwatch', 'conn')` compute the *identical* cache key, so the second call
silently served the first call's cached plugin. **Had this refresh not caught it, implementing R2 as
originally drafted would have reintroduced exactly that bug's twin at the invalidation layer**:
`invalidate(tenantId, 'aws')` prefix-matching on `${tenantId}|aws|` would never match any real cache
key (real keys for AWS-backed sources start with `${tenantId}|cloudwatch|`, `${tenantId}|guardduty|`,
etc.) — a revoked AWS connection's cached `cloudwatch`/`guardduty`/`securityhub`/`wafv2` resolutions
would keep serving indefinitely, silently, for the single-source integrations (`datadog`, `github`,
`buzz`, …, where `source === integrationId` by coincidence) working fine and masking the bug in any
test that didn't specifically exercise a multi-source integration.

**Decision (corrected)**: `invalidate(tenantId, integrationId)`:
1. Computes every source the given `integrationId` serves via **this resolver instance's own**
   `sourceMap()` (`Object.entries(this.sourceMap()).filter(([, int]) => int === integrationId).map(([s]) => s)`)
   — the instance method, not the module-level `sourcesForIntegration()` free function
   (`tenant-credential-resolver.ts:93-97`), because that free function is hardcoded to
   `createDefaultSourceFactoryRegistry()` and a resolver may legitimately be constructed with a
   different `SourcePluginFactoryRegistry` (pluggable-core US4's whole point); using the free
   function would silently miss sources on any non-default registry.
2. For each such source, deletes every entry from `cache` whose key has the prefix
   `${tenantId}|${source}|` — covering the unnamed `''` connection-request key and every named
   connection/`accountId`-qualified variant (079) for that source in one pass, no enumeration.
3. Unconditionally drops the tenant's single `sourceCache`/`connectionsCache` entries (each tenant
   has at most one entry in each of those two maps, keyed by a fixed sentinel like
   `'*sources*'`/`'*connections*'`, not by source or connection — so there is nothing to enumerate
   there; unchanged from the original draft, this part was correct).

**Rationale**: A request naming no connection is cached under key-suffix `''`, which is not itself a
connection id and cannot be discovered by listing known connections (the connection that would have
answered it may be the one just removed — it is no longer "known"). Prefix-matching on
`(tenantId, source)` — for every source the integration serves — catches the unnamed request, every
named-connection request, and every `accountId`-qualified variant (079) in one pass with no
enumeration and no risk of missing a variant cached under a connection id nobody thought to list.
`Map.prototype.keys()` is already an ordinary JS iterator; no new data structure is needed.

**Alternatives considered**:
- *Enumerate the specific connection id(s) affected and delete only those keys*: rejected per the
  issue's own stated reasoning — the unnamed-request key is not a connection id, so an enumeration
  approach structurally cannot reach it.
- *A separate reverse index from `(tenantId, integrationId)` to the set of live cache keys*: rejected
  as unnecessary machinery — a linear scan of one tenant's own key-prefix slice inside a single
  process's in-memory `Map` is not a performance concern at this scale (bounded by one
  organization's own configured-connection count, not the platform's).
- *Key the invalidation call itself by source instead of integration id, pushing the
  integration→source mapping to the caller*: rejected — every current caller (`PrismaConfigStore.
  save()`/`.remove()`, see R4) naturally has an `integrationId` in hand (it's the row's own primary
  discriminator) and would otherwise need to re-derive the source(s) itself, duplicating exactly the
  logic this method already needs internally. Keeping the public contract in terms of `integrationId`
  also matches the vocabulary every write path already speaks (`StoredIntegration.integrationId`),
  not the resolver-internal `source` vocabulary a write-path author would have to learn.

## R3: Where the invalidation call is wired in without a module cycle — REWRITTEN 2026-09-11 (senior design review M1)

**2026-09-11 draft said** (WRONG, EMPIRICALLY DISPROVEN, kept here struck through for the record):
~~A new, small `@Global()` NestJS module (`credential-invalidation.module.ts`, living alongside
`tenant-credential-resolver.ts` in `apps/core-api/src/signals/`) imports the existing
`TenantSignalsModule` and provides one binding: `{ provide: CREDENTIAL_CACHE_INVALIDATOR, useExisting:
TenantCredentialResolver }`... The consumer receives the token via `@Optional() @Inject
(CREDENTIAL_CACHE_INVALIDATOR)` on `PrismaConfigStore`... `@Global()` sidesteps the cycle entirely
rather than papering over it with `forwardRef()`~~ — this was wrong, and the "sidesteps the cycle
entirely" claim was the load-bearing error.

**What the senior design review empirically found**: `@Global()` removes the MODULE-import edge, but
does nothing about the PROVIDER-graph instantiation order, and `@Optional()` does not rescue this —
it only makes an injection resolve to `undefined` when the token is not *found*; here the token *is*
found, it just cannot be *constructed* because of a real cycle among providers:

```
PrismaConfigStore → CREDENTIAL_CACHE_INVALIDATOR (useExisting: TenantCredentialResolver)
                  → TenantCredentialResolver → CONFIG_STORE (useClass: PrismaConfigStore)
                  → PrismaConfigStore  [back to the start]
```

The reviewer reproduced this exact shape (factory providers only, faithful to the `useFactory`/
`useClass` + optional-inject design above) against this repo's own installed `@nestjs/core@11.1.28`
(`node_modules/.pnpm/@nestjs+core@11.1.28_...`): Nest's bootstrap **hangs indefinitely — no
exception, no log line, neither provider ever constructs**. Had this shipped, `app-module-graph.spec.ts`
(the exact check `apps/core-api/src/app-module-graph.spec.ts` runs on every push, added after a
previous, structurally similar module-cycle incident — see that file's own header) would hang to its
Jest timeout on every CI run, and every deployed container would never become ready. This is the
single most severe possible outcome for a change scoped as "an internal cache-correctness fix."

**Decision (rewritten)**: A dependency-free `@Global()` **hub**, `CredentialInvalidationHub`
(`apps/core-api/src/integrations/credential-invalidation-hub.ts`) — a plain `@Injectable()` class with
**zero constructor parameters**, so it can never sit on a provider-graph cycle no matter what injects
it or what it is injected into. It exposes:

```ts
register(callback: (tenantId: string, integrationId: string) => void): void;
invalidate(tenantId: string, integrationId: string): void; // calls every registered callback
```

`PrismaConfigStore` takes the hub as an `@Optional()` 4th constructor parameter (unchanged shape from
the original draft's isolation guarantee) and calls `invalidator?.invalidate(tenantId, integrationId)`
after its own write (see R4/S1 below for exactly when). `TenantCredentialResolver` is never injected
*into* anything related to the hub and never depends on it — instead, `TenantSignalsModule`'s existing
`useFactory` provider for `TenantCredentialResolver` (unchanged in every other respect) takes the hub
as one more optional `inject: [...]` dependency and, once it has built the resolver instance, calls
`hub.register((tenantId, integrationId) => resolver.invalidate(tenantId, integrationId))` before
returning it. `SlackWebhookSecrets`/`PagerDutyWebhookSecrets` register the same way (M2, R7 below).

**Why this closes the cycle for real, not just moves it**: the hub has no dependencies of its own, so
it can never appear as an intermediate node in a construction-order cycle — `X → hub → Y → X` is
impossible when `hub`'s own construction requires nothing. `PrismaConfigStore → CREDENTIAL_CACHE_INVALIDATOR
(hub, zero deps)` terminates immediately. `TenantCredentialResolver`'s factory also injects the same
hub token, but that is a *separate* edge (`TenantSignalsModule`'s factory → hub) with no path back to
`TenantCredentialResolver`'s own dependencies (`CONFIG_STORE`, `AwsIntegrationAdapter`, …) — the two
edges never meet at a provider Nest has to construct in a specific order relative to each other,
because the hub sits on neither side of anyone else's dependency chain. `register()` is called
imperatively, inside a factory function body, after the resolver already exists — it is a plain
method call on an already-constructed object, not a DI edge at all.

**Rationale for the module boundary**: `CredentialInvalidationModule` (the `@Global()` module binding
the hub) now lives in `apps/core-api/src/integrations/`, next to `config-store.token.ts` (S3 — see
below), and has **no imports of its own** — it does not need `TenantSignalsModule` or
`IntegrationsModule`, because the hub does not depend on either; both of those modules instead depend
on *it* (optionally) for the one token. This is a strictly simpler graph than the original draft's:
zero new edges into either `IntegrationsModule` or `TenantSignalsModule`'s own `imports` arrays,
because Nest's `@Global()` makes the token visible everywhere in the same application graph without
either module listing it.

**Verified fix, confirmed against the same install**: the reviewer built this exact hub shape against
the same `@nestjs/core@11.1.28` and confirmed the app graph compiles and `app-module-graph.spec.ts`
completes normally (see also the new `credential-invalidation-wiring.spec.ts`, M3 below, which goes
further and asserts the hub is not just present but actually populated by real registrants from the
real app graph).

**Alternatives considered**:
- *`ModuleRef.get(TenantCredentialResolver, { strict: false })` inside `PrismaConfigStore`, called
  lazily inside `save()`/`remove()`*: also verified working by the reviewer against the same install,
  and precedented in this codebase (`edge-staging.service.ts`, `scribe.service.ts`). Rejected in favor
  of the hub because it hardcodes `PrismaConfigStore` to know about one specific consumer class
  (`TenantCredentialResolver`) by name — extending it to also invalidate `SlackWebhookSecrets`/
  `PagerDutyWebhookSecrets` (M2) would mean three separate `moduleRef.get(...)` calls hardcoded in the
  store, growing every time a new cache needs the same signal. The hub inverts this: each cache
  registers itself once, and `PrismaConfigStore` (or anything else that triggers a write) needs to
  know about nothing but the hub token. This is also what makes #309's future Redis fan-out "just
  another registrant" (a subscription handler calls `hub.invalidate(...)` exactly like
  `PrismaConfigStore` does) without `PrismaConfigStore` or the hub needing to change.
- *`forwardRef()` on both `IntegrationsModule` and `TenantSignalsModule`*: rejected for the same
  isolated-testability reason the original draft rejected it — every dependency on the far side of a
  `forwardRef` must still resolve at runtime, which would force isolated tests of either module to
  wire up the other's full dependency chain.
- *Move `TenantCredentialResolver` (or a facade over it) into a shared, dependency-free library both
  modules already import*: rejected — a much larger, unrelated refactor for a problem the hub already
  solves cleanly, without moving any existing class.
- *An event-emitter (`@nestjs/event-emitter`)*: rejected, unchanged from the original reasoning — not
  currently a dependency anywhere in this repository, and adding one would cut against the recorded
  removal of `@nestjs/cqrs` as dead scaffolding for exactly this reason.

Both idioms this design still uses (`@Global()`, `@Optional()`) remain established, not invented for
this story: `@Global()` modules already exist at `apps/core-api/src/flags/flags.module.ts`,
`apps/core-api/src/kv/kv.module.ts`, `apps/core-api/src/mail/mail.module.ts`,
`apps/core-api/src/analytics/analytics.module.ts`,
`apps/core-api/src/worker/worker-realtime.module.ts`, `libs/config/src/app-config.module.ts`,
`libs/auth/src/auth.module.ts`, `libs/persistence/src/persistence.module.ts`,
`libs/events/src/events.module.ts`. **Correction to the 2026-08-10/2026-09-11 drafts' citation**:
`apps/core-api/src/realtime/realtime.module.ts` is NOT `@Global()` — re-reading it during this pass
shows a dynamic `register()` module (`@Module({})`, no `@Global()` decorator at all); it was cited as
a precedent in error and is removed from the list above. `forwardRef()` remains precedented at
`apps/core-api/src/edge/edge.module.ts` and `apps/core-api/src/triggers/triggers.module.ts` for an
analogous problem.

## R4: Where the invalidation call sites live — CORRECTED 2026-09-11

**2026-08-10 draft said** (WRONG, kept here for the record): ~~`IntegrationsService.configure()` and
`IntegrationsService.removeConnection()` call the invalidator, not `PrismaConfigStore.save()`/
`.remove()`~~, reasoning that the issue "explicitly offers this as the preferred alternative" and
that `IntegrationsService` "already sits above `PrismaConfigStore`."

**What re-reading the current tree during the 2026-09-11 refresh found**: `IntegrationsService` is
**not** the only thing that writes through `ConfigStore`. A tree-wide search for
`.store.save(`/`.store.remove(` against a `ConfigStore`-typed field turns up, beyond
`IntegrationsService`'s own `configureForTenant()` (`:470`) and `removeConnection()` (`:603`):

- `IntegrationsService.patchConfig()` (`:589`) — calls `store.save()` directly, not through
  `configure()`. A merge-preserving non-secret config update (e.g. GitHub `repoMappings`) that
  changes what a factory builds would not invalidate under the original draft.
- `IntegrationsService.healthCheck()`'s success-refresh branch (`:646`) — a successful check that
  "learned something" (`HealthResult.data`) re-saves refreshed non-secrets directly via `store.save()`,
  again bypassing `configure()`.
- `IntegrationsService.setRealEgress()` (`:816`) — writes a reserved marker row
  (`EGRESS_FLAG_ID`/`DEFAULT_CONNECTION_ID`) that is not itself a source `TenantCredentialResolver`
  resolves (`sourcesForIntegration(EGRESS_FLAG_ID)` is empty), so an invalidation call here is a
  harmless no-op either way — noted for completeness, not because it changes the decision.
- `apps/core-api/src/buzz/buzz-connection.service.ts` — **its own, separate `CONFIG_STORE`
  injection**, entirely independent of `IntegrationsService`. `connect()` (`:219`), `rotate()`
  (`:319`), and `disconnect()` (`:342`, via `store.remove()`) manage the org's one Buzz connection —
  a live, resolvable `'buzz'` source (`BuzzSourceFactory`, registered in
  `tenant-signals.module.ts`). This feature (`20260905-104436-buzz-acp-integration`) shipped
  2026-09-05, **after** this spec was originally drafted (2026-08-10) — the original plan could not
  have known about it, but implementing the original design today would ship with a known gap on
  Landfall's own newest, and most credential-sensitive (a bot's secp256k1 private key,
  `rotate()`'s whole purpose), integration: rotating or disconnecting a Buzz connection would leave
  the old key resolvable and in use for up to 60 seconds under the original design.
- `apps/core-api/src/vendor-status/vendor-status.service.ts` (`:121`) — its own `store.save()` call
  for the `vendor-status` source's configuration.
- `apps/core-api/src/integrations/aws-role-draft.service.ts` (`:84`) — writes with the REAL
  `integrationId: 'aws'` (only the *connectionId* is reserved — `AWS_ROLE_DRAFT_CONNECTION_ID`,
  which `resolveConnection()` explicitly refuses to treat as a real connection). Checked precisely
  because it looks like it should be a no-op and is not quite one: `sourcesForIntegration('aws')` is
  non-empty (`cloudwatch`/`guardduty`/`securityhub`/`wafv2`), so `invalidate(tenantId, 'aws')`
  fired by a draft write DOES drop any real, already-cached AWS-backed resolutions for that tenant —
  a side effect, not a no-op. Still harmless: it is a conservative, slightly-early re-resolution of
  data that was going to expire within 60 seconds anyway, never an incorrect answer, and starting a
  role-setup draft is itself an infrequent admin action. (`setRealEgress()`'s `EGRESS_FLAG_ID`, by
  contrast, genuinely IS a no-op — no factory registers `'oncall-egress'` as an `integrationId`, so
  `sourcesForIntegration(EGRESS_FLAG_ID)` is empty.)

**Decision (corrected)**: Hook invalidation into `PrismaConfigStore.save()` and `.remove()`
themselves — the one place literally every write path above already funnels through, since
`PrismaConfigStore` is the sole production `ConfigStore` implementation (`integrations.module.ts:64`,
`{ provide: CONFIG_STORE, useClass: PrismaConfigStore }` — "no production fallback to an in-memory
store," per that file's own header comment). `PrismaConfigStore` gains an `@Optional() @Inject
(CREDENTIAL_CACHE_INVALIDATOR)` constructor parameter, now bound to the dependency-free
`CredentialInvalidationHub` (R3, rewritten after the senior design review's M1 finding — the
`useExisting`/`TenantCredentialResolver` binding this paragraph originally described no longer
exists), and calls `this.invalidator?.invalidate(tenantId, entry.integrationId)` /
`this.invalidator?.invalidate(tenantId, integrationId)` — **in a `finally` block, not only on
success (S1, see below)** — around `save()`'s row upsert / `remove()`'s row delete, so invalidation
still fires even if the row write itself throws after the secrets backend has already been mutated.
Every one of the five write paths above — including `BuzzConnectionService` and `VendorStatusService`,
which the original draft could not have covered without their own bespoke wiring — inherits
invalidation with **zero changes to their own files**.

**S1 correction (2026-09-11 review)**: the original "immediately after ... succeed" framing placed
invalidation on the wrong side of a failure. `save()` writes the secrets backend (`secrets.put`/
`.delete`) **before** the row upsert; `remove()` deletes the secrets backend entry **before** the row
delete. If the row step then throws, the underlying credential has *already* changed durably, but a
success-only invalidation call would never run — leaving a cached client serving the pre-change
credential for up to 60 seconds despite the write path having failed outright. Wrapping the existing,
unmodified try body in a `finally` that calls `invalidator?.invalidate(...)` inside its own nested
try/catch fixes this: invalidation now runs whether the write succeeded or threw, it never suppresses
or replaces whatever exception the write itself produced (FR-006 still holds — an invalidation
failure never fails or masks the triggering write), and `remove()`'s existing early return when no row
exists at all (`if (!row) return; // idempotent`) is deliberately left OUTSIDE the try/finally — no
write happened, so there is nothing to invalidate, and doing so anyway would just be a wasted no-op
call on every already-idempotent double-remove. `recordHealth()` is deliberately never touched by this
feature at all — health-check timestamp/status fields do not appear in any of the three cached shapes
(`cache`/`sourceCache`/`connectionsCache`), so invalidating on a `recordHealth()` call would be a
no-op with no correctness benefit; this is recorded explicitly so a future reviewer does not "fix" the
omission as an oversight.

**Rationale**: The issue's design constraint offers store-level and service-level wiring as two
options ("prefer an invalidation port the store depends on and the resolver implements, or emit the
invalidation from the service layer above both"), explicitly leaving the choice open rather than
mandating the service layer — the original draft picked the service layer without weighing that
`IntegrationsService` is demonstrably not the only service-layer write path, a fact only reading the
current tree (rather than the issue text alone) surfaces. Once the store-level option is understood
to structurally close a class of future gap (any *new* service that starts writing through
`ConfigStore` inherits invalidation automatically, with no reviewer needing to remember to wire a
call), it dominates the service-layer option on the epic's own success-criterion language: *"A new
production caller that resolves tenant credentials cannot silently skip invalidation — enforced by a
test that derives its expectation from the write paths rather than restating a list."* That
criterion is phrased about *resolution* callers, but the identical principle applies with equal
force to *write* callers, and the store-level hook is what actually delivers it: a test can assert
"every `ConfigStore.save()`/`.remove()` call results in an `invalidate()` call" as a structural
property of `PrismaConfigStore`, rather than as a checklist of every service file that happens to
call it today.

The store's own existing write-ordering guarantees (secret-before-row on save so nothing claims
configured without durable credentials; secret-delete-before-row-delete on remove so no credential
is orphaned) are unmodified — invalidation is appended after both already succeed, preserving
FR-006's "must not reorder" constraint and the pre-existing fail-closed properties those orderings
exist for.

**Alternatives considered**:
- *Keep the service-layer call sites from the original draft, and additionally add a THIRD
  call site inside `BuzzConnectionService` and a fourth inside `VendorStatusService`*: rejected —
  this is the "restating a list" failure mode the epic's own success criterion warns against by name;
  it would work today but silently stop working the next time any service starts writing through
  `ConfigStore` without a reviewer remembering this feature exists. It also means three separate
  modules (`IntegrationsModule`, the Buzz module, the vendor-status module) each need their own
  `@Optional()` injection of the same token — three times the wiring for the same guarantee the
  store-level hook gets in one place.
- *Both store-level and service-level hooks, for defense in depth*: rejected — `invalidate()` is
  idempotent (deleting an already-absent cache entry is a no-op, per data-model.md), so double-firing
  would not be incorrect, but it adds no coverage the store-level hook doesn't already provide on its
  own, at the cost of two call sites to keep in sync instead of one. Simplicity wins with no coverage
  trade-off.

## R5: Failure isolation — an invalidation failure must not fail the write

**Decision**: The invalidator call in `PrismaConfigStore` is wrapped in a synchronous try/catch (the
resolver's `invalidate()` is a synchronous `Map` operation, not I/O, so no `await` or promise
rejection path is involved) with the caught error logged via a `Logger` instance on the store, and
execution continues — `save()`/`remove()` still return their normal (`void`) success to every caller,
regardless of which of the five write paths (R4) invoked them.

**Rationale**: FR-006 is explicit and mirrors the codebase's own established pattern (feature 041's
secret-write ordering: "an invalidation that fails must not fail the write — the pre-existing
60-second expiry remains the backstop"). Since `TenantCredentialResolver.invalidate()` only touches
in-process `Map`s with no I/O, it is not expected to throw in practice, but the try/catch is a
structural guarantee against a defensive-programming shortcut ever accidentally letting a future
change to that method (e.g. adding a metric emit that could throw) take down every write path at
once — which matters more now that the hook sits at the shared store layer than it would have at a
single service's call site.

## R6: Preserving the existing regression test's manual workaround

**Decision**: `apps/core-api/src/widget-data/widget-data.controller.spec.ts`'s existing test (the
one manually calling `resolver.clearCache()` immediately after `store.remove()`, confirmed by
reading the file, still present unchanged as of the 2026-09-11 refresh) is left passing as-is;
simplifying it to rely on the new automatic invalidation instead of the manual call is optional
polish, not a requirement of this story, since removing a manual safety net from a test that already
passes is not itself part of any FR/SC here.

**Rationale**: The test already demonstrates the exact defect this story fixes as a manual
workaround — after this change lands, that workaround becomes redundant (the automatic invalidation
would produce the same effect on its own), which is itself a form of implicit regression coverage:
if a future change accidentally breaks automatic invalidation, this specific test would still pass
(because of the manual call) while a *new* test (added by this story) that omits the manual call
would fail and catch the regression.

## R7: Two more caches share this defect, fed by the same writes (senior design review M2)

**Finding**: `apps/core-api/src/triggers/slack-secrets.ts` (`SlackWebhookSecrets`) and
`apps/core-api/src/triggers/pagerduty-secrets.ts` (`PagerDutyWebhookSecrets`) are two MORE
per-tenant, 60-second-TTL, in-process caches, each already carrying an `invalidate(tenantId): void`
method with **zero production callers** before this feature. Both hold webhook SIGNING SECRETS used
to authenticate INBOUND deliveries (`POST /triggers/slack/:slug`, `POST /triggers/pagerduty/:slug`)
— each file's own header comment states plainly that the cache is part of the security design, not
an optimization: the route is unauthenticated until the signature is checked, and the signature
cannot be checked without the cached secret. Revoking or rotating a Slack/PagerDuty connection today
leaves a forged-or-stale-signed delivery **accepted** for up to 60 seconds — the epic's own headline
defect, verbatim, on a different pair of caches fed by the exact same `PrismaConfigStore.save()`/
`.remove()` funnel this feature already hooks (R4). `spec.md`'s "the complete set that exists in the
system today for this surface" undercounted at 3 caches; the real count is 5.

**Decision**: Both classes register with the same `CredentialInvalidationHub` (R3) the same way
`TenantCredentialResolver` does — an additional, `@Optional()` constructor parameter, with the
registration call made once, in the constructor, closing over the instance's own (now-simpler)
`invalidate(tenantId)` method:

```ts
constructor(
  @Inject(CONFIG_STORE) private readonly store: ConfigStore,
  @Optional() @Inject(CREDENTIAL_CACHE_INVALIDATOR) invalidator?: CredentialCacheInvalidator,
) {
  invalidator?.register((tenantId, integrationId) => {
    if (integrationId === INTEGRATION_ID) this.invalidate(tenantId);
  });
}
```

Each class already has its own `INTEGRATION_ID` constant (`'slack'` / `'pagerduty'`) — filtering on it
inside the registered callback means each cache only reacts to writes for its own integration, exactly
matching the granularity `TenantCredentialResolver.invalidate()` already provides. Neither class needs
any change to its own module (`slack-bridge.module.ts` / `triggers.module.ts`) beyond nothing — the
hub is `@Global()`, and every existing unit test that constructs either class with `new
PagerDutyWebhookSecrets(store)` / an equivalent single-argument `SlackWebhookSecrets` construction
(confirmed live in `pagerduty-webhook.spec.ts`) is unaffected: the second parameter is optional and
simply resolves to `undefined`, so `invalidator?.register(...)` is a no-op.

**Rationale**: Same reasoning as R4's store-level hook, one layer further: a per-cache
`register()` call, driven by the SAME hub every write already funnels through, means neither
`SlackWebhookSecrets` nor `PagerDutyWebhookSecrets` needs its own bespoke wiring into
`IntegrationsService`/`BuzzConnectionService`/etc., and any FUTURE per-tenant cache fed by a
`ConfigStore` write inherits the same one-line fix.

**Scope note**: This closes the specific, epic-relevant gap the review named (M2) without expanding
this story into a general audit of every in-process cache in the codebase — the criterion applied is
the epic's own ("fed by the same ConfigStore.save()/.remove() writes this feature already hooks"),
not "every cache with a TTL."

## R8: Proving the hub is actually wired in the real app graph, not just unit-tested in isolation (senior design review M3)

**Finding**: With `@Optional()` injection, "wired correctly" and "silently absent" are
indistinguishable in every existing unit test — `PrismaConfigStore`, `SlackWebhookSecrets`, and
`PagerDutyWebhookSecrets` are all constructed with bare `new` in their specs, so the invalidator
argument is always `undefined` there. A test asserting "a stub invalidator was called" only proves the
call-site code is reachable, never that `AppModule`'s real, compiled graph actually resolves the token
to a real, populated hub — the same class of gap M1's `useExisting` bug would have shipped
undetected through, since every existing test constructs its subject directly rather than through
Nest's container.

**Decision**: A new spec, `apps/core-api/src/credential-invalidation-wiring.spec.ts`, living next to
`app-module-graph.spec.ts` (which already compiles the whole real `AppModule` and is the one place in
this codebase already proven to catch a real-DI-graph defect this class of bug produces — see that
file's own header). It reuses that file's `stubEnvironment()` pattern, compiles `AppModule` for real,
then:
1. Resolves `CREDENTIAL_CACHE_INVALIDATOR` from the compiled graph and asserts it is an actual
   `CredentialInvalidationHub` instance (not `undefined`) — proving the `@Global()` module is loaded
   and the token resolves outside of any hand-built testing module.
2. Asserts the hub's registrant count (`CredentialInvalidationHub.size`, a small test-only getter,
   matching the existing `size` getters on `SlackWebhookSecrets`/`PagerDutyWebhookSecrets`) is greater
   than zero — proving at least one real consumer (`TenantCredentialResolver`'s factory) actually
   called `register()` during real bootstrap, not merely that the token exists.
3. Resolves `CONFIG_STORE` and asserts it is a `PrismaConfigStore` instance, confirming the store that
   would call `invalidate()` in production is the one under test.

**Rationale**: This is the one test in the whole suite that exercises the actual failure mode M1 was
found by — a real `Test.createTestingModule({ imports: [AppModule] }).compile()` — rather than a
hand-constructed class. Had this test existed before the review, the `useExisting`/`@Optional()`
design's bootstrap deadlock would have hung this test to its own timeout on the first CI run, which is
exactly the signal `app-module-graph.spec.ts` already exists to provide for the *general* case; this
spec provides the same guarantee specifically for the invalidation wiring, since the general check
alone would only report "the module at index [n] is undefined" or (as M1 found) hang with no message
at all, neither of which points a future engineer at *this* feature specifically.

## Nit — precedent citation correction (senior design review)

The 2026-08-10/2026-09-11 drafts' Constitution Check and R3 cited `apps/core-api/src/realtime/
realtime.module.ts` as an existing `@Global()` precedent. Re-reading it during the 2026-09-11 review
pass shows it is a dynamic `register()`-returning `@Module({})` with **no** `@Global()` decorator —
the citation was wrong. Corrected precedent list (R3, rewritten): `flags/flags.module.ts`,
`kv/kv.module.ts`, `mail/mail.module.ts`, `analytics/analytics.module.ts`,
`worker/worker-realtime.module.ts`, plus the shared libs (`libs/config`, `libs/auth`,
`libs/persistence`, `libs/events`). Separately, `PrismaConfigStore` has no `Logger` instance today;
this feature adds one (`private readonly logger = new Logger(PrismaConfigStore.name)`), since the
invalidation failure-logging call (R5) needs it and it did not previously exist.
