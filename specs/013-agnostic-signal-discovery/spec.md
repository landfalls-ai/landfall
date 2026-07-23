# Feature Specification: Agnostic Signal Discovery

**Branch**: `013-agnostic-signal-discovery` | **Created**: 2026-07-23 | **Status**: Implemented (2 increments)
**Input**: Owner read-path correction — the agent must be agnostic to results: discover what telemetry
exists, query the chosen resource, get RAW data (never normalized); widgets build on whatever raw
shape returns. Drop the fixed resource catalog.

## User Scenarios
### US1 — Discover then query, raw (P1)
The agent maps available metrics / log groups / CloudTrail, picks the one it wants, queries it, and
receives the provider's RAW response unchanged. **Acceptance**: `listMetrics`/`describeLogGroups`/
`describeLogStreams` exist on the read proxy (raw passthrough); a `canDiscover` guard allows discovery by
(source, operation) only — no pre-listed resource; agent `discover_metrics`/`discover_log_groups` tools
return raw.
### US2 — No fixed catalog (P1)
A run can be scoped to ANY discovered resource; scope is a per-run signed allowlist, not a compile-time
enum. **Acceptance**: the credential wall resolves descriptor indices against `manifest.scope`; forged/
out-of-range indices fail closed; all engine adversarial/eval tests still pass.
### US3 — Pool of widgets, code from the raw shape (P1)
A fixed pool of widget types, but the widget is chosen + shaped from the ACTUAL raw payload — never
assuming a numeric-series structure. **Acceptance**: `classifyRaw`→`suggestWidgetType`→`extractForWidget`
handles metric-series/scalar/log-events/trail-events/metric-list/unknown; a log payload never becomes
fake numbers.

## Requirements
- FR-001: discovery ops on the read proxy (raw, no normalization). FR-002: `canDiscover` (source+op only).
- FR-003: dynamic per-run scope in the credential wall (drop global catalog); forged index fails closed.
- FR-004: raw-shape widget planner (pool + classify/suggest/extract), no structure assumption.
- FR-005: reads stay read-only + credential-proxied + tenant-scoped; RAW never normalized (owner directive).

## Success Criteria
- SC-001: 3+ raw shapes plan to the correct widget type + extract from that shape (7 planner tests).
- SC-002: 0 regressions in the 37 dashboard-engine tests after dropping the catalog.
- SC-003: discovery allowed without a pre-listed resource; source/op still scoped.

## Status
inc 1 (discovery ops + guard + agent tools) — MERGED PR #51. inc 2 (drop catalog + planner) — MERGED
PR #52. Remaining refinement (tracked in 014): wire the planner into `PanelHost.render` output so
non-numeric raw renders on the live path.
