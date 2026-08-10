# Data Model: Report the egress posture of every registered provider

No migration, no new Prisma model, no new database table. This feature adds one new exported
TypeScript interface and widens one existing one, both in
`apps/core-api/src/integrations/integrations.service.ts`. Everything below is computed at request
time from data that already exists (`ConfigStore.list()` rows + `IntegrationRegistry.describe()`);
nothing is persisted by this feature.

## `ProviderEgressEntry` (new)

One registered provider's outbound-notification posture, as seen by a single organization.
Corresponds to spec.md's "Provider egress entry" key entity.

| Field          | Type                    | Source                                                                 | Notes |
|----------------|-------------------------|-------------------------------------------------------------------------|-------|
| `id`           | `string`                | `IntegrationDescriptor.id` (registry)                                  | Stable provider identifier, e.g. `"slack"`, `"teams"`, `"mock"`. |
| `name`         | `string`                | `IntegrationDescriptor.name` (registry)                                | Human display name, e.g. `"Slack"`, `"Mock Provider"` (R3). |
| `capabilities` | `readonly Capability[]` | `IntegrationDescriptor.capabilities` (registry)                        | Verbatim, unfiltered — `'paging' \| 'chat' \| 'telemetry' \| 'cloud' \| 'oncall-read'`. |
| `configured`   | `boolean`               | Derived: any `StoredIntegration` row for this org with `integrationId === id` and `configured === true` (R4) | Never reveals *which* connection or *how many* — that detail already exists on the separate, admin-only `listProviders()`/`ConnectionView` surface. |
| `egressCapable`| `boolean`               | Derived: `capabilities` intersects `{'chat', 'paging'}` (R2)           | `false` for telemetry/cloud-only providers — the FR-004/SC-006 "not applicable" signal. |

Carries no credential value, fragment, or secret-manager reference (FR-005) — every field above
is sourced from data `listProviders()` already exposes today (registry metadata + the
non-secret `configured` boolean), so no new data-exposure surface is introduced.

## `EgressStatus` (widened)

The full, organization-scoped egress posture response. Existing interface at
`integrations.service.ts:44-48`, widened with one additive field.

| Field                | Type                     | Change      | Notes |
|----------------------|--------------------------|-------------|-------|
| `slackConfigured`    | `boolean`                | Unchanged   | FR-009 — byte-identical derivation, kept for back-compat. |
| `pagerDutyConfigured`| `boolean`                | Unchanged   | FR-009 — byte-identical derivation, kept for back-compat. |
| `realEgressEnabled`  | `boolean`                | Unchanged   | FR-010 — same enablement logic (`slackConfigured && flag`); this story does not touch what arms a real send. |
| `providers`          | `ProviderEgressEntry[]`  | **New**     | One entry per registered adapter (FR-001/FR-002), always non-empty for a non-empty registry (Edge Case: never an empty list). |

## Validation / invariants (traced to FRs and edge cases)

- `providers.length === registry.describe().length` for every response — no entry is ever
  dropped, added, or renamed relative to what is registered (FR-001, FR-002, SC-002).
- No two entries share an `id` (the registry itself enforces this — `Map`-keyed by adapter id in
  `IntegrationRegistry.register()`).
- `providers` contains no field beyond the five above — specifically no `nonSecrets`, no
  `secretKeys`, no `lastHealthCheckAt`/`lastHealthStatus` (those stay on the separate
  `listProviders()`/`ConnectionView` surface, which is already admin-gated but is a *richer*
  response than this posture check needs) — keeping this response's blast radius minimal per
  FR-005/SC-003.
- `egressCapable === false` and `configured === true` is a valid, meaningful combination (a
  telemetry provider the org connected) — distinct from `egressCapable === true` and
  `configured === false` (an outbound-capable provider nobody connected). These two states being
  different and both observable is what SC-006 requires.
- Producing this data structure performs zero secret-manager reads (R5/FR-006/FR-007) — every
  source field traces to `ConfigStore.list()` (Postgres only) or the in-memory registry.
