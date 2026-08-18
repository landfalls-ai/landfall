# Contract: GitHub Connection Lifecycle (`IntegrationAdapter`)

**Requirement**: FR-001, FR-002, FR-010, FR-011, FR-013, FR-016. Extends the existing
`IntegrationAdapter` port (`libs/integrations/src/types.ts`) with a `github` adapter — the same
port `AwsIntegrationAdapter`/`DatadogIntegrationAdapter`/etc. already implement.

**Revised 2026-08-18 post-review**: the original version of this contract modeled a per-tenant
`installationToken` secret field. That is not how GitHub Apps authenticate — see research D2. This
version reflects the corrected credential model.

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
    ],
  },
  docsPath: 'integrations/github',
}
```

No `secret`-typed field appears here at all — there is no per-tenant credential to collect. Both
fields are populated by the install callback, never typed in by the admin: `orgLogin` and
`installationId` are read from GitHub's redirect after the admin completes the App-install flow on
GitHub's own site, and `installationId` is accepted **only** when it arrives with a Landfall-minted
`state` parameter matching the one issued when the flow started (CSRF/binding check — this is the
one point in the flow an attacker could otherwise try to associate their own installation with a
victim tenant).

## Platform-level credential (research D2)

The GitHub App's private key (used to sign short-lived JWTs) and App ID live as a **single,
platform-scoped** `SecretsBackend` entry — not per-tenant, not on any `ConfigStore` row. A shared
"GitHub App auth" component, constructed once and injected into both the `IntegrationAdapter` and
the `SourcePlugin` (the way `AwsIntegrationAdapter` already receives its dependencies via
`IntegrationsService`'s constructor rather than owning credential material itself), does, on every
call: sign a JWT with the App's private key → exchange it for an installation access token scoped
to the given `installationId` (GitHub caps these at roughly one hour) → cache that token in memory,
keyed by `installationId`, until shortly before expiry. No installation access token is ever
persisted anywhere — it is minted on demand and held only in process memory.

## `verify()`

| Given | Then |
|---|---|
| A fresh `installationId` for which the platform App-auth component can mint a token and call `GET /installation/repositories` successfully | `HealthResult{ ok: true, status: 'connected', checkedAt }` — connection is persisted (FR-001). |
| An `installationId` GitHub rejects (uninstalled, wrong App, never existed) | `HealthResult{ ok: false, status: 'failed', detail }` — connection is **not** persisted; matches the existing `VERIFY_BEFORE_SAVE` behavior for AWS/Datadog/Coralogix/Azure/GCP (research D1; `'github'` must be added to that literal `Set`). |
| GitHub API unreachable (network/outage) at verify time | `HealthResult{ ok: false, status: 'failed', detail: 'unreachable' }` — same refusal, not a silent "trust it anyway". |

A later, already-connected connection whose installation has been removed upstream is caught two
ways: immediately via the `installation.deleted`/`installation_repositories.removed` webhook events
(research D8, routed as connection-state events, not incident triggers), and as a fallback via the
existing periodic health-check sweep (`health-freshness.ts`) for any case the webhook is missed —
transitioning `connected → failed` and triggering the existing stale-notify email path (FR-013,
User Story 5's third acceptance scenario) — no new notification mechanism, just an added, faster
trigger for the existing one.

## Repo selection (FR-002)

Repo scoping happens **on GitHub's side**, at App-install time (the org admin picks "all
repositories" or specific ones in GitHub's own installation UI) — Landfall reads back whatever the
installation grants via `GET /installation/repositories` and never offers a Landfall-side "select
repos" control that could diverge from what GitHub actually granted. If the admin chooses "all
repositories" on GitHub's side, the agent-visible scope is exactly that — every repo in the org, not
a Landfall-narrowed subset — because Landfall has no independent access-control layer over what the
installation itself grants; FR-002 is satisfied by *displaying* that scope accurately in Landfall,
not by Landfall re-restricting it. `repoMappings` (`data-model.md` §1, FR-005) narrows *which of the
granted repos an agent is routed to for which service* — a routing hint, not a second
access-control layer.

## Disconnect (FR-011)

| Action | Effect |
|---|---|
| Admin clicks "Disconnect" in Landfall | Connection row `status → 'disconnected'`; the `github` plugin is removed from the tenant's registered plugins — `GET /o/:slug/plugins` no longer lists it, and an invoke against it returns the registry's existing not-found envelope (`RawResult{ partial: true, error: 'No plugin connected for source: github' }`), unchanged. No secret is "cleared from `SecretsBackend`" here, because none was ever stored per-tenant (research D2) — disconnect only removes the tenant's `installationId` pointer; the App's platform-level key is untouched (it serves every other tenant). |
| Admin uninstalls the GitHub App from GitHub's side directly (bypassing Landfall) | The `installation.deleted` webhook (research D8) transitions the connection to `disconnected` immediately — this is the primary path, not a fallback. If that delivery is ever missed, the next `verify()`-shaped health check fails (the installation can no longer mint a token) and transitions the connection to `'failed'`, admin notified, converging on the same end state via the existing stale-notify path. |

Both paths converge on the same guarantee SC-006 checks: no code path remains that can reach a
disconnected/uninstalled repo, within roughly a second (the webhook path, now primary) rather than
"the next health check" (the fallback path only).

## Editing `repoMappings` and the incident-trigger rule (research D11)

`IntegrationsService.configure()` performs a whole-entry `store.save()`, and secret-adjacent values
are never returned to a client. A naive "PUT the whole connection config with an updated
`repoMappings`" would silently drop `installationId`. Edits to `repoMappings`
(`data-model.md` §1) and the incident-trigger rule fields (`data-model.md` §7) go through a
merge-preserving endpoint — `PATCH /o/:slug/integrations/github/connections/:connectionId/config` —
that reads the stored config, applies only the fields present in the request body, and re-saves the
merged result. Never a blind overwrite.

## Multi-connection (research D1)

A tenant may configure more than one `github` connection (e.g. two GitHub orgs), each with its own
`connectionId`, `orgLogin`, `installationId`, and `repoMappings` — following the same
`resolveConnection`/`connectionId` pattern feature 046 established for AWS
(`specs/046-per-tenant-signal-integrations/contracts/connection-resolution.md`), reused verbatim
rather than redefined here. Because the App's private key is platform-level and shared, adding a
second connection for a tenant costs nothing at the credential layer — it is purely a second
`installationId` pointer.

## Docs (FR-016)

`docsPath: 'integrations/github'` resolves to `apps/docs/src/pages/integrations/Github.tsx`,
registered in `apps/docs/src/nav.ts` and the docs index card — the guide covers, **with annotated
screenshots of each step**: what the GitHub App requests (permissions: `contents:read`,
`metadata:read`, `pull_requests:read` always, plus the optional security-alert/Actions read scopes
from research D6/W1 when incident-triggering is also enabled — no write scope, ever), how to
install it and pick repos, and how to set up a service→repo mapping.
