# Research: Withhold a Known-Failing Telemetry Source From the Investigator

No `NEEDS CLARIFICATION` markers were left in the spec. This file records what was verified in
the source tree during planning — two findings materially reshaped where the fix lands relative
to the story's own text.

## R1: Where does the health check belong — in `resolveConnection` or one layer above it?

**Decision**: One layer above. `resolveConnection`/`describeResolution` in
`libs/integrations/src/connection-resolver.ts` stay untouched. The health check is added inside
`TenantCredentialResolver.build()` (`apps/core-api/src/signals/tenant-credential-resolver.ts`),
immediately after `store.get()` returns the full entry (which already carries
`lastHealthStatus` — `libs/integrations/src/config-store.ts:28`) and before `buildRegistry()` is
called.

**Rationale**: `resolveConnection` answers a single, pure question — "given these candidates and
an optional requested id, which ONE connection is this?" — and its own header explicitly frames
that as the whole of its job ("a nine-row truth table"). Health is a different, orthogonal axis
(liveness over time, not identity), matching epic #324's own framing: *"a different surface from
the six open integration epics... this one concerns a connection's liveness over time."*
Layering the check on top, rather than widening `resolveConnection`'s candidate-filtering logic,
keeps that pure function's contract exactly as documented and testable in total isolation — and
means the "which connection" answer (used for the admin-facing listing, FR-007/SC-004, which
must show a failing connection unchanged) stays completely separate from the "is it fit to
read" answer.

**Alternatives considered**: Filtering `stored` to exclude failing rows before calling
`resolveConnection` — **rejected**. This would silently change `resolveConnection`'s ambiguity
math (e.g. two connections, one failing, one healthy, named explicitly by the failing one's id →
today `unknown-connection` after filtering, when the real, more useful answer is "this exact
connection exists and is unhealthy" — the story's own priority for a *distinguishable* reason
(FR-005) is best served by resolving identity first, then checking fitness, exactly as the
chosen design does).

## R2: Does `configuredSources()` — the function the story's own text names — have real callers?

**Decision**: Fix it anyway, for the reason below, but the story's premise needed correcting
first. `apps/core-api/src/signals/tenant-credential-resolver.ts`'s `configuredSources()` is
verified, by an exhaustive repo-wide grep (`configuredSources(` across every `.ts`/`.mjs`/`.js`
file, `node_modules` excluded), to have **zero callers anywhere in the tree** — not in
production code, not in a test. It is effectively dead code today.

The actual, live gate the investigator agent's discover/read path uses is
`TenantPluginRegistry.listFor()` (`apps/core-api/src/signals/tenant-plugin-registry.ts:82-104`,
079's per-connection capability enumeration), which calls `resolver.resolve(tenantId, source,
connectionId)` **per configured connection** and `continue`s past anything that doesn't resolve
`'ok'`. Because R1's fix lands inside `build()` (which every `resolve()` call reaches),
`listFor()` inherits the correct exclusion **with zero code change of its own** — the exact
"reuse, verified by reading the code" pattern this codebase's history favors (compare feature
056's harness-adapter reuse, feature 042's OAuth-SDK adoption).

**Rationale for fixing `configuredSources()` anyway**: the spec's SC-001 describes "the
agent-visible capability set" behaviorally, and this function's own docstring still claims to be
"the sources this organization has actually configured... FR-033's capability set" — a claim
that is currently false for the unhealthy case even though nothing calls it today. A future
caller (there is no reason to assume none will ever exist — it is a natural, more direct
alternative to `listFor()`'s per-connection fan-out for a caller that only wants source names) must
inherit correct behavior, not a landmine. The fix there is the same shape as `configuredSources()`
already has: after `resolveConnection` returns `'ok'` for a source, look up that connectionId's
row in the already-fetched `stored` list and skip pushing the source if `lastHealthStatus ===
'failed'`.

**Alternatives considered**: Deleting `configuredSources()` as dead code — **rejected**, out of
scope for this story and a larger, separate cleanup; also risks removing a documented capability
some future caller may reasonably expect to exist.

## R3: Does the discover/query gate (`live-data.ts`) need to change for User Story 3?

**Decision**: Yes, with a narrow, regression-gated addition. `buildLiveDataPorts`'s `offers()`
helper (`apps/core-api/src/diagnosis/live-data.ts:216-217`) today only asks a boolean question
("is this source in `listPlugins()`'s result?") and both `query()`/`discover()` respond to a
`false` answer with one hardcoded string, `` `not-configured: this organization has no "${source}"
connection"` ``, **regardless of the real refusal reason** — verified by reading `resolve()`'s
four existing non-`'ok'` outcomes (`not-configured`, `ambiguous`, `unknown-connection`,
`invalid-config`) and confirming none of their distinguishing detail reaches this message today.
This is a **pre-existing simplification, not a regression this story introduces** — but the
story's own AC ("distinguishable reason at the agent's discovery/resolve boundary... follow the
existing shape of `SourceResolution`'s reason strings") requires it to be no longer true for the
one new case this story adds.

