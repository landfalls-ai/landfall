# Contract: `github` Source Plugin (`@landfall/signals`)

**Requirement**: FR-003, FR-005–FR-008, FR-013. Extends the existing read-only, credential-proxied
`SourcePlugin` contract (`specs/002-trigger-telemetry-sim/contracts/signals-query.md`) with a new
`source: 'github'` implementation. This document only specifies what's **new**; the envelope,
registry, graceful-degradation, and audit guarantees are inherited unchanged from that contract.

## Design principle: same raw pass-through as every other plugin

`raw` is GitHub's native REST/GraphQL response, verbatim. No cross-provider normalization, no
Landfall-invented diff/blame format — the investigator agent (and any generated dashboard widget
code) adapts to GitHub's own response shape, exactly as feature 002 already does for CloudWatch and
Datadog.

## Operations

| `operation` | `params` | `raw` shape (GitHub API called) |
|---|---|---|
| `searchCode` | `{ query: string, owner?, repo? }` | GitHub code search (`GET /search/code`, scoped by `org:` / `repo:` qualifier built from `owner`/`repo`). **File-level only — no line number** (research D12): `raw` includes `text_matches` fragments, not a line index. Locating a specific line is `searchCode` (find the file) followed by `getFileContents` + local text search (find the line) — two calls, not one. |
| `getFileContents` | `{ owner, repo, path, ref? }` | `GET /repos/{owner}/{repo}/contents/{path}` (`ref` defaults to the repo's default branch). |
| `listCommits` | `{ owner, repo, path?, since?, until?, sha? }` | `GET /repos/{owner}/{repo}/commits`. |
| `listPullRequests` | `{ owner, repo, state?, sort? }` | `GET /repos/{owner}/{repo}/pulls`. |
| `getPullRequest` | `{ owner, repo, number }` | `GET /repos/{owner}/{repo}/pulls/{number}` (+ `/files` for changed files). |
| `diffCommit` | `{ owner, repo, ref }` | `GET /repos/{owner}/{repo}/commits/{ref}` (includes `files[].patch`). |
| `getBlame` | `{ owner, repo, path, ref? }` | GraphQL `repository.object(...).blame` (REST has no blame endpoint). |
| `correlateDeploy` | `{ owner, repo, fromSha (or fromTimestamp), toSha (or toTimestamp) }` | `GET /repos/{owner}/{repo}/compare/{fromSha}...{toSha}` — `raw.commits` is the correlated commit list, `raw.files` the aggregate diff. |

Every `owner`/`repo` pair passed in `params` MUST be one the connection's installation is actually
scoped to (`SourcePlugin.invoke()` checks this before calling GitHub, mirroring the `repoMappings`
validation in `data-model.md` §1) — an out-of-scope repo is refused as a `partial` result with
`error: 'repository not in connection scope'`, never silently attempted.

## Tenant/connection scoping

Same rule as multi-account AWS (feature 046, `TenantContext.connectionId`): when a tenant has more
than one `github` connection, a read either names an explicit `connectionId` or is refused as
`ambiguous` — never guessed. Most incidents resolve the connection implicitly via a service's
`repoMappings` entry (which is itself connection-scoped), so this only surfaces when an agent
searches without a service/repo hint across a multi-connection tenant.

## Deploy correlation input

`correlateDeploy` accepts either explicit SHAs or timestamps because deploy markers arrive in
different shapes depending on the alerting signal (a CI/CD system may hand back a SHA directly; an
APM deploy-tracking event may only carry a timestamp). When only timestamps are given, the plugin
resolves `fromSha`/`toSha` via `listCommits` bounded by that window on the mapped repo's default
branch before calling `compare`. This spec does not define how a deploy marker is produced
upstream (spec Assumptions) — only how the plugin consumes one once available.

## Thin read path (agent-facing — corrected, research D3/D10)

The original version of this section cited `get_signal_catalog`/`query_signals` as existing
edge-bridge MCP tools. They are not — that citation was to `EDGE_AGENT_INTEGRATION.md` §9.1, a
design document for a not-yet-built MCP surface. What is actually reachable today, and what this
feature routes GitHub through:

```
GET  /o/:slug/plugins                                     # lists 'github' alongside 'datadog'/
                                                            #   'cloudwatch'/... once connected,
                                                            #   with its operations() descriptors
                                                            #   (apps/core-api/src/signals/
                                                            #   signals.controller.ts — already
                                                            #   generic, no GitHub-specific code)

POST /o/:slug/incidents/:id/plugins/:source/invoke         # { operation, params } → RawResult
                                                            #   (same controller — already generic)

query_signal_source (NEW, research D10)                    # { source: 'github', operation, params }
                                                            #   → RawResult, for the conversational
                                                            #   investigator agent specifically —
                                                            #   the diagnosis agent's existing tools
                                                            #   (query_metric/discover_metrics/
                                                            #   discover_log_groups) have a fixed
                                                            #   single-`resource`-string shape that
                                                            #   cannot carry GitHub's multi-field
                                                            #   params, so this feature adds ONE new,
                                                            #   deliberately generic tool rather than
                                                            #   a GitHub-specific one — every other
                                                            #   plugin (cloudwatch/datadog/coralogix)
                                                            #   becomes conversationally reachable
                                                            #   through it too, not just github.
```

Generated dashboard-widget code already reaches any registered plugin generically today via
`signals-data-proxy` and `WidgetRequestSchema`'s `{ source, operation, resource }` shape — that path
needed no new tool, only the plugin registration and the four wiring points named in research D3.
No GitHub-specific route or tool is introduced anywhere in this list — `query_signal_source` is the
one genuinely new addition, and it is provider-agnostic. Requires the `source:read` capability
(`data-model.md` "Capability model addition") in addition to whatever gates the underlying
endpoint/tool generally — a session without `source:read` sees every other connected source in
`GET /o/:slug/plugins` except `github`, exactly like it would for any other ungranted source.

## Rate limits (research D12)

GitHub App installations get roughly 5,000 REST requests/hour, but `searchCode` carries its own,
much tighter ~30 requests/minute limit — a 403 from either is not distinguishable from a plain
permissions failure by status code alone. `invoke()` MUST read GitHub's rate-limit response headers
(`x-ratelimit-remaining`, `x-ratelimit-reset`, `retry-after` when present) and include them in the
`RawResult.error` string (or an additive `rateLimited` field alongside `partial`/`error`) rather
than a bare "request failed" message, so a caller can distinguish "wait and retry" from "not
accessible" and avoid retrying straight into the limit.

## Read-only guarantee

The plugin has no method that can invoke a GitHub write endpoint — there is no `createFile`,
`createComment`, `mergePullRequest`, etc. in this contract, by omission, matching `SourcePlugin`'s
platform-wide "deliberately no write/mutation methods" rule. Enforcement does not rely on this
omission alone: the GitHub App installation itself is granted read-only permissions at the
credential level (research D6), so even a future bug that added a write-shaped call to this plugin
would still be refused by GitHub.
