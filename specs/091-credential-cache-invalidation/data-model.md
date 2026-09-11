# Data Model: Invalidate the resolved-credential cache on save and on remove

No migration, no new Prisma model, no new database table, no change to any persisted row shape.
Every entity below is in-process, transient state — the whole feature is about correctly clearing
it, not storing anything new.

**2026-09-11 refresh**: the `cache` key format below is corrected against a re-read of the live
`TenantCredentialResolver.key()` (it is keyed by **source**, not `integrationId` — see
research.md R2); the `CREDENTIAL_CACHE_INVALIDATOR` consumer is retargeted from
`IntegrationsService` to `PrismaConfigStore` (see research.md R4).

**2026-09-11 senior design review rewrite (M1/M2/M3/S1/S3)**: the `useExisting: TenantCredentialResolver`
binding this section originally described DEADLOCKS Nest bootstrap (empirically reproduced against
this repo's real `@nestjs/core@11.1.28` — research.md R3) and is fully replaced below by a
dependency-free hub. Two more caches (`SlackWebhookSecrets`/`PagerDutyWebhookSecrets`, research.md R7)
are now registrants too, and the port file moves next to `config-store.token.ts` (S3).

## `CredentialCacheInvalidator` (port — `apps/core-api/src/integrations/credential-cache-invalidator.token.ts`, zero imports, S3)

| Member | Type | Notes |
|---|---|---|
| `register(callback)` | `(CredentialInvalidationCallback) => void` | Called once by each cache that wants to hear about a save/remove — `TenantCredentialResolver`'s factory, `SlackWebhookSecrets`, `PagerDutyWebhookSecrets` (research.md R3/R7). |
| `invalidate(tenantId, integrationId)` | `(string, string) => void` | Synchronous — no I/O, no promise. Called from `PrismaConfigStore`, in a `finally` block around `save()`/`remove()`'s existing write (S1, research.md R4) — not only on success. Broadcasts to every registered callback, catching each individually so one broken registrant cannot stop the others. |

`CredentialInvalidationCallback = (tenantId: string, integrationId: string) => void`.

## `CredentialInvalidationHub` (new class — `apps/core-api/src/integrations/credential-invalidation-hub.ts`) — the M1 fix

A plain `@Injectable()` with **zero constructor parameters**, implementing the port above by holding
a `Set<CredentialInvalidationCallback>`. This is the entire fix for the empirically-reproduced
bootstrap deadlock: a provider with no dependencies of its own cannot sit on a construction-order
cycle, no matter what injects it or what it is injected into (research.md R3 has the full mechanism).
Exposes a `size` getter (test/wiring-proof seam, M3, mirroring the existing `size` getters on
`SlackWebhookSecrets`/`PagerDutyWebhookSecrets`).

## `CREDENTIAL_CACHE_INVALIDATOR` (DI token)

An injection token (a `Symbol`, matching the existing convention of `CONFIG_STORE`) bound via
`{ provide: CREDENTIAL_CACHE_INVALIDATOR, useClass: CredentialInvalidationHub }` in a `@Global()`
module with **no `imports` array of its own** (unlike the rejected `useExisting` design, the hub
needs nothing from `TenantSignalsModule`).

**Consumers** (all `@Optional()`, all additive — no existing constructor argument order changes):
- `PrismaConfigStore`'s constructor takes it as a new, final, `@Optional()` parameter. Every existing
  call site constructing it with its original 3 arguments (`prisma`, `secrets`, `config`) is
  unaffected; the 4th resolves to `undefined` outside the full app graph.
- `TenantCredentialResolver` itself is **never** injected with this token and never depends on it —
  `TenantSignalsModule`'s existing `useFactory` provider takes the token as one more optional
  `inject: [...]` entry and calls `hub.register(...)` imperatively, after constructing the resolver
  (a plain method call, not a DI edge — research.md R3).
- `SlackWebhookSecrets`/`PagerDutyWebhookSecrets` each take it as a new, final, `@Optional()`
  constructor parameter and register a callback filtered to their own `INTEGRATION_ID` (research.md
  R7). Every existing single-argument construction (`new PagerDutyWebhookSecrets(store)`) is
  unaffected.

## Existing entities this feature reads and clears, unchanged in shape

- **`TenantCredentialResolver.cache`** (existing `Map<string, CacheEntry>`, `tenant-credential-resolver.ts:207`): keyed
  `` `${tenantId}|${source}|${connectionId}|${accountId}` `` — **by `source`, not `integrationId`**
  (`:283`; corrected in this refresh, see research.md R2 for why the original draft had this wrong).
  This feature adds no new key shape — `invalidate(tenantId, integrationId)` maps `integrationId` to
  its serving source(s) via `sourceMap()`, then performs a prefix match on the existing key format
  per source and deletes matching entries; it does not change what a key looks like or what a
  `CacheEntry` holds.
- **`TenantCredentialResolver.sourceCache`** (existing `Map`, `:211`): one entry per tenant, keyed by
  a fixed sentinel (`TenantCredentialResolver.key(tenantId, '*sources*', '')`). `invalidate()`
  deletes the tenant's single entry unconditionally (any integration change could affect which
  sources resolve) — unchanged from the original draft.
