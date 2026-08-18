# Data Model: GitHub Source Control Integration

Every entity below is either an **existing** Landfall structure being reused as-is, or an
**additive** extension to one (per `research.md` D1–D5). None require a new database table; all
persistence rides on the existing tenant-scoped, RLS-protected `ConfigStore` (secrets via
`SecretsBackend`) and the existing append-only incident timeline. **Revised during implementation
(research D13)**: one narrow migration IS introduced — a `SECURITY DEFINER` Postgres function
resolving a webhook's `installation.id` to a tenant, mirroring the existing
`landfall_resolve_tenant_by_slug` pattern. No table's shape changes and no new table is added; see
§9 below.

## 1. GitHub Connection *(spec: "GitHub Connection")*

An `IntegrationAdapter` registration (`id: 'github'`) plus its `ConfigStore` row — the same shape
every other provider (AWS, Datadog, …) already uses.

| Field | Type | Notes |
|---|---|---|
| `integrationId` | `'github'` | Fixed adapter id. |
| `connectionId` | `string` | Feature 046 multi-connection id; defaults to `'default'`, may be more than one per tenant (research D1). |
| `label` | `string?` | Admin-supplied display name (e.g. "Product org", "Infra org") — required once a tenant has >1 GitHub connection. |
| `orgLogin` | `string` | The connected GitHub organization's login/slug. Non-secret. |
| `installationId` | `string` (non-secret) | The GitHub App installation id. **Written only from the verified GitHub install callback** (an `installation_id` + a Landfall-minted `state` parameter checked on return) — never accepted from a client-supplied config body (research D2's isolation-surface correction). Not itself a credential; it is the pointer a platform-level App-auth component uses to mint a short-lived installation token on demand. |
| `repoMappings` | `{ service: string; owner: string; repo: string }[]` | FR-005 — additive config alongside the connection (research D4). Admin-curated. Edited only through the merge-preserving update in research D11 — never a whole-config overwrite. |
| `status` | `'connected' \| 'failed' \| 'disconnected'` | Standard `HealthResult.status` shape. |
| `lastVerifiedAt` | `string (RFC3339)?` | Set by `verify()`, reused for the existing health-freshness/stale-notify machinery (`health-freshness.ts`). |
| `docsPath` | `'integrations/github'` | FR-016 — links the connection UI to its setup guide. |

**No per-tenant credential is stored on this row at all** (research D2, revised from the original
design): there is no `installationTokenRef` field. The credential that can actually authenticate to
GitHub — the App's private key — is a single **platform-level** secret in `SecretsBackend`, shared
across every tenant's connections, injected into the adapter/plugin rather than looked up per
tenant. `installationId` is the only tenant-identifying value on this row, and it is non-secret by
itself (it grants nothing without the platform key). This is a genuinely different isolation shape
than every other provider in `libs/integrations` (which each store an independent per-tenant
secret) — see the Constitution Check row in `plan.md` for how this is reasoned about explicitly
rather than asserted away.

**Validation rules** (enforced in `verify()`, matching `VERIFY_BEFORE_SAVE` treatment given to
AWS/Datadog/Coralogix/Azure/GCP — research D1; `'github'` must be added to that literal `Set` in
`apps/core-api/src/integrations/integrations.service.ts`):
- `orgLogin` must resolve to a real GitHub org the installation actually covers (`GET
  /installation/repositories` includes at least one repo, or the org lookup succeeds) before the
  connection is persisted — a credential that cannot authenticate is refused at configuration time.
- `installationId` is accepted only from the verified install-callback flow described above; a
  `configure()` call attempting to set or change it any other way is rejected.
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
thrown exception — satisfies FR-013). Per research D12: `searchCode` returns file-level matches
only — no line number — so locating a specific line is a `searchCode` followed by a
`getFileContents` + local text search, not a single call; and a rate-limited `RawResult.error`
additionally carries whatever `x-ratelimit-remaining`/`x-ratelimit-reset`/`retry-after` GitHub
returned, so a caller can distinguish "wait and retry" from "not accessible."

## 5. Source-Control Finding *(spec: "Source-Control Finding")*

