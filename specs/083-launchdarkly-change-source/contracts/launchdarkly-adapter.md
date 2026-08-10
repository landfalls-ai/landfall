# Contract: `LaunchDarklyIntegrationAdapter`

Implements `IntegrationAdapter` (`libs/integrations/src/types.ts`). This document specifies the adapter's external behavior, not its internal implementation.

## `verify(config, ctx): Promise<HealthResult>`

**Input**: `{ apiKey: string, projectKey: string, environmentKey: string }`

**Behavior**:
1. If `apiKey`, `projectKey`, or `environmentKey` is missing/empty → `{ ok: false, status: 'failed', detail: '<field> required' }` (mirrors every other adapter's early-validation shape, e.g. `coralogix-adapter.ts`'s `apiKey required` check).
2. Otherwise, call the narrowest LaunchDarkly Audit Log read that proves the key works (research.md R3) — e.g. `GET https://app.launchdarkly.com/api/v2/auditlog?limit=1`, `Authorization: <apiKey>` header, via `ctx.fetchImpl ?? globalThis.fetch`.
3. `401`/`403` → `{ ok: false, status: 'failed', detail: 'LaunchDarkly: API key rejected (401/403)' }`.
4. Any other non-2xx → `{ ok: false, status: 'failed', detail: 'LaunchDarkly HTTP <status>' }`.
5. 2xx → `{ ok: true, status: 'connected', detail: 'LaunchDarkly API key valid' }`.
6. Network/thrown error → `{ ok: false, status: 'failed', detail: <error message> }`.

**Never**: calls any endpoint capable of mutating a flag, a project, or an environment. Never requires a scope broader than audit-log read.

## The `change`-capability read method (shape defined by story #285's `ChangeSourceRead` port)

Once #285's port exists, this adapter implements its read contract with LaunchDarkly-specific behavior:

- **Input**: a time window (`from`, `to`) and the tenant's resolved connection config (`apiKey`, `projectKey`, `environmentKey`).
- **Behavior**:
  1. Query LaunchDarkly's Audit Log API for entries in `[from, to]`, scoped to `projectKey`.
  2. For each entry, determine its environment. If it does not match the connection's configured `environmentKey`, exclude it (FR-006/User Story 1 Scenario 2) — this is a filter, not a rejection of the whole read.
  3. If an entry's environment cannot be determined at all, include it but mark it as unknown-environment (FR-007) rather than silently dropping it or assuming it matches.
  4. Return matching entries in a `RawResult` envelope (feature 013 FR-005), each carrying: timestamp, flag key, environment (or unknown marker), and actor (or absent/system marker) — verbatim from LaunchDarkly, unnormalized (FR-005).
  5. On a degraded read (rate limit, pagination failure, transient error), return/throw a distinguishable "degraded" outcome (FR-012) — never a silent empty result indistinguishable from "no changes."
- **`changeType`**: this adapter declares a **static** `changeType: 'config'` as adapter-level metadata (analogous to the pre-#285 `MonitoredChangeSource.changeType` field, one value per source, not computed per entry) — a LaunchDarkly connection is always a config-type source, so this is a fixed property of the adapter, not a per-entry classification decision. The correlation mechanism (#285/#287) reads this static declaration when assembling a `change.detected` event; this adapter itself does not need to know about `ChangeDetectedPayloadSchema`'s full shape, only to expose this one fixed value (FR-004). Everything else about the entry (flag key, environment, actor, timestamp) stays raw and unclassified, per the "raw passthrough" boundary (feature 013 FR-005).

## Structural guarantee (FR-008/SC-003)

No function in `launchdarkly-adapter.ts` constructs a request to any LaunchDarkly endpoint under `/api/v2/flags/*` (or any other mutating path). A CI-enforced structural test (e.g. a source-grep or an allow-listed-endpoint check) asserts this holds, mirroring the pattern used elsewhere in this codebase for "no code path can do X" guarantees (e.g. feature 056's "no Prisma client reachable" check).