- **`TenantCredentialResolver.connectionsCache`** (existing `Map`, `:216-219`, added by feature 079 —
  verified live during research, R1): one entry per tenant, keyed by a fixed sentinel
  (`key(tenantId, '*connections*', '')`). `invalidate()` deletes the tenant's single entry
  unconditionally, for the same reason as `sourceCache` — unchanged from the original draft.

## `invalidate()`'s internal source fan-out (new, corrected in this refresh)

Not a stored entity — a derivation performed at call time, using the resolver instance's own
`sourceMap()` (`this.factories.sourceToIntegration()`), never the module-level default-registry-only
`sourcesForIntegration()` free function (research.md R2 explains why the instance method must be
used instead: a resolver may be constructed with a non-default `SourcePluginFactoryRegistry`, and
the free function would silently miss sources on one). For a single-source integration (e.g.
`datadog`, `github`, `buzz`) this fan-out is exactly one source and behaves identically to prefix-
matching on the integration id directly — which is why the bug in the original draft (research.md
R2) went unnoticed until a multi-source integration (`aws`) was specifically checked.

## Validation / invariants (traced to FRs and edge cases)

- `invalidate(tenantId, integrationId)` called with a pair that has nothing cached — for any of its
  fanned-out sources, or no sources at all (e.g. `EGRESS_FLAG_ID`, which no factory registers as an
  `integrationId` — research.md R4) — is a no-op: no error, no side effect beyond a (missing)
  delete (Edge Case: a revocation of a never-resolved connection). Note this is narrower than "any
  reserved connection id": `aws-role-draft.service.ts` writes the real `integrationId: 'aws'` (only
  its *connectionId* is reserved), so a draft write DOES invalidate real cached `aws`-backed
  resolutions for that tenant — a harmless, conservative side effect (research.md R4), not a true
  no-op.
- `invalidate()` never touches a `cache`/`sourceCache`/`connectionsCache` entry belonging to a
  different `tenantId` (FR-003/SC-003) — enforced by every prefix always beginning with the exact
  `tenantId` string, never a substring or pattern that could cross a tenant boundary (e.g. tenant id
  `"acme"` must not match a stored key for tenant id `"acme-2"` — the prefix match includes the
  trailing `|` separator specifically to prevent this class of collision).
- `invalidate()` never touches a `cache` entry belonging to a different **source** under the same
  tenant, even one served by the same integration as a source the caller cares about, unless that
  source is genuinely among the ones `sourceMap()` reports for the given `integrationId` (FR-003's
  scoping applies at the source level, not just the tenant level, precisely because of the
  many-sources-per-integration case R2 documents).
- `invalidate()` throwing (in principle; it performs no I/O today) must never propagate out of
  `PrismaConfigStore.save()`/`.remove()` and must never cause the underlying row/secret write —
  already completed by the time `invalidate()` runs — to be treated as failed (FR-006/SC-005). This
  guarantee now protects every one of the five write paths that call `PrismaConfigStore` (research.md
  R4), not just `IntegrationsService`'s two.
- `CREDENTIAL_CACHE_TTL_MS` is untouched — its value, its meaning, and every existing consumer of it
  are unchanged (FR-007).
