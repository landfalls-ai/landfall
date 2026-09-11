# Data Model: Enforce the URL-field address policy at the integrations boundary

No new persisted entity and no migration. This feature adds one derived, in-memory value and one
new failure shape; nothing new is written to Postgres or the secrets backend.

## `findUrlFields(schema)` — derived, not stored

A pure projection over the already-existing `IntegrationConfigSchema` (`libs/integrations/src/types.ts`):

```
findUrlFields(schema: IntegrationConfigSchema): ConfigField[]
  = schema.fields.filter(f => f.type === 'url')
```

No new field is added to `ConfigField` or `IntegrationConfigSchema` — `type: 'url'` already exists
and already means "the wizard renders this as a URL input." This feature is what makes that value
also mean "this field's value is validated against the address policy," entirely by reading the
existing schema, never by adding a new declaration an adapter author must remember to set.

## `UrlPolicyRefusal` — a new refusal shape, never persisted

Not a database row. The shape thrown as the `BadRequestException` response body when a `url` field
fails validation (see `contracts/url-policy-refusal.md`):

| field | type | meaning |
|---|---|---|
| `error` | `'url_refused'` | fixed discriminant — this is what makes the shape recognizable, distinct from every existing `{statusCode, message}` failure in this controller |
| `field` | `string` | the `ConfigField.key` whose value was refused |
| `reason` | `IpRefusalReason \| FetchRefusalReason` (imported from `@landfall/net-policy`, re-exported unchanged) | why — never a resolved IP address, never a stack trace, never provider-specific detail |

This value is constructed at the `apps/core-api/src/integrations/integrations.service.ts` boundary
and is never written to `integration_configs` (existing table, unmodified), never logged with the
address it resolved to at INFO level (the resolved address is audit-log-only, mirroring
`ip-policy.ts`'s own existing "reported to the audit log, never to the caller" comment on
`IpRefusalReason`), and never appears in a `HealthResult` (`libs/integrations/src/types.ts`) — a
`url_refused` outcome does not reach `IntegrationRegistry.runHealthCheck`/`adapter.verify()` at all,
because the check runs and refuses BEFORE any adapter is invoked.

## `libs/net-policy` (`@landfall/net-policy`) — a moved library, not a new concept

`ip-policy.ts` and `safe-fetch.ts` move here verbatim from `libs/tenant-idp` (R1). Every exported
type (`IpVerdict`, `IpRefusalReason`, `FetchRefusalReason`, `SafeFetchOptions`, `SafeFetchResult`,
`SafeFetchError`) and every exported function (`classifyAddress`, `classifyHostname`,
`resolveAndValidate`, `safeFetch`, `safeFetchJson`) keeps its exact existing signature. No entity
here is new; this row exists in this document only to record that the move happened and that
`libs/tenant-idp` re-exports the same names so its own existing consumers (`apps/core-api/src/tenant-idp/*`,
verified as the only consumers) see no change.

## No change to existing entities

- `IntegrationConfigValues` (opaque map) — unchanged.
- `StoredIntegration` / the `integration_configs` table (feature 041) — unchanged; a `url_refused`
  outcome never reaches the store, so no new column, no new state.
- `HealthResult` — unchanged shape; a `url_refused` refusal short-circuits before a `HealthResult`
  would be produced, so callers that only understand `HealthResult` are not asked to understand a
  new variant of it.
