# Contract: GitHub Connection Lifecycle (`IntegrationAdapter`)

**Requirement**: FR-001, FR-002, FR-010, FR-011, FR-013, FR-016. Extends the existing
`IntegrationAdapter` port (`libs/integrations/src/types.ts`) with a `github` adapter — the same
port `AwsIntegrationAdapter`/`DatadogIntegrationAdapter`/etc. already implement.

## Adapter descriptor

```ts
{
  id: 'github',
  name: 'GitHub',
  capabilities: ['source-control'],   // new Capability union member, additive
  configSchema: {
    fields: [
      { key: 'orgLogin', label: 'GitHub organization', type: 'text', required: true },
      { key: 'installationId', label: 'App installation', type: 'text', required: true,
        help: 'Set automatically by the "Connect to GitHub" install flow — not hand-entered.' },
      { key: 'installationToken', label: 'Installation credential', type: 'secret', required: true },
    ],
  },
  docsPath: 'integrations/github',
}
```

The admin-facing flow is GitHub's own App-install UI (research D2), not a Landfall-hosted form for
`installationId`/`installationToken` — those two fields are populated by the install callback, not
typed in by the admin. `orgLogin` is confirmed (not chosen freely) from what the callback reports.

## `verify()`

| Given | Then |
|---|---|
| A fresh installation whose token can call `GET /installation/repositories` successfully | `HealthResult{ ok: true, status: 'connected', checkedAt }` — connection is persisted (FR-001). |
| An installation token that GitHub rejects (revoked, expired, wrong org) | `HealthResult{ ok: false, status: 'failed', detail }` — connection is **not** persisted; matches the existing `VERIFY_BEFORE_SAVE` behavior for AWS/Datadog/Coralogix/Azure/GCP (research D1). |
| GitHub API unreachable (network/outage) at verify time | `HealthResult{ ok: false, status: 'failed', detail: 'unreachable' }` — same refusal, not a silent "trust it anyway". |

A later, already-connected connection whose token GitHub has revoked upstream is caught by the
existing periodic health-check sweep (`health-freshness.ts`) and transitions `connected → failed`,
triggering the existing stale-notify email path (FR-013, User Story 5's third acceptance scenario)
— no new notification mechanism.

## Repo selection (FR-002)

Repo scoping happens **on GitHub's side**, at App-install time (the org admin picks "all
repositories" or specific ones in GitHub's own installation UI) — Landfall reads back whatever the
installation grants via `GET /installation/repositories` and never offers a Landfall-side "select
repos" control that could diverge from what GitHub actually granted. `repoMappings`
(`data-model.md` §1, FR-005) narrows *which of the granted repos an agent looks at for which
service* — a routing hint, not a second access-control layer; the installation's grant remains the
sole access boundary.

## Disconnect (FR-011)

| Action | Effect |
|---|---|
| Admin clicks "Disconnect" in Landfall | Connection row `status → 'disconnected'`; `installationTokenRef` cleared from `SecretsBackend`; `github` plugin removed from `PluginRegistry` for the tenant — `get_signal_catalog` no longer lists it, `query_signals{source:'github'}` returns `RawResult{partial:true, error:'No plugin connected for source: github'}` (the registry's existing not-found envelope, unchanged). |
| Admin uninstalls the GitHub App from GitHub's side directly (bypassing Landfall) | Next health check / next `verify()`-shaped call fails (installation token no longer valid); connection transitions to `'failed'`, admin notified — same path as any other upstream revocation (FR-013). Landfall does not need to be told; GitHub's own revocation is authoritative. |

Both paths converge on the same guarantee SC-006 checks: no code path remains that can reach a
disconnected/uninstalled repo, within the existing health-check cadence for the uninstall-from-
GitHub path, and immediately for the disconnect-in-Landfall path.

## Multi-connection (research D1)

A tenant may configure more than one `github` connection (e.g. two GitHub orgs), each with its own
`connectionId`, `orgLogin`, installation, and `repoMappings` — following the same
`resolveConnection`/`connectionId` pattern feature 046 established for AWS
(`specs/046-per-tenant-signal-integrations/contracts/connection-resolution.md`), reused verbatim
rather than redefined here.

## Docs (FR-016)

`docsPath: 'integrations/github'` resolves to `apps/docs/src/pages/integrations/Github.tsx`,
registered in `apps/docs/src/nav.ts` and the docs index card — the guide covers: what the GitHub
App requests (permissions: `contents:read`, `metadata:read`, `pull_requests:read` — no write scope,
per research D6), how to install it and pick repos, and how to set up a service→repo mapping.
