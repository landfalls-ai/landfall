# Research: Integration Health Freshness in the UI

No `NEEDS CLARIFICATION` markers were left in the spec — every design question the story raised
had either an existing in-tree precedent or a reasonable default. This file records what was
verified in the source tree during planning, since the story's own design constraints already
pointed at the exact lines.

## R1: What does the API already return, and is anything missing?

**Decision**: Nothing new is needed from the API. `listProviders` (`apps/core-api/src/integrations/integrations.service.ts:172-181`) already returns, per provider:

```ts
lastHealthCheckAt: c?.lastHealthCheckAt ?? null,
lastHealthStatus: c?.lastHealthStatus ?? null,
healthFreshness: healthFreshness(c?.lastHealthCheckAt ?? null, now).freshness, // 'never' | 'fresh' | 'stale'
```

and the web client's `Provider` type (`apps/web/src/api/integrations.ts:13-26`) already declares
all three fields. Verified: no field is typed-but-unpopulated — `integrations.service.ts:98-99`
spreads `lastHealthCheckAt`/`lastHealthStatus` from the stored config row onto the API-facing
shape whenever they exist.

**Rationale**: The story is explicit that "nothing needs computing — it is already computed and
thrown away." Confirmed by reading the full call chain from database read to HTTP response.

**Alternatives considered**: Re-deriving freshness in the client from a raw `lastHealthCheckAt`
timestamp — **rejected**, since FR-006 requires the client render the API's own classification
rather than recompute the threshold, and the API's `healthFreshness()` is already the single
source of truth for the 24h window (`libs/integrations/src/health-freshness.ts:6`).

## R2: What is the exact current render site, and are there others?

**Decision**: `apps/web/src/features/integrations/IntegrationsPanel.tsx`'s `CatalogCard`
(`:48-50`) is the **only** place in `apps/web` that reads `provider.lastHealthStatus` or
`provider.healthFreshness` — verified by `grep -rn "lastHealthStatus\|healthFreshness"
apps/web/src`, which returns exactly the type declaration plus this one render site.

`ProviderDetail.tsx` was checked because it is the other component in the same feature
directory and does render something called `health` — but that `health` state (declared at
`:34`, rendered at `:152-157`) is the **live, ephemeral** result of the "Test connection" button
a user clicks while editing config, before saving (`Health & {testing?}`, from the
`healthCheck()` API call, not from `Provider`). It has no persisted timestamp and no freshness
question — it was just run. It is out of scope for this story.

**Rationale**: Confirms FR-008 ("wherever integration health is currently shown ... both the
catalog list view and any per-provider detail view") resolves to a single component change,
since there is no second persisted-health render site today.

**Alternatives considered**: Extending `ProviderDetail.tsx`'s ephemeral test-connection result to
also show a freshness badge — **rejected** as out of scope; that surface already communicates
"this was just tested, right now" which is definitionally fresh, and conflating it with the
persisted freshness badge would blur two different facts the story is at pains to keep separate
(FR-004).

## R3: What visual vocabulary already exists for a "stale" badge?

**Decision**: Reuse the existing `Badge`/`Tone` design-system primitives
(`apps/web/src/ds/Badge.tsx`, `Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'`
from `apps/web/src/ds/Chip.tsx:3`) rather than inventing new visual language. Map:

| Badge state | Tone | Precedent |
|---|---|---|
| `fresh` (healthy, within window) | `success` | `StatusDot`'s existing `success` tone for "healthy"/"Configured" |
| `stale` (healthy, outside window) | `warning` | `StagingPanel.tsx:114-117`'s `warning`-toned stale badge with an age (`stale · evidence {minutes(...)} old`) — the exact in-app precedent the story cites |
| `failing` (last check did not pass) | `danger` | Existing failing-state convention elsewhere in the app (e.g. `ProviderDetail.tsx`'s `integ-health--bad`) |
| `never` (no check recorded) | `neutral` | `OrgMemoryPanel.tsx`'s `statusTone('deleted') → 'neutral'` — the existing "nothing to report yet" convention |

**Rationale**: `warning` for `stale` and not `danger` is the load-bearing choice the spec calls
out (FR-004): stale must not read as failing. `success` for `fresh` matches the existing
`Configured`/healthy convention already in `CatalogCard`. `neutral` for `never` matches the
existing "not yet" convention rather than a warning color, since a brand-new connection with no
check yet is not evidence of a problem.

**Alternatives considered**: A dedicated new `Tone` value for `stale` distinct from the existing
`warning` — **rejected**, unnecessary: `warning` already carries the right semantic weight
("passed, but look at it") and reusing it keeps the badge vocabulary consistent with
`StagingPanel.tsx`'s stale-evidence badge elsewhere in the same app.

## R4: How should "age" be displayed?

**Decision**: A coarse, human-readable relative duration — minutes for anything under an hour,
hours under a day, days beyond that — following `StagingPanel.tsx:36-38`'s `minutes(ms)`
precedent (`${Math.round(ms / 60000)}m`), generalized to also emit `h`/`d` units so a
months-old stale check reads as (e.g.) "41d ago" rather than an unreadable five-digit minute
count (an edge case the spec calls out explicitly).

**Rationale**: Matches FR-002/FR-003 ("display the age ... e.g. '4m ago'") and the spec's edge
case that a very old check must still render legibly.

**Alternatives considered**: A relative-time library (e.g. `date-fns`) — **rejected**, a
one-function pure helper is simpler than a new dependency for three unit thresholds (Principle I
— buy/adopt only for capabilities that justify the dependency; this doesn't).

## R5: Test harness

**Decision**: Jest, following the existing `apps/web` convention for a presentational pure
helper plus a component smoke test — `OrgMemoryPanel.test.tsx`'s `statusTone` unit-test block is
the direct precedent: a `describe('healthBadgeState', ...)` block asserting all four states plus
the freshness-window boundary and future-timestamp edge cases named in the spec, run via
`renderToStaticMarkup` (no jsdom) for any component-level assertion, matching this app's
existing "no jsdom" convention (`OrgMemoryPanel.test.tsx`'s header comment explains why:
`import.meta` in the real API client is incompatible with Jest's node environment).

**Rationale**: Satisfies FR-006's "the client computes no thresholds of its own" as a testable
property directly (the unit tests feed it the API's already-classified `healthFreshness` value,
never a raw timestamp to threshold against) and SC-002 ("zero connections render an unqualified
✓ healthy for a stale check") as a fixture-driven assertion.

**Alternatives considered**: Adding React Testing Library + jsdom for full interaction tests —
**rejected**, out of proportion for a presentational badge with no interactive state; the
existing no-jsdom Jest convention already covers what this feature needs to prove.