An ordinary `agent.finding` (diagnosis agent) or `edge.finding` (edge bridge — `EDGE_EVENT_TYPES.
finding = 'edge.finding'`) timeline event — **not** `finding.published`, a name that does not exist
anywhere in this codebase (research D5's correction). Its payload carries one additive, optional
field:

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
  permalink: string;         // resolved https://github.com/... URL, pinned to the commit SHA above
                              // (not a branch ref, so it stays valid even if the branch moves on;
                              // it can still 404 if the commit itself is later force-pushed away —
                              // see spec.md's edge case, unchanged by this)
}
```

`payload.codeRef?: CodeRef`. **This does not arrive for free** — both authoring paths whitelist
their payload fields today and would silently drop an unlisted `codeRef` (research D5). Three
explicit, additive schema edits are required, named in `plan.md`'s Project Structure:
`PostFindingInputSchema` and `AgentFindingPayloadSchema` (`libs/contracts/src/dto/agent.ts`) each
gain an optional `codeRef`, and `contributionEvent()`'s `'finding'`/`'note'` arms
(`libs/edge-consolidation/src/events.ts`) must explicitly pass `body.codeRef` through instead of
only `text`/`resource`/`provenance`. Once those three land, every *reader* of a finding (vetting
quorum/tally, timeline rendering, the manager brief) needs no change — they're generic today.

Absent for infrastructure findings; present for source-control findings, which is exactly what
FR-015 ("distinct, visibly-labeled category… on the shared timeline") keys off of for display, and
what FR-008 validates against. SC-003 is restated (see `spec.md`) as "a well-formed permalink
pinned to an immutable commit SHA" rather than "a working link," since link *resolution* depends on
GitHub-side history the finding itself doesn't control (the force-push edge case).

A code-fix **proposal** (FR-009) is the existing `propose_action` shape, similarly carrying an
optional `codeRef` naming the file/line it targets — it remains a proposal record only; nothing in
this feature adds a code-execution or write path.

## 6. Code Access Audit Entry *(spec: "Code Access Audit Entry")*

Not a new audit subsystem, but **not automatically every call either** — audit recording lives in
`SignalsService.recordInvoke` (`apps/core-api/src/signals/signals.service.ts`) and the widget-data
controller's own recording, not inside `PluginRegistry.invoke()` itself; a handful of existing
direct-registry callers (`slo-evaluator.service.ts`, `live-metrics.service.ts`, the incident
watcher) bypass both (research D3's correction). For `source: 'github'`, every call path this
feature adds — the widget-data proxy and D10's new `query_signal_source` agent tool — goes through
`SignalsService`, so it is captured `(source, operation, params, tenantId, actorId, timestamp)` for
provenance/audit/replay by construction. This is the spec's FR-012/User Story 5 Code Access Audit
Entry — a filtered view (`source = 'github'`) of the same audit trail every other plugin invocation
through `SignalsService` already produces. **Requirement, not just description**: the `github`
plugin must never grow a call site that reaches `PluginRegistry` directly, bypassing
`SignalsService` — doing so would silently create an unaudited code-access path, defeating FR-012.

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

**No per-tenant webhook secret exists** (research D8, corrected): a GitHub App has exactly one
webhook URL and one webhook secret, both configured once on the App at platform level — GitHub
cannot be told to call a per-tenant URL or sign with a per-tenant secret. The webhook secret is a
platform-scoped `SecretsBackend` entry (the same tier as D2's App private key), not a field on this
row. What ties an inbound, verified delivery to a tenant is `installation.id` in the payload,
looked up against `github` connections' `installationId` (§1) — the field removed here.

**Validation rules**:
- `deployCriticalWorkflows` entries must reference a repo already in the connection's granted
  scope (data-model.md §1) — cannot mark a workflow "deploy-critical" in a repo the installation
  was never granted.
- Both fields are edited only through the merge-preserving update in research D11.
- A webhook delivery with a missing or non-matching signature is rejected, against the platform
  App secret, before any tenant/rule lookup happens at all (FR-018) — signature verification is a
  precondition, not a fallback check, and (per research D8(c)) an unresolvable installation gets the
  **same** uniform 401 as a bad signature, never a distinguishing 404.

## 8. GitHub Trigger Event (transient, not persisted)

A `NormalizedTrigger`/`CanonicalTrigger`-shaped record with `source: 'github'` added to
`TriggerSourceSchema` (`libs/contracts/src/trigger-events.ts`) — **not** `libs/triggers/src/types.ts`'s
`TriggerSource` union, which is a separate, narrower vocabulary that does not type the actual
`incident.triggered` payload (research D8(b) corrects this; the two vocabularies' disagreement is
already tracked as story #320). Fields: `entity` (the affected service, resolved via the existing
`repoMappings`/service-mapping data when available, else the raw `owner/repo`), `severity` (a new
arm added to the per-source if-chain in `apps/core-api/src/triggers/resolve.ts`, whose own comments
already flag a missing arm as a repeat mistake — derived from the GitHub alert's own severity for
security-alert types; a fixed elevated severity for `workflow_run_failed`), `title`, `signal` (the
specific alert/workflow name), `receivedAt`, `raw` (the verified webhook payload — **redacted**
before persistence for `secret_scanning_alert`, per research D6/W1: secret type, repo, and alert
URL retained; matched-secret location/fragment fields dropped), and a new
`externalRef: { system: 'github', deliveryId: string, id: string }` field on the resulting
`incident.triggered` payload — the actual deduplication mechanism (research D8(c)): the controller
performs the same JSONB `externalRef` lookup `PagerDutyWebhookService` already does before creating
an incident. `similarity.ts` is a human-facing ranking aid, not a dedup mechanism, and is not relied
on here. Flows through the existing entity-resolution/severity/incident-creation pipeline otherwise
unchanged (FR-019).

## Capability model addition

FR-003/FR-004: a new default-deny capability, `source:read`, distinct from whatever gates today's
telemetry reads — source code is materially more sensitive than metrics/log telemetry (it can
contain secrets-adjacent logic, proprietary algorithms, embedded tokens), so it is not silently
bundled into an existing telemetry grant. **Where this is actually enforced, corrected**: the
`EDGE_AGENT_INTEGRATION.md` §7.4 capability model this was originally cited against (`signal:read`
alongside a `source:read`) is a design document for the not-yet-built edge-agent MCP surface, not
live code — today's real read paths (`GET/POST .../plugins`, and D10's new `query_signal_source`
diagnosis-agent tool) have no fine-grained per-capability grant layer at all, only session
membership. This feature is the first to add one: a `source:read` check gating specifically the
`github` source at whichever of those call sites is confirmed live at `/speckit.tasks` time (see
research D10) — deliberately not asserted more precisely here than that, since this document was
itself caught over-claiming an unverified mechanism once already in this pass. There is no
corresponding `source:write` capability anywhere in the model (research D6) — enforced at the
GitHub App's own granted permission set, not just at this capability layer.

## 9. The one migration: `landfall_resolve_github_installation` (research D13)

A `SECURITY DEFINER` SQL function, added by a real migration, structurally identical to the
existing `landfall_resolve_tenant_by_slug` (migration `0006_app_role`):

```sql
CREATE OR REPLACE FUNCTION landfall_resolve_github_installation(p_installation_id text)
RETURNS TABLE(tenant_id uuid, connection_id text)
LANGUAGE sql SECURITY DEFINER STABLE AS $$
  SELECT tenant_id, connection_id
  FROM integration_configs
  WHERE integration_id = 'github'
    AND non_secrets ->> 'installationId' = p_installation_id
  LIMIT 1
