# Data Model: GitHub Source Control Integration

Every entity below is either an **existing** Landfall structure being reused as-is, or an
**additive** extension to one (per `research.md` D1–D5). None require a new database table; all
persistence rides on the existing tenant-scoped, RLS-protected `ConfigStore` (secrets via
`SecretsBackend`) and the existing append-only incident timeline. No migration is introduced.

## 1. GitHub Connection *(spec: "GitHub Connection")*

An `IntegrationAdapter` registration (`id: 'github'`) plus its `ConfigStore` row — the same shape
every other provider (AWS, Datadog, …) already uses.

| Field | Type | Notes |
|---|---|---|
| `integrationId` | `'github'` | Fixed adapter id. |
| `connectionId` | `string` | Feature 046 multi-connection id; defaults to `'default'`, may be more than one per tenant (research D1). |
| `label` | `string?` | Admin-supplied display name (e.g. "Product org", "Infra org") — required once a tenant has >1 GitHub connection. |
| `orgLogin` | `string` | The connected GitHub organization's login/slug. |
| `installationId` | `string` (secret-adjacent, non-secret) | The GitHub App installation id — identifies the install, not itself a credential. |
| `installationTokenRef` | secret reference | Opaque pointer into `SecretsBackend`; the short-lived installation access token (or the refresh material to mint one) — never a DB column, never returned by any read API (mirrors `partitionSecrets` in the existing framework). |
| `repoMappings` | `{ service: string; owner: string; repo: string }[]` | FR-005 — additive config alongside the connection (research D4). Admin-curated. |
| `status` | `'connected' \| 'failed' \| 'disconnected'` | Standard `HealthResult.status` shape. |
| `lastVerifiedAt` | `string (RFC3339)?` | Set by `verify()`, reused for the existing health-freshness/stale-notify machinery (`health-freshness.ts`). |
| `docsPath` | `'integrations/github'` | FR-016 — links the connection UI to its setup guide. |

**Validation rules** (enforced in `verify()`, matching `VERIFY_BEFORE_SAVE` treatment given to
AWS/Datadog/Coralogix/Azure/GCP — research D1):
- `orgLogin` must resolve to a real GitHub org the installation actually covers (`GET
  /installation/repositories` includes at least one repo, or the org lookup succeeds) before the
  connection is persisted — a credential that cannot authenticate is refused at configuration time.
- `repoMappings` entries must each reference a repository the installation is actually scoped to;
  a mapping naming a repo outside the installation's granted repos is rejected (cannot silently
  create an access path wider than what GitHub itself granted).

**State transitions**: `disconnected → connected` (successful install + `verify()`) → `connected →
failed` (a later health check fails, e.g. token revoked upstream — FR-013) → `connected|failed →
disconnected` (admin-initiated, FR-011: immediate, total revocation of agent access; existing
findings that already captured a permalink/SHA are untouched, per User Story 1's third acceptance
scenario).

## 2. Connected Repository *(spec: "Connected Repository")*