The chosen fix is deliberately narrow: replace the boolean `offers()` with a lookup that also
asks *why* a source is unavailable ONLY when it matters — i.e., only the new `unhealthy` case
gets its distinguishing message surfaced; every one of the four pre-existing outcomes keeps its
exact current hardcoded string, verified against the pinned literal-string assertions already in
`live-data.spec.ts:224,353,400,470,479,483`.

**Rationale**: `TenantPluginRegistry.invoke()` already carries a refusal's `reason` field
verbatim into its `partial`/`error` envelope (`tenant-plugin-registry.ts:140-142`, unchanged by
this feature) — so an EXPLICITLY-addressed read (naming a real, failing connection id) already
gets the distinguishable reason today, automatically, once R1 lands. The gap is specifically the
PRE-CHECK gate in `live-data.ts`, reached before an explicit connection is even named, which is
the one place the agent's ordinary "may I read source X" question is answered — and per the
story's title ("must not be offered... and to tell me why one is missing") this is exactly the
boundary that needs to speak.

**Alternatives considered**: Leaving `live-data.ts` unchanged and considering User Story 3
satisfied by `TenantPluginRegistry.invoke()`'s existing pass-through alone — **rejected**; the
agent's actual discover/query flow goes through `live-data.ts`'s pre-check FIRST (see
`query()`/`discover()`'s own comments: *"Refused BEFORE the registry... an unconfigured source
is not merely a read that fails — it is a read that is never attempted"*), so a request naming
no connection id (the common case) would never reach `invoke()`'s reason at all, leaving User
Story 3 unmet for the case it actually describes.

## R4: `configuredConnections()` — does it need a change?

**Decision**: No change. `configuredConnections()` (`tenant-credential-resolver.ts:224-241`,
079's per-connection listing feeding the admin UI and `listFor()`'s enumeration source) lists
every *configured* connection regardless of health — and per FR-007/SC-004 that is exactly
correct: it is what the administrator-facing surface reads from, and a failing connection must
stay visible and editable there. `listFor()` itself calls `configuredConnections()` to get the
candidate list, then calls `resolve()` per connection (which now excludes failing ones) — so the
admin-visible listing and the agent-visible listing correctly diverge starting from the same
source data, exactly as the story requires.

## R5: Cache placement

**Decision**: No new cache. The health check lands inside `build()`, which is already called
only on a cache miss inside `resolve()` (the existing 60-second `CREDENTIAL_CACHE_TTL_MS`-bound
`this.cache` in `TenantCredentialResolver`) — a fresh health outcome takes effect on the same
schedule any other configuration change already does (FR-008/FR-010's existing design), with no
additional per-tenant state to manage or invalidate.

**Alternatives considered**: A dedicated, shorter-TTL cache just for health outcomes — **rejected**,
unnecessary complexity for a value that already rides an existing cache with an already-accepted
bound, and would introduce exactly the kind of second bespoke cache epic #324's own Constitution
Check section already rejected a heavier mechanism (Temporal, a K8s CronJob) in favor of reusing
what's there.
