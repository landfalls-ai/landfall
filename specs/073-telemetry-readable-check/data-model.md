# Data Model: Telemetry Integration Readable-Source Honesty

No database schema change. No new Prisma model, no migration, no new timeline event type — every
entity below is computed at read time from data structures that already exist in memory.

## Conceptual entities

### Telemetry-capable provider

An existing `IntegrationDescriptor` (`libs/integrations/src/types.ts`) whose `capabilities`
includes `'telemetry'`. Not a new type — this feature only adds a derived field to how it's
reported over the wire.

| Field | Source | Notes |
|---|---|---|
| `id` | `IntegrationAdapter.id` (existing) | e.g. `'coralogix'`, `'datadog'`, `'aws'` |
| `capabilities` | `IntegrationAdapter.capabilities` (existing) | unchanged |

### Readability status (new, computed — not persisted)

A per-provider, per-request derived value added to the existing provider listing response. Not
tenant-scoped and not stored: it is a function of the global provider registry and the global
source-resolution mapping only, so it is identical for every organization and is recomputed fresh
on every call (same freshness posture as the existing `healthFreshness` field).

| Field | Type | Present when | Meaning |
|---|---|---|---|
| `readable` | `boolean` | provider declares `telemetry` | `true` iff the provider's `id` is a key of `INTEGRATION_TO_SOURCE` (i.e. some source resolves a read plugin to it) |
| `readableReason` | `string` | `readable === false` | Human-actionable explanation shown on the integrations listing |

**Derivation** (pure function, no I/O):

```
telemetryReadable(providerId, integrationToSource) =
  providerId in integrationToSource
```

Both inputs — the provider's declared capabilities and `INTEGRATION_TO_SOURCE` — already exist in
memory inside `apps/core-api`; nothing new is fetched, stored, or cached beyond what
`listProviders()` already reads from Postgres for `configured`/health status.

### Relationship to existing entities

- **Does not modify** `StoredIntegration` / `ConnectionView` (feature 041) — no new persisted
  column, no change to `configure()`/`verify()`.
- **Does not modify** `SourceResolution` (feature 046) — the five-value refusal vocabulary
  (`not-configured` / `ambiguous` / `unknown-connection` / `unknown-source` / `invalid-config`)
  is untouched; `readable` is surfaced only on the configuration/listing surface, never as a
  resolution outcome.
- **Does not modify** the diagnosis agent's `configuredSources()` capability list (feature 046) —
  that list is already correctly restricted to sources with a working plugin; this feature adds
  no new caller to it and changes none of its logic.
