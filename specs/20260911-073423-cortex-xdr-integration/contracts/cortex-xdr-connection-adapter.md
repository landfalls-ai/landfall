# Contract: Cortex XDR connection adapter

`CortexXdrIntegrationAdapter implements IntegrationAdapter` (`libs/integrations/src/types.ts`),
registered under id `'cortex-xdr'` in `libs/integrations/src/registry.ts`'s
`IntegrationRegistry` wherever the other adapters are wired up (the module that constructs and
registers `SentryIntegrationAdapter`/`DatadogIntegrationAdapter` — verify the exact
NestJS provider file at implementation time; it is not `registry.ts` itself, which is generic).

## `configSchema`

```ts
{
  fields: [
    { key: 'apiKey', label: 'API key', type: 'secret', required: true,
      help: 'Cortex XDR Standard-type API key (Settings → Configurations → Integrations → API Keys).' },
    { key: 'apiKeyId', label: 'API key ID', type: 'secret', required: true,
      help: 'The numeric API Key ID shown next to the key when it was generated.' },
    { key: 'apiBase', label: 'Tenant API base URL', type: 'url', required: true,
      help: 'Your Cortex XDR API origin, e.g. https://api-<tenant>.xdr.us.paloaltonetworks.com (full URL including scheme, no path).' },
    { key: 'keyType', label: 'API key type', type: 'select', required: true, default: 'standard',
      options: [{ value: 'standard', label: 'Standard' }, { value: 'advanced', label: 'Advanced (not yet supported)' }],
      help: 'Only Standard-type keys are supported today; selecting Advanced fails fast with a clear message.' },
  ],
}
```

**M3 correction (binding)**: the config field is `apiBase`, not `fqdn`, and it stores the FULL
origin (`https://api-<tenant>.xdr.us.paloaltonetworks.com`), not a bare hostname. The original
`fqdn`/"no scheme, no path" design breaks the SSRF reuse this contract depends on: `checkUrlFields`
runs `new URL(rawUrl)` on the raw stored value, which throws `invalid_url` for a bare hostname —
every `configure()` call would 400 with `url_refused` before a connection could ever be saved.
Matches `sentry-adapter.ts`'s own `apiBase` field shape exactly (research.md Decision 2).

`capabilities = ['telemetry', 'security'] as const` (**M2 correction**: `'security'` alone is
wrong — it is not itself the tag that makes this a telemetry-marketplace-visible or
install-eligible source; `'telemetry'` is what `marketplace.service.ts`'s `SOURCE_CAPABILITY`
and `integrations.service.ts`'s install/configure gates key off. Matches AWS's own
`['telemetry', 'cloud', 'security']` precedent — `libs/integrations/src/types.ts` line 11 for
the `Capability` union; no new capability name is introduced for either tag).

`docsPath = 'integrations/cortex-xdr'`.

## `verify(config, ctx)`

1. If `config.keyType === 'advanced'` → return `{ ok: false, status: 'failed', detail:
   'Advanced API keys are not yet supported — generate a Standard key instead' }` immediately,
   with NO network call (S1/research.md Decision 11 — Cortex XDR's API cannot itself
   distinguish a wrong Standard key from a valid Advanced one, both return 401, so this must be
   caught client-side before the request).
2. Require `apiKey`, `apiKeyId`, `apiBase` non-empty — else `{ ok: false, status: 'failed',
   detail: '<field> required' }`, matching `sentry-adapter.ts`'s early-return shape.
3. Use `config.apiBase` as-is (already a full origin, e.g.
   `https://api-example.xdr.us.paloaltonetworks.com` — **M3 correction**: no `https://`
   prefixing is done here; that was the bug. The field itself is validated/stored as a full URL,
   matching `sentry-adapter.ts`'s own `apiBase` handling exactly).
4. `POST {apiBase}/public_api/v1/incidents/get_incidents/` with headers
   `Authorization: <apiKey>`, `x-xdr-auth-id: <apiKeyId>`, `Content-Type: application/json`,
   body `{"request_data": {"filters": [], "search_from": 0, "search_to": 1}}` (research.md
   Decision 3 — **S6 correction**: `filters: []` is part of the real request shape, not
   optional; this body must match the read plugin's own `dispatch()` body exactly).
5. Response handling (mirrors `sentry-adapter.ts` lines 44-51 / `datadog-adapter.ts` lines
   35-38, with an added 403 branch per **S6**):
   - `401` → `{ ok: false, status: 'failed', detail: 'Cortex XDR API key rejected (401)' }`
   - `403` → `{ ok: false, status: 'failed', detail: 'Cortex XDR API key valid but lacks
     permission for this call (403) — check the key's assigned role' }` (a distinct message
     from 401: a real under-scoped-but-valid key returns 403, and folding it into a generic
     "host unreachable" message would misinform an admin whose key is fine but too narrowly
     scoped)
   - any other non-2xx, or a thrown network/DNS error → `{ ok: false, status: 'failed', detail:
     '<message or "Cortex XDR validate HTTP <status>">' }`
   - `2xx` → `{ ok: true, status: 'connected', detail: 'Cortex XDR tenant verified' }`
6. Uses `ctx.fetchImpl ?? globalThis.fetch`, exactly like every other adapter — real network
   calls are injectable for tests.

## Secret storage

Follows the exact mechanism already in force for every `type: 'secret'` field on every other
adapter: `IntegrationsService`/`ConfigStore.save()` partitions `apiKey`/`apiKeyId` into the
secrets half via `partitionSecrets()` (`libs/integrations/src/validate.ts`); production storage
is `PrismaConfigStore` + the secrets-backend port
(`apps/core-api/src/integrations/prisma-config-store.ts` /
`secrets-backend.port.ts`, per `config-store.ts`'s own header comment) — no new secret-storage
code, no plaintext DB column for either field.

## SSRF boundary (research.md Decision 6)

- `apiBase`'s `type: 'url'` makes `findUrlFields(adapter.configSchema)` return it automatically —
  `IntegrationsService.checkUrlFields('cortex-xdr', config)` runs the same address/scheme check
  on `configure`/`patchConfig`/`healthCheck` every other URL-bearing adapter gets, no new code.
  This only actually works because `apiBase` stores a full URL (M3) — a bare hostname would
  fail `new URL()` parsing before the address-class check ever ran.
- `addressPolicyForProvider('cortex-xdr')` is **not** added to `ALLOW_PRIVATE_ADDRESS_PROVIDERS`
  → strict `'public-only'` tier (the correct default for a hosted SaaS tenant host).

## Owed / deferred (recorded, not silently dropped)

- **Real-account verification**: `verify()` MUST be exercised against the operator's actual
  Cortex XDR tenant at least once during implementation (epic #646's own acceptance criterion).
  Not done as part of this planning pass.
- **Advanced API key type**: not supported. A future follow-up would add a `keyType: 'standard'
  | 'advanced'` field and, for `'advanced'`, compute the nonce+timestamp hash before every
  request (both `verify()` and the read plugin's calls) rather than sending the raw key.