Not a separate stored row — it is one entry of the GitHub App installation's own granted-repos list
(`GET /installation/repositories`, read live from GitHub, not duplicated into Landfall's store) plus
whichever `repoMappings` entries reference it. Modeling it this way means Landfall is never the
source of truth for "which repos exist" — GitHub always is, which is what makes FR-002 (admin picks
repos) and FR-011 (disconnect revokes everything) trivially consistent: the installation's repo
grant *is* the access boundary.

| Field | Type | Notes |
|---|---|---|
| `owner` | `string` | From GitHub's own listing. |
| `repo` | `string` | From GitHub's own listing. |
| `mappedServices` | `string[]` | Derived: every `repoMappings` entry (across all connections for the tenant) pointing at this `owner/repo`. |

## 3. Service-to-Repo Mapping *(spec: "Service-to-Repo Mapping")*

See `repoMappings` on the GitHub Connection above — it is not an independent entity; it is a field
of the connection (research D4).

## 4. GitHub Source Plugin operations (`@landfall/signals`)

Not persisted data, but the runtime read contract new to this feature — the shape a `SourcePlugin`
advertises via `operations(): OperationDescriptor[]` and executes via `invoke()`. See
`contracts/github-signal-plugin.md` for the full contract; summarized here as the operation surface:

| Operation | Reads |
|---|---|
| `searchCode` | Code/text search scoped to the connection's granted repos (optionally narrowed to one repo). |
| `getFileContents` | A file's contents at a given ref (default: default branch). |
| `listCommits` | Commit history for a repo/path, optionally bounded by a time window or `since`/`until` SHAs. |
| `listPullRequests` | Recent/relevant PRs for a repo. |
| `getPullRequest` | One PR's detail (title, description, files, review state). |
| `diffCommit` | File-level, line-level diff for one commit or PR. |
| `getBlame` | Commit/author/PR attribution for a file's lines. |
| `correlateDeploy` | Given a deploy marker (SHA and/or timestamp) and a repo, the commits/PRs between the previous and current deploy. |

Every operation is `RawResult`-wrapped (GitHub's native REST/GraphQL response, un-normalized), is
tenant-scoped via `TenantContext` (optionally `connectionId`-scoped when a tenant has more than one
GitHub connection — same ambiguity rule as multi-account AWS, research D1), and degrades gracefully
per `PluginRegistry.invoke()` (a GitHub outage/rate-limit returns `partial: true` + `error`, never a
thrown exception — satisfies FR-013).

## 5. Source-Control Finding *(spec: "Source-Control Finding")*

An ordinary `finding.published` timeline event (feature 029's `ContextItemKind: 'finding'`) whose
payload carries one additive, optional field (research D5):

```ts
interface CodeRef {
  provider: 'github';
  owner: string;
  repo: string;
  ref: string;              // commit SHA the finding is anchored to
  path?: string;             // file path, when the finding is file/line-scoped
  lineStart?: number;
  lineEnd?: number;
  pullRequestNumber?: number;
  permalink: string;         // resolved https://github.com/... URL, captured at post time
}
```

`payload.codeRef?: CodeRef` on the existing finding payload. Absent for infrastructure findings;
present for source-control findings, which is exactly what FR-015 ("distinct, visibly-labeled
category… on the shared timeline") keys off of for display, and what FR-008/SC-003 ("100% of
agent-authored source-control findings include a working link") validate against.

A code-fix **proposal** (FR-009) is the existing `propose_action` shape, similarly carrying an
optional `codeRef` naming the file/line it targets — it remains a proposal record only; nothing in
this feature adds a code-execution or write path.

## 6. Code Access Audit Entry *(spec: "Code Access Audit Entry")*

Not a new audit subsystem — every `PluginRegistry.invoke()` call is already logged with `(source,
operation, params, tenantId, actorId, timestamp)` for provenance/audit/replay (see
`contracts/signals-query.md`: "Every `invoke` is tenant-scoped… and audited"). For `source:
'github'`, this existing audit record *is* the Code Access Audit Entry the spec's FR-012 and User
Story 5 describe — surfaced to the admin as a filtered view (`source = 'github'`) of the same
audit trail every other plugin invocation already produces, not a parallel logging path.

| Field | Type | Notes |
|---|---|---|
| `source` | `'github'` | |
| `operation` | `string` | One of the operations in §4. |
| `params` | `Record<string, unknown>` | Provenance only — not the raw response body. |
| `tenantId` | `string` | From `TenantContext`. |
| `actorId` | `string` | The investigator agent's accountable actor (human/agent identity per `EDGE_AGENT_INTEGRATION.md` §7.3). |
| `incidentId` | `string?` | When the invocation happened inside an incident investigation (the common case). |
| `at` | `string (RFC3339)` | |

## 7. Incident-Trigger Rule *(spec: "Incident-Trigger Rule")*

Additive config on the GitHub Connection (research D8), not a new table — same "lives on the
connection it belongs to" reasoning as `repoMappings` (D4).

| Field | Type | Notes |
|---|---|---|
| `enabledEventTypes` | `('code_scanning_alert' \| 'secret_scanning_alert' \| 'dependabot_alert' \| 'workflow_run_failed')[]` | FR-017 — which event types are permitted to open an incident. Empty by default (opt-in; connecting GitHub for code-browsing does not by itself enable triggering). |
| `deployCriticalWorkflows` | `{ owner: string; repo: string; workflowFile: string }[]` | Which workflow files count as "deploy-critical" for `workflow_run_failed` — a routine CI lint workflow failing is not incident-worthy; a tenant names the ones that are. |
| `webhookSecretRef` | secret reference | Opaque pointer into `SecretsBackend`; the shared secret GitHub signs webhook deliveries with (`X-Hub-Signature-256`). Generated by Landfall at connection time, given to GitHub during webhook setup — never a Landfall-chosen weak default. |

**Validation rules**:
- `deployCriticalWorkflows` entries must reference a repo already in the connection's granted
  scope (data-model.md §1) — cannot mark a workflow "deploy-critical" in a repo the installation
  was never granted.
- A webhook delivery with a missing or non-matching signature is rejected before any of the above
  is consulted (FR-018) — signature verification is a precondition, not a fallback check.

## 8. GitHub Trigger Event (transient, not persisted)

A `CanonicalTrigger` (`libs/triggers`) with `source: 'github'` — the additive `TriggerSource` union
member this feature introduces (research D8), following the exact precedent of `pagerduty` being
added to that same union. Not a new shape: `entity` (the affected service, resolved via the
existing `repoMappings`/service-mapping data when available, else the raw `owner/repo`),
`severity` (derived from the GitHub alert's own severity for security-alert types; a fixed
elevated severity for `workflow_run_failed`, since GitHub does not grade workflow-failure
severity itself), `title`, `signal` (the specific alert/workflow name), `receivedAt`, `raw` (the
verified webhook payload, retained for provenance). Flows through the existing
similarity/dedup/incident-creation pipeline unchanged (FR-019).

## Capability model addition

FR-003/FR-004: a new default-deny MCP capability, `source:read`, distinct from the existing
`signal:read` (§7.4 of `EDGE_AGENT_INTEGRATION.md`) — source code is materially more sensitive than
metrics/log telemetry (it can contain secrets-adjacent logic, proprietary algorithms, embedded
tokens), so it is not silently bundled into an existing telemetry grant; a session must be issued
`source:read` explicitly to reach the `github` plugin at all. There is no corresponding
`source:write` capability anywhere in the model (research D6) — enforced at the GitHub App's own
granted permission set, not just at this capability layer.
