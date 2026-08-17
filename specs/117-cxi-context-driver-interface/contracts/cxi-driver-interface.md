# Contract: `ContextDriver` (CXI-1, in-process TypeScript)

This is CXI-1's contract in the form this feature actually ships: an in-process TypeScript interface, not a gRPC/`.proto` service (that is CXI-2, explicitly out of scope — FR-014). Two implementations conform to it: `PostgresContextDriver` (`apps/core-api/src/edge/postgres-context-driver.ts`) and `InMemoryContextDriver` (`libs/cxi/src/in-memory-driver.ts`). The full type shapes live in `data-model.md`; this document states the BEHAVIORAL contract each method must satisfy, verified by `libs/cxi/conformance/conformance-suite.ts` against both.

## `capabilities(): DriverCapabilities`

- MUST be synchronous and side-effect-free.
- MUST accurately reflect what the driver actually does — a capability claimed here that the conformance suite cannot verify true is a conformance FAILURE (spec Acceptance Scenario 2 under US3), not a warning.

## `append(scope, event, idempotencyKey, expectedSeq?): Promise<AppendResult>`

- **Ordering**: the returned `seq` MUST be unique and strictly increasing per `(tenantId, incidentId)` across every call this driver's `append()` produces — no two `append()` calls in the same scope ever return the same `seq`, regardless of concurrent callers. **Corrected during planning (research.md R1/R6): NOT necessarily dense.** For a driver where other write paths ALSO produce events in the same scope (the Postgres driver — every other domain's `IncidentsService.appendEvent()` call), a gap between two of THIS driver's own returned seqs is expected and correct, not a bug — the conformance suite asserts DENSITY only among a batch of `append()` calls made back-to-back with nothing else writing in between (a baseline-relative check), never "the Nth append has seq N-1" in absolute terms.
- **Idempotency (FR-004)**: calling `append()` twice with the SAME `(scope, idempotencyKey)` — even with a different `event` payload on the second call — MUST return the ORIGINAL `{seq, version}` and MUST NOT create a second durable row. This MUST hold under genuine concurrency (N simultaneous calls with the same key resolve to exactly one winner; SC-003). **A driver satisfies this by serializing concurrent same-key calls (e.g. a per-key lock held for the whole check-then-write operation) — a plain "check, then write, then reconcile" ordering is NOT sufficient and is a known-broken shape (research.md R3 documents the exact bug this closes).**
- **Conditional append**: when `expectedSeq` is supplied and the driver declares `logConditionalAppend: true`, a STALE `expectedSeq` (the log has moved since the caller last read it) MUST be rejected with a distinguishable error (a conflict, not a generic failure) so the caller can re-read and retry — it MUST NOT silently succeed at a different seq than the caller expected. A driver that declares `logConditionalAppend: false` MAY ignore `expectedSeq` entirely; a caller relying on it against such a driver gets no ordering guarantee beyond the base append guarantee.
- **Isolation**: an append scoped to tenant A MUST be invisible to every subsequent `read()`/`head()` call scoped to tenant B, unconditionally (SC-004), regardless of `nativeTenantIsolation`.
- **Unknown/cross-tenant scope**: `append()` against an `incidentId` that does not exist under `scope.tenantId` (whether it genuinely does not exist, or exists under a DIFFERENT tenant) MUST throw a distinguishable NotFound-shaped error, identically for both cases — this is a deliberate, single mechanism satisfying both "an unknown incident is refused" and "a cross-tenant write is refused" (research.md R9), never two separately-implemented checks that could disagree.

## `read(scope, opts?): Promise<DriverEvent[]>`

- Returns events strictly ordered by `seq` ascending. **NOT necessarily dense** — see `append()`'s note; a driver whose scope receives events from write paths OTHER than this driver's own `append()` (the Postgres driver, in production) will show gaps, and that is correct, not a defect.
- `opts.sinceSeq` supplied ⇒ only events with `seq > sinceSeq`; omitted ⇒ the full timeline for that scope.
- MUST NOT return an event from any other `(tenantId, incidentId)` scope, ever (SC-004) — a request scoped to tenant A reading tenant B's incident MUST return an empty array or a refusal, never partial or full content, for BOTH shipped drivers regardless of `nativeTenantIsolation`.
- **Unknown/cross-tenant scope**: same NotFound-shaped error as `append()` (research.md R9) — this is what preserves feature 116's existing `GET .../context/frame|delta|search` 404-on-unknown-incident behavior through the refactor; a bare "empty array" for this specific case would be a silent behavior change (404 → 200) and is NOT what this contract requires. An empty array is reserved for a scope that genuinely EXISTS and genuinely has zero events (or zero events past `sinceSeq`).
- Every event previously returned by a successful `append()` for this scope MUST eventually be visible here (no silent drops).