$$;

CREATE INDEX IF NOT EXISTS integration_configs_github_installation_id
  ON integration_configs ((non_secrets ->> 'installationId'))
  WHERE integration_id = 'github';
```

Table/column names confirmed against the real `integration_configs` Prisma model
(`libs/persistence/prisma/schema.prisma:813`): `tenant_id`, `integration_id`, `connection_id`,
`non_secrets` (`Json`, exactly `partitionSecrets()`'s non-secret output — `installationId` lives at
its top level per `data-model.md` §1). Runs as the table owner, so it sees past RLS, but exposes
only `(tenant_id, connection_id)` for a given `installationId` — nothing else about the row,
matching the slug resolver's narrow-exposure property exactly. The partial functional index keeps
the lookup indexed rather than a sequential scan (scoped `WHERE integration_id = 'github'` so it
costs nothing for every other provider's rows), since this runs on every webhook delivery.

**The same fallback `resolveTenantIdBySlug` uses is required here too**: dev/CI provision the
schema via `prisma db push`, which never runs raw-SQL migrations, so this function will not exist
there and every connection there runs as a superuser regardless (RLS not in force). The Node-side
caller must catch Postgres `42883 undefined_function` and fall back to a direct, unscoped query for
that case only — any other error must propagate rather than being treated as "not found."
