# Data Model: Enforce `type: 'url'` Config Fields at the Boundary

No database schema change, no new Prisma model, no migration. This feature's "entities" are all in-memory shapes used during request validation.

## `UrlFieldRefusal` (new, in-memory only)

The structured body of the `BadRequestException` thrown when a guarded field's value is refused.

| Field    | Type                                                                                              | Notes |
|----------|-----------------------------------------------------------------------------------------------------------------------|-------|
| `error`  | `'url_not_permitted'`                                                                             | Discriminant; distinguishes this refusal shape from the two existing plain-string `BadRequestException`s on `configure()`/`healthCheck()` (missing-required-field, provider-credential-refused). Never changes — the value IS the stable contract, per FR-006. |
| `field`  | `string`                                                                                           | The `ConfigField.key` (e.g. `endpoint`, `apiBase`, `baseUrl`) whose value was refused. Never the raw URL value verbatim in a form that could leak an internal resolved address to a caller beyond what they already submitted. |
| `reason` | `IpRefusalReason \| 'scheme_not_https' \| 'invalid_url'`                                          | The underlying classification (`loopback`, `private`, `carrier-grade-nat`, `link-local`, `unique-local`, `multicast`, `reserved`, `unspecified`, `unparseable`, or one of the two scheme/parse-level reasons) — reused verbatim from `libs/net-policy`'s existing `IpRefusalReason`/`FetchRefusalReason` unions, not a new vocabulary. |

This is not a stored entity — it exists only as the HTTP response body for one rejected request and is never persisted anywhere.

## Existing entities touched (no shape change, only new call sites)

### `ConfigField` (`libs/integrations/src/types.ts`, unchanged)

Already carries `type: 'text' | 'secret' | 'url' | 'select'`. This feature reads `type === 'url'` to derive the guarded set; it does not add, remove, or alter any field on this type.

### `IntegrationConfigSchema` (unchanged)

`{ fields: ConfigField[] }` — the guard iterates `schema.fields`, exactly as `validateConfig` and `partitionSecrets` already do.

### `StoredIntegration` / `ConfigStore` (unchanged)

No new column, no new method signature change to the store interface. `healthCheck()`'s existing stored-config fallback (`store.get(tenantId, id, connectionId)` → `{ ...nonSecrets, ...secrets }`) is unchanged; the guard runs against its result (`effective`), not against the store directly.

## New configuration surface

### `AppConfigService.integrationUrlPolicy` (new getter, mirrors `tenantIdp.allowInsecureHttp`)

| Field               | Type      | Source                              | Production behavior |
|---------------------|-----------|--------------------------------------|----------------------|
| `allowInsecureHttp` | `boolean` | env var `INTEGRATIONS_ALLOW_INSECURE_URL` (`'true'`/anything else) | Clamped to `false` whenever `AppConfigService.nodeEnv === 'production'`, regardless of the env var's value — identical clamp mechanics to the existing `tenantIdp.allowInsecureHttp` getter (`libs/config/src/app-config.service.ts`). |

Not persisted anywhere; read once per process from environment configuration, exactly like every other `AppConfigService` getter.

## State transitions

None. This feature has no lifecycle, no state machine, and no entity that transitions between states — it is a stateless, per-request admission check.
