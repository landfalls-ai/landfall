# Contract: `GET /o/:slug/oncall/egress`

No route change. Same guard chain, same path, same HTTP method as today
(`apps/core-api/src/oncall/oncall-egress.controller.ts:16-19`):

```
@Controller('o/:slug/oncall/egress')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
GET /o/:slug/oncall/egress → IntegrationsService.getEgressStatus(slug)
```

## Response body — before this feature

```jsonc
{
  "slackConfigured": false,
  "pagerDutyConfigured": false,
  "realEgressEnabled": false
}
```

## Response body — after this feature

```jsonc
{
  "slackConfigured": false,
  "pagerDutyConfigured": false,
  "realEgressEnabled": false,
  "providers": [
    { "id": "mock", "name": "Mock Provider", "capabilities": ["chat"], "configured": false, "egressCapable": true },
    { "id": "slack", "name": "Slack", "capabilities": ["chat"], "configured": false, "egressCapable": true },
    { "id": "pagerduty", "name": "PagerDuty", "capabilities": ["paging", "oncall-read"], "configured": false, "egressCapable": true },
    { "id": "opsgenie", "name": "Opsgenie", "capabilities": ["paging"], "configured": false, "egressCapable": true },
    { "id": "telegram", "name": "Telegram", "capabilities": ["chat"], "configured": true, "egressCapable": true },
    { "id": "teams", "name": "Microsoft Teams", "capabilities": ["chat"], "configured": false, "egressCapable": true },
    { "id": "datadog", "name": "Datadog", "capabilities": ["telemetry"], "configured": true, "egressCapable": false },
    { "id": "coralogix", "name": "Coralogix", "capabilities": ["telemetry"], "configured": false, "egressCapable": false },
    { "id": "azure", "name": "Azure Monitor", "capabilities": ["cloud"], "configured": false, "egressCapable": false },
    { "id": "gcp", "name": "GCP", "capabilities": ["cloud"], "configured": false, "egressCapable": false },
    { "id": "aws", "name": "AWS", "capabilities": ["telemetry", "cloud"], "configured": false, "egressCapable": false }
  ]
}
```

(Provider names/order above are illustrative of the registered set at time of writing — the
actual order follows `IntegrationRegistry`'s internal `Map` iteration order and is not a
contractual guarantee; a consumer MUST NOT depend on array order, only on `id` as the key. Adding
a 12th provider extends this array with no other field changing — that is the property FR-002/
SC-002 require.)

## Back-compat guarantee (FR-009, FR-010)

- `slackConfigured`, `pagerDutyConfigured`, `realEgressEnabled` — same type, same derivation,
  same values as today for every existing test fixture. `oncall-egress-mode.integration-spec.ts`
  passes unmodified against the new response shape (its assertions only read these three fields).
- The response is additive-only: no field is removed, renamed, or retyped.

## Failure modes (unchanged)

- Non-admin caller → `403` (existing `PoliciesGuard`/`RequirePermission`, untouched).
- Unknown org slug → `404` (existing `tenantId(slug)` resolution, untouched).
- Secrets backend unreachable → **no effect** — this endpoint never reads it (FR-006/FR-007); a
  test forces the secrets backend to throw and asserts `200` with a full `providers` array
  (SC-004).

## Security notes (FR-005)

- No field in `ProviderEgressEntry` or `EgressStatus` carries a secret value, a secret fragment,
  or a secret-manager reference (path, ARN, key id) for any provider, in any state. A test
  configures a provider with a known, distinctive secret value and asserts the serialized
  response body never contains it, byte-for-byte (SC-003).