## `head(scope): Promise<HeadResult>`

- `seq`/`version` MUST equal the highest `seq` that has ever been visible via `read()` for this scope (`-1` if the scope has no durable events yet) — not necessarily the highest `seq` THIS driver's own `append()` has produced (see `read()`'s density note). This MUST NEVER decrease across calls for the same scope, and MUST NEVER change as a result of a `setPresence()` call (FR-006, FR-007 — presence is never mistaken for durable knowledge).
- `freshnessMs` MUST be `>= 0` and MUST reflect time elapsed since the most recent event's `occurredAt`, or `0` when the scope has no events.
- Same NotFound behavior as `read()`/`append()` for an unknown/cross-tenant scope.

## `setPresence(scope, record, ttlMs): Promise<void>` / `listPresence(scope): Promise<PresenceRecord[]>`

- `setPresence` MUST NOT throw on a transient underlying-store failure — presence is explicitly best-effort (FR-007, matching feature 116's own "fail-as-miss, never fail-closed" precedent); a caller that needs to know whether the write actually landed must call `listPresence` afterward, not rely on `setPresence` resolving successfully as proof.
- A record written by `setPresence` MUST appear in a same-scope `listPresence()` call made before `ttlMs` has elapsed, and MUST NOT appear in one made sufficiently after `ttlMs` has elapsed (TTL expiry, FR-007).
- `listPresence` MUST NOT return a record from any other scope (same isolation requirement as `read()`).
- A driver that does not support presence at all (declares `presence: false`) MAY implement `setPresence` as a no-op and `listPresence` as always returning `[]` — CXI-1 ships no such driver, but the conformance suite MUST skip (not fail) the presence battery for one that declares this honestly, and MUST fail a driver that claims `presence: true` but does not actually retain/expire records correctly (spec Acceptance Scenario 3 under US3).

## Errors

CXI-1 does not adopt gRPC canonical codes (that machinery is CXI-2's `.proto`-defined transport). For this in-process TypeScript form, each violation above throws a distinguishable JavaScript `Error` subclass — `ContextDriverConflictError` for a stale `expectedSeq`, `ContextDriverNotFoundError` for an unknown/cross-tenant scope on `append`/`read`/`head` (research.md R9 — this one IS thrown to the caller; a cross-scope or unknown-incident request is a normal, expected outcome the caller must handle, not a bug in the driver) — exact class names are an implementation task (`tasks.md`), not fixed by this contract document; the conformance suite asserts on OBSERVABLE BEHAVIOR (a conflict is distinguishable from success; an unknown/cross-tenant scope throws distinguishably from a genuinely-empty result), not on a specific class name or message string, so a future out-of-process driver (CXI-2) translating gRPC codes into JS errors does not need to match today's exact class names.

## What is explicitly NOT part of this contract (later work, named so it is not silently assumed in-scope)

- `Space` (create/delete/snapshot/restore a `ContextSpace`) — CXI-1 has exactly one space per incident, created implicitly on first write; no explicit provisioning API ships in this feature.
- `Semantic` (meaning-based search) — the existing keyword-search fallback in `RoomStateService.search()` stays entirely app-level, operating on `read()`'s output; it is not a driver primitive in CXI-1 (research.md's own framing: a missing capability's fallback lives in the application, per the architecture doc).
- Any durable `edge.`-prefixed event written by a service OTHER than `EdgeService` — concretely, `edge.provisional` (written by `join-before-create.resolver.ts`/`provisional-sweep.service.ts` via `IncidentsService.appendSystemEvent`) and `edge.ticket.redeemed` (written by `EdgeShareService` via `IncidentsService.appendEvent` directly — a second member of this excluded class, named explicitly post-merge after Fable's review found the original list incomplete). `read()` still returns both (they are part of the full timeline), but `append()` in this feature is wired only from `EdgeService`'s own callers and never produces either (research.md R11). Moving either OTHER module's write path onto this contract too is a separate, later scope decision, not part of CXI-1.
- `Feed`/`Subscribe` (a push change-feed) — the existing `/realtime` socket broadcast (`presence.updated`, and the existing durable-event realtime fan-out `IncidentsService.appendEvent()` already does) is unchanged and does not go through `ContextDriver`; a driver-level push primitive is CXI-2+.
- Any gRPC transport, `.proto` definition, `CXI_ENDPOINT`, or out-of-process driver.
