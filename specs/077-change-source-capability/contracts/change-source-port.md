# Contract: the change-source read port

This is an internal TypeScript interface contract (no HTTP/wire contract changes — the existing
`GET /o/:slug/integrations?capability=<Capability>` REST contract is reused unmodified, now simply
accepting `change` as a valid `capability` query value per FR-002).

## `ChangeSourceRead` (new — `libs/integrations/src/change-source.ts`)

```ts
import type { EntityRef, RawResult, TenantContext } from '@landfall/signals';

/**
 * A provider-agnostic read: "changes affecting `entity` within `window`."
 * Returns the provider's raw payload in the existing RawResult envelope — no
 * cross-provider normalization (feature 013 FR-005). Implementations MUST NOT
 * leak provider-specific vocabulary (log groups, substring matching, etc.)
 * into this interface — that belongs to the implementation, not the contract.
 */
export interface ChangeSourceRead {
  getChanges(
    entity: EntityRef,
    window: { startMs: number; endMs: number },
    ctx: TenantContext,
  ): Promise<RawResult>;
}
```

**Preconditions**: `ctx.tenantId` identifies an organization; `entity` is the incident's resolved
entity (as already produced by `SignalsService.resolveContext`).

**Postconditions**:
- On success, `RawResult.raw` is the provider's own, unmodified payload; `RawResult.source` /
  `operation` / `params` describe exactly what was read (provenance, Constitution IV).
- On a degraded read (timeout, auth failure, provider error), `RawResult.partial === true` and
  `RawResult.error` is set — the caller MUST NOT interpret this as "no changes."
- This interface never throws; failures are represented in the returned `RawResult`, matching
  every existing `SourcePlugin`/`PluginRegistry` contract in `@landfall/signals`.

**Implementations** (this story ships exactly one):

- `CloudWatchLogChangeSource` — wraps the existing `filterLogEvents` + substring-match logic
  (moved out of `WatcherService.evaluateChange`), driven by a `ChangeSourceQuery` resolved per
  entity (see `data-model.md`) instead of the single hardcoded literal.

Future implementations (GitHub, LaunchDarkly, generic CloudEvents webhook — epic #284's remaining
stories) implement this same interface with zero change to it.

## Capability listing (existing contract, no shape change)

`GET /o/:slug/integrations?capability=change` — uses the existing `IntegrationRegistry.describe()`
filter (`libs/integrations/src/registry.ts:29`) with `capability` now accepting `'change'` as a
valid value. Response shape (`IntegrationDescriptor[]`) is unchanged; this is purely a new valid
value for an existing enum-typed query parameter.

## Change-read outcome (new, internal — not a new REST endpoint)

Surfaced through two existing call sites, not a new route:

1. **Agent discovery port** (`SignalsService` / `TenantPluginRegistry` family) — gains a way to
   report `change: 'not-connected'` distinctly from an empty/absent entry, alongside the existing
   `listPlugins`/`configuredSources` capability listing (FR-007).
2. **Watcher observation** (`WatcherService.evaluateChange`) — internal only; the outcome decides
   whether/what to append, per the existing `change.detected` append contract (unchanged).
