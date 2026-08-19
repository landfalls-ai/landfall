# Contract: Sentry Connection Lifecycle

Reuses the existing generic integration-connection endpoints (`apps/core-api/src/integrations`) —
no new controller or route. This contract documents the Sentry-specific `configSchema` and `verify()`
behavior that plugs into those existing endpoints.

## `configSchema` (`SentryIntegrationAdapter.configSchema`)

```json
{
  "fields": [
    { "key": "authToken", "label": "Auth token", "type": "secret", "required": true,
      "help": "A Sentry Internal Integration token or Organization Auth Token (Authorization: Bearer)." },
    { "key": "orgSlug", "label": "Organization slug", "type": "text", "required": true,
      "help": "Your Sentry organization's slug, e.g. acme-inc." },
    { "key": "projectSlug", "label": "Default project slug", "type": "text", "required": false,
      "help": "Used when a read request doesn't name a project explicitly." },
    { "key": "apiBase", "label": "API base override", "type": "url", "required": false,
      "help": "Leave blank for Sentry Cloud (sentry.io). Set only for a self-hosted Sentry instance." }
  ]
}
```

## `verify(config, ctx) → HealthResult`

**Request** (against `config.apiBase || 'https://sentry.io'`):

```
GET /api/0/organizations/{orgSlug}/?detailed=0
Authorization: Bearer {authToken}
```

**Response mapping:**

| Sentry response | `HealthResult` |
| --- | --- |
| `authToken` or `orgSlug` missing | `{ ok: false, status: 'failed', detail: '<field> required' }` — no network call |
| HTTP 200 | `{ ok: true, status: 'connected', detail: 'Sentry organization "<orgSlug>" verified' }` |
| HTTP 401 | `{ ok: false, status: 'failed', detail: 'Sentry auth token rejected (401)' }` |
| HTTP 403 | `{ ok: false, status: 'failed', detail: 'Sentry auth token lacks required scope (403)' }` |
| HTTP 404 | `{ ok: false, status: 'failed', detail: 'Sentry organization "<orgSlug>" not found (404)' }` |
| Other non-2xx | `{ ok: false, status: 'failed', detail: 'Sentry validate HTTP <status>' }` |
| Network/timeout error (thrown) | `{ ok: false, status: 'failed', detail: '<caught error message>' }` |

## Persistence contract (unchanged generic behavior, reused)

- `'sentry'` is added to `VERIFY_BEFORE_SAVE` in `integrations.service.ts` — a connection is only
  ever persisted with `configured: true` / `lastHealthStatus: 'connected'` after a successful
  `verify()` call above; a failed verify never partially saves (spec FR-002/FR-003, User Story 1
  Acceptance Scenarios 1-2).
- `'sentry'` is **not** added to `SINGLE_CONNECTION_PROVIDERS` — an org may configure more than one
  Sentry connection via the existing `connectionId` mechanism (plan.md Decision 5).
- Re-verification: the existing generic "re-check health" action on a stored connection re-runs
  `verify()` unchanged (spec FR-004).

## Consumers

- `apps/web/src/features/integrations/ProviderDetail.tsx` renders the form from `configSchema` above
  — no Sentry-specific frontend code.
- `apps/core-api/src/signals/tenant-credential-resolver.ts`'s `buildRegistry()` reads the same stored
  `authToken`/`orgSlug`/`projectSlug`/`apiBase` values to construct a `SentryPluginConfig` (see
  `sentry-signal-plugin.md`).
