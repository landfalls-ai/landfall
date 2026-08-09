# Contract: `GET /o/:slug/integrations` — additive `readable` fields

Existing endpoint (`apps/core-api/src/integrations/integrations.controller.ts`), unchanged route,
unchanged auth (admin-gated, per existing behavior), unchanged query params (`?capability=`).
This story adds two **optional, additive** fields to each entry of the existing `providers` array
in the response body. No existing field changes meaning or type.

## Response shape (delta only)

Each element of `providers[]` gains:

```jsonc
{
  // ...all existing fields unchanged (id, name, capabilities, configured, connectionCount,
  //    connections, secretKeys, nonSecrets, lastHealthCheckAt, lastHealthStatus, healthFreshness)...

  // NEW — present only when `capabilities` includes "telemetry":
  "readable": true | false,

  // NEW — present only when "readable" is false:
  "readableReason": "Connected and verified, but no read integration exists yet for this source — the incident investigator cannot query it."
}
```

## Examples

**Coralogix, configured, verified, no plugin** (today's real gap):

```jsonc
{
  "id": "coralogix",
  "name": "Coralogix",
  "capabilities": ["telemetry"],
  "configured": true,
  "lastHealthStatus": "connected",
  "readable": false,
  "readableReason": "Connected and verified, but no read integration exists yet for this source — the incident investigator cannot query it."
}
```

**Datadog, configured, verified, has a plugin**:

```jsonc
{
  "id": "datadog",
  "name": "Datadog",
  "capabilities": ["telemetry"],
  "configured": true,
  "lastHealthStatus": "connected",
  "readable": true
}
```

**Slack — not a telemetry provider, field omitted entirely**:

```jsonc
{
  "id": "slack",
  "name": "Slack",
  "capabilities": ["chat"],
  "configured": true
  // no "readable" key at all — not applicable
}
```

**Coralogix, configured, but currently failing health check** (distinguishes FR-012's two axes):

```jsonc
{
  "id": "coralogix",
  "capabilities": ["telemetry"],
  "configured": true,
  "lastHealthStatus": "failed",
  "readable": false,
  "readableReason": "Connected and verified, but no read integration exists yet for this source — the incident investigator cannot query it."
}
```
`lastHealthStatus: "failed"` and `readable: false` are independent facts and both appear —
neither is dropped or merged into the other.

## Backward compatibility

- Additive-only: any existing client (older `apps/web` build, any external caller) that does not
  read `readable`/`readableReason` continues to work unmodified.
- `readable` is `undefined` (key absent), never `null`, for a non-telemetry provider — callers
  should treat "key absent" and "not applicable" as the same thing.

## Non-goals of this contract

- No new endpoint.
- No new query parameter.
- No change to `POST /o/:slug/integrations/:id/configure` or `.../health-check` request or
  response shapes.
- No change to the agent-facing discovery/query surface (`libs/signals`, `TenantCredentialResolver.configuredSources()`).
