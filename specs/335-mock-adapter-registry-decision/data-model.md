# Data Model: Decide whether the mock provider belongs in the production registry

No new persisted entity, no migration, no schema change. This feature changes one conditional in
`IntegrationsService`'s constructor; nothing new is written to Postgres or the secrets backend.

## No new entity

- `MockIntegrationAdapter` — unchanged class, unchanged `configSchema`, unchanged `verify()`. Only
  whether an instance of it is ever `register()`-ed into the production `IntegrationRegistry` changes.
- `IntegrationRegistry` — unchanged shape/behavior; this feature changes what is registered into one
  instance of it (`IntegrationsService`'s own), not the registry class itself.

## New: one environment variable, not a stored entity

| name | values | default (unset) | mirrors |
|---|---|---|---|
| `LANDFALL_MOCK_PROVIDER` | `'1'` (on) / anything else (off) | off — `mock` NOT registered | `LANDFALL_FAKE_SOURCE` (feature 20260906-204144-data-source-sdk) |

## Registration change (not a new entity — where an existing call moves)

**Before** (unconditional, in the field-initializer chain):
```ts
private readonly registry = new IntegrationRegistry()
  .register(new MockIntegrationAdapter())
  .register(this.slackAdapter)
  // ...
```

**After** (conditional, in the constructor body, alongside the existing `LANDFALL_FAKE_SOURCE` gate):
```ts
private readonly registry = new IntegrationRegistry()
  .register(this.slackAdapter)
  // ...

constructor(...) {
  // ...
  if (process.env.LANDFALL_MOCK_PROVIDER === '1') {
    this.registry.register(new MockIntegrationAdapter());
  }
  // ...existing LANDFALL_FAKE_SOURCE conditional stays right next to this...
}
```

## No change to existing entities

- `ConnectionView`, `StoredIntegration`, `integration_configs` — unchanged; an org that (per R1's
  enumeration) has never configured `mock` is unaffected in every way. No migration or backfill needed.
- `HealthResult` — unchanged shape.
