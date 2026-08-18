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
| `searchCode` | `{ query: string, owner?, repo? }` | GitHub code search (`GET /search/code`, scoped by `org:` / `repo:` qualifier built from `owner`/`repo`). |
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

## Thin read path (agent-facing, no new tool names — research D3)

The plugin is reached through the **existing** edge-bridge tools:

```
get_signal_catalog          # lists 'github' alongside 'datadog'/'cloudwatch'/... once connected,
                             # with its operations() descriptors
query_signals                # { source: 'github', operation, params } → RawResult
```

No new MCP tool is introduced for reading. Requires the `source:read` capability (`data-model.md`
"Capability model addition") in addition to whatever scope already gates `query_signals` generally
— a session with `signal:read` but not `source:read` sees every other connected source in
`get_signal_catalog` except `github`.

## Read-only guarantee

The plugin has no method that can invoke a GitHub write endpoint — there is no `createFile`,
`createComment`, `mergePullRequest`, etc. in this contract, by omission, matching `SourcePlugin`'s
platform-wide "deliberately no write/mutation methods" rule. Enforcement does not rely on this
omission alone: the GitHub App installation itself is granted read-only permissions at the
credential level (research D6), so even a future bug that added a write-shaped call to this plugin
would still be refused by GitHub.
