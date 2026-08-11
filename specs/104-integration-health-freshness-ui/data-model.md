# Data Model: Integration Health Freshness in the UI

No database entity, migration, or API contract is introduced by this feature (FR-007). The only
"model" is a small, pure client-side derivation from fields the API already returns.

## Existing input (unchanged)

`Provider` (`apps/web/src/api/integrations.ts:13-26`) — already declares everything needed:

| Field | Type | Source |
|---|---|---|
| `configured` | `boolean?` | Whether the connection exists at all (gates whether a health badge renders — FR-009) |
| `lastHealthStatus` | `'connected' \| 'failed' \| null` | The last recorded check's pass/fail outcome |
| `lastHealthCheckAt` | `string?` (ISO timestamp) | When that check ran — used to compute the displayed age |
| `healthFreshness` | `'never' \| 'fresh' \| 'stale'` | The API's own classification (`healthFreshness()`, `libs/integrations/src/health-freshness.ts`) of how old `lastHealthCheckAt` is against the 24h window |

## New derived type (client-side only)

```ts
// apps/web/src/features/integrations/health-badge.ts
export type HealthBadgeState = 'fresh' | 'stale' | 'failing' | 'never';

export interface HealthBadge {
  state: HealthBadgeState;
  /** Human-readable relative age, e.g. "4m ago", "41d ago". Present for 'fresh'/'stale' only. */
  ageLabel?: string;
}
```

### Derivation rules (pure function, no I/O, no Date.now() inside — `now` is a parameter for testability)

1. **`lastHealthStatus === 'failed'`** → `state: 'failing'`, no age. Failure demotes
   regardless of `healthFreshness`, because a failed check is a fact about *now*, not about
   staleness (mirrors the sibling story #328's stated rule that only a recorded failure may
   change how a connection is treated — this story only affects display, not availability, but
   keeps the same precedence for the same reason: a failure fact must not be diluted by an age
   label).
2. **`lastHealthStatus == null` (never recorded)** → `state: 'never'`, no age. This is
   independent of what `healthFreshness` says (it will also be `'never'` in this case, but the
   badge does not need to inspect it once `lastHealthStatus` is absent).
3. **`lastHealthStatus === 'connected'` and `healthFreshness === 'fresh'`** → `state: 'fresh'`,
   `ageLabel` computed from `lastHealthCheckAt`.
4. **`lastHealthStatus === 'connected'` and `healthFreshness === 'stale'`** → `state: 'stale'`,
   `ageLabel` computed from `lastHealthCheckAt`.

No case computes or hardcodes a millisecond threshold — the fresh/stale split is read directly
from the API's `healthFreshness` field (FR-006).

### Age label derivation (pure, `nowMs` injectable)

Given `ageMs = max(0, nowMs - parse(lastHealthCheckAt))` (matching the clamping-to-zero behavior
`healthFreshness()` itself already uses for clock-skew/future timestamps):

- `< 60_000` → `"<1m ago"`
- `< 3_600_000` → `"{n}m ago"`
- `< 86_400_000` → `"{n}h ago"`
- else → `"{n}d ago"`

## State transitions

None — this is a pure, stateless render-time derivation recomputed from whatever `Provider` the
API returned on the current fetch. There is no client-side state machine and nothing is
persisted or cached beyond the existing data-fetching hook (`useIntegrations`).
