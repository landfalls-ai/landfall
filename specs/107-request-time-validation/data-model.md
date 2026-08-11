# Data Model: Re-validate provider URLs at the moment of the outbound request

No new persisted entity, no migration, no new Prisma model. This feature adds a re-validation
step inside two existing read paths; the only "model" it introduces is two small in-memory types
described below, neither of which is stored.

## `guardedFetch` (new, `libs/integrations` or `@landfall/net-policy` consumer)

A `typeof fetch`-shaped function — same signature `VerifyContext.fetchImpl` already declares
(`libs/integrations/src/types.ts:38`) — backed by `@landfall/net-policy`'s `safeFetch`. Not a
stored entity; a pure function value substituted as the new default for
`ctx.fetchImpl ?? guardedFetch` (today `ctx.fetchImpl ?? globalThis.fetch`) at the one adapter in
scope (`mock-adapter.ts`). Throws `SafeFetchError` (already defined by `@landfall/net-policy`,
re-exported per sibling story #332's contract) on a policy refusal — never returns a refusal
value, since both call sites already convert a thrown error into their existing graceful outcome
(research.md R2).

## Read-time refusal (not a new type — reuses `SafeFetchError`)

The outcome of a provider read path's target URL failing the address policy at read time. Carried
by the existing `SafeFetchError` class (`reason: FetchRefusalReason`, a message, and an optional
`addressReason`) — no new discriminated union, no new outcome enum. What differs feature-to-
feature is not the shape of the refusal but **where it surfaces**:

| Call site | How the throw is caught today | What the caller sees |
|---|---|---|
| `PluginRegistry.invoke()` (Datadog telemetry read) | `try/catch` around `plugin.invoke(...)`, already existing (`libs/signals/src/registry/registry.ts:79-101`) | `RawResult { partial: true, error: <message>, raw: undefined }` — the SAME shape any other source failure already produces |
| `IntegrationRegistry.runHealthCheck()` (mock adapter connectivity check) | `try/catch` around `adapter.verify(...)`, already existing (`libs/integrations/src/registry.ts:41-50`) | `HealthResult { ok:false, status:'failed', detail: <message> }` — the SAME shape any other verify() failure already produces |

This feature adds **zero new fields** to either `RawResult` or `HealthResult`. FR-009's "available
for operator-facing audit purposes" requirement is satisfied by the same `error`/`detail` string
every other failure already carries through these existing shapes — an operator reading a failed
health-check or a partial telemetry result already sees *some* reason today; this feature makes
that reason, when it is address-policy-shaped, a `SafeFetchError` message rather than a raw
Node `ECONNREFUSED`/DNS exception message, which is a *more* operator-legible failure, not a new
surface.

## Key Entities (from spec.md, mapped to code)

- **Provider read path** → `DatadogPlugin.invoke()` (via `PluginRegistry`) and
  `MockIntegrationAdapter.verify()` (via `IntegrationRegistry.runHealthCheck`). No new class;
  both already exist and are modified in place.
- **Read-time refusal** → a thrown `@landfall/net-policy` `SafeFetchError`, caught by
  infrastructure that already exists (table above). No new class.
