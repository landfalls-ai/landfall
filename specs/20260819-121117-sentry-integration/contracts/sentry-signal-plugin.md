# Contract: Sentry Signal Plugin (Read-Only)

Reuses the existing generic signal-read path (`SignalsService`/`TenantPluginRegistry.invoke()` and
the investigator agent's `query_metric`/`discover_*` tools) — no new controller, route, or agent
tool. This contract documents `SentryPlugin`'s two operations.

## `operations()`

```ts
[
  {
    operation: 'listIssues',
    description: "Sentry project issues — GET /api/0/projects/{org}/{project}/issues/ (raw Sentry response array).",
    params: {
      projectSlug: 'Sentry project slug (defaults to the connection\'s configured default project)',
      query: 'Sentry search query, default "is:unresolved"',
      sort: 'date|new|trends|freq|user|inbox, optional',
      statsPeriod: 'e.g. "24h", "14d"; blank to disable',
      limit: 'max results (Sentry caps at 100)',
      cursor: 'pagination cursor, optional',
    },
  },
  {
    operation: 'listIssueEvents',
    description: "Sentry issue error events — GET /api/0/organizations/{org}/issues/{issueId}/events/ (raw Sentry response array, stack traces/tags/breadcrumbs, not performance/tracing data).",
    params: {
      issueId: 'Sentry issue id (required)',
      full: '"true" to include the complete event payload with stack traces',
      start: 'ISO-8601 start, optional',
      end: 'ISO-8601 end, optional',
      statsPeriod: 'e.g. "24h", alternative to start/end',
      environment: 'optional environment filter',
      per_page: 'max results (Sentry caps at 100)',
      cursor: 'pagination cursor, optional',
    },
  },
]
```

## `invoke(operation, params, ctx) → RawResult`

- Always returns `rawResult('sentry', operation, params, <Sentry's JSON response verbatim>)` — no
  normalization, no reshaping (spec FR-010).
- A non-2xx Sentry response throws `Error('Sentry HTTP <status> for <path>')`; `PluginRegistry.invoke()`
  catches this at a higher layer and returns the platform-wide degraded envelope
  (`{ partial: true, error: <message> }`) — satisfies the spec's "Sentry's own 404 surfaced verbatim"
  edge case without any Sentry-specific error handling in this plugin.
- `dispatch()` contains only `GET` requests — structurally read-only (spec FR-011); there is no
  code path that could resolve/assign/mutate a Sentry issue.
- **Privacy note**: `listIssueEvents` called with `full: 'true'` returns Sentry's complete event
  payload verbatim — stack traces, breadcrumbs, and request/user context, which can include PII.
  This is a deliberate, recorded choice (not an oversight): raw passthrough is this plugin's whole
  contract (FR-010), and every other automated trigger/read source in this codebase already retains
  its raw data unredacted. The docs guide's operation reference states this explicitly.

## Discovery contract (constitution v1.2.0 item 2 / spec FR-012/FR-013)

- **Reachable automatically once configured.** The moment an org has a `connected` Sentry
  `IntegrationConfig` row, `TenantCredentialResolver.buildRegistry()`'s new `source === 'sentry'`
  arm resolves it into a live `SentryPlugin`; `TenantPluginRegistry.listFor(tenantId)` then includes
  it in that org's capability catalog with no additional wiring.
- **Invisible when unconfigured.** `createPluginRegistry()`'s `if (config.sentry) register(...)`
  guard means an org with no Sentry connection never has `sentry` registered at all — the catalog
  omits it entirely, matching every other optional source (spec FR-013).
- **Zero agent-side change.** `libs/diagnosis-agent/src/tools.mjs`'s `TOOL_NAMES` list and its
  `query_metric`/`discover_*` tool schemas take `source`/`operation` as free strings and route
  generically through `ports.data.query`/`ports.discover` — verified directly against live source
  (research.md Decision 8), not assumed. No file under `libs/diagnosis-agent/**` changes for this
  feature.
