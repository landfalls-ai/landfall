# Contract — Connection resolution (FR-023)

`resolveConnection(connections, requestedId?) -> ConnectionResolution`

Pure. No I/O. No clock. Total over its inputs. `connections` is the tenant's configured connections
for **one** provider, in any order.

| # | `connections` | `requestedId` | result |
|---|---|---|---|
| 1 | `[]` | — | `not-configured` |
| 2 | `[a]` | — | `ok(a)` |
| 3 | `[a, b]` | — | **`ambiguous([a,b])`** — never a guess |
| 4 | `[a, b]` | `b` | `ok(b)` — an explicit id always wins |
| 5 | `[a]` | `a` | `ok(a)` |
| 6 | `[a]` | `z` | **`unknown-connection(z)`** — an error, **not** a fallback to `a` |
| 7 | `[]` | `z` | `unknown-connection(z)` — the request named something; say so |
| 8 | `[a,b]` | `z` | `unknown-connection(z)` |
| 9 | `[a(unconfigured)]` | — | `not-configured` — a row with `configured=false` is not a connection |

Row 3 and row 6 are the two the whole requirement exists for. Row 6 in particular: falling back to
`a` when `b` was asked for and no longer exists is exactly FR-024's "silently reading the wrong AWS
account", which the spec calls the worst outcome available.

`candidates` in row 3 is sorted, so the refusal message is deterministic.

## How each outcome surfaces

| resolution | on a telemetry read | at the widget-data endpoint | at the integrations API |
|---|---|---|---|
| `ok` | the read proceeds | the fetch proceeds | — |
| `not-configured` | `RawResult{partial:true, error:'not-configured: …'}` — distinguishable from a provider outage (FR-004) | `409` | provider listed as not configured |
| `ambiguous` | `RawResult{partial:true, error:'ambiguous: 2 connections …'}` | `409` | `400` on a read that must name one |
| `unknown-connection` | `RawResult{partial:true, error:'unknown-connection: …'}` | `409` | `404` |

Nothing here throws past the registry: FR-019 requires the existing `partial` + `error` envelope to
be unchanged, and the spec's Assumptions confirm that envelope is "the established way telemetry
reads degrade, so a configuration failure has somewhere sensible to land".

An **unconfigured source is not reached in the first place** on the normal path (FR-033) — it is
absent from `listFor(tenantId)`, so the agent is never told it exists. Everything in this table is
defence in depth.
