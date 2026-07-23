# Next spec (seed for /speckit-specify) — 013 agnostic-signal-discovery

**The owner's read-path correction.** The agent must be able to be **agnostic to the results**: discover
what telemetry exists, pick the log group / metric / CloudTrail it wants, query it, and get **RAW data
back (never normalized)** — and widgets build on whatever raw series/logs came back.

Today's gap: the read proxy (`libs/signals` CloudWatch plugin) does RAW passthrough but only **query**
ops against a resource you already know (`getMetricData`, `getMetricStatistics`, `filterLogEvents`,
`lookupEvents`, …). There are **no discovery ops**, and feature-005 widgets are bound to a **fixed
resource catalog** (`SOURCES`/`OPERATIONS`/`RESOURCES` enum). Both must change.

Must include:
- **Discovery operations (raw passthrough)** on the read proxy:
  - CloudWatch `ListMetrics` (map available metrics: namespace/name/dimensions),
  - CloudWatch Logs `DescribeLogGroups` (+ `DescribeLogStreams`) (map available log groups),
  - (CloudTrail discovery is `LookupEvents`, already present).
  Return the provider's RAW response — **no normalization** (owner directive).
- **Agent discovery tools** in the diagnosis agent + the edge bridge: `list_metrics`, `list_log_groups`
  (and keep `list_plugins` to enumerate sources+ops). Flow: discover → pick → `query_*` → raw → build a
  widget on that raw series/logs.
- **Drop the fixed resource catalog**: the widget path (feature 005 `abi.ts` catalog + `widget-request.ts`
  mapper) must accept an **arbitrary discovered resource identifier** (namespace/metric or log-group),
  not a hard enum. The credential wall still enforces tenant/scope, but scope becomes a per-run allowlist
  derived from what's connected/discovered, not a compile-time enum. Widgets build on raw results
  agnostic to shape.

Guardrails (unchanged): reads stay READ-ONLY + credential-proxied + tenant-scoped; RAW, never normalized;
untrusted returned content is data; the WASM sandbox + signed-module pipeline still gate widget code.
Constitution I/II/IV/VII.

Pattern: extend `libs/signals` with discovery ops (raw) + add agent/edge discovery tools; refactor the
005 catalog to a dynamic per-run scope. Pure discovery/normalization-free mappers are jest/node-testable
(the gate). **Owner-supervised** — do not normalize returned data; do not collapse the raw shape.

EXCLUDES: 014 agent debt, 015 integration tests, 016 egress mocks, 017 deploy validation (later backlog).
