# Phase 1 Data Model: Derive the Egress Gate From What the Tenant Configured

No schema change, no new Prisma model, no migration. This document records the shape of the
existing data this feature reads and the one new in-memory derivation it introduces.

## Existing entities (read-only, unchanged)

### `StoredIntegration` (`libs/integrations/src/config-store.ts`)

The tenant's non-secret record of one provider connection, already persisted via feature 041's
`integration_configs` table (migration `0017`, widened by feature 046's migration `0022` to
`(tenant, integration, connection)`).

| Field | Type | Relevance to this feature |
|---|---|---|
| `integrationId` | `string` | Matched against the eligible-provider-id set derived from the registry |
| `connectionId` | `string` | Not consulted for eligibility — ANY configured connection of an eligible provider counts (per spec Edge Cases: multiple named connections, one configured is enough) |
| `configured` | `boolean` | The eligibility predicate: `true` on at least one row for an eligible `integrationId` |
| `nonSecrets` | `Record<string, unknown>` | Unused by this feature except for the pre-existing `EGRESS_FLAG_ID` marker row's `realEgressEnabled` sub-key |

### `IntegrationDescriptor` (`libs/integrations/src/types.ts`)

The registry's safe, listable view of an adapter — used here only for its `id` and `capabilities`.

| Field | Type | Relevance to this feature |
|---|---|---|
| `id` | `string` | The provider id compared against `StoredIntegration.integrationId` |
| `capabilities` | `readonly Capability[]` | Filtered on `'chat'` to produce the eligible-id set (FR-001/FR-002) |

### `Capability` (`libs/integrations/src/types.ts`)

```ts
export type Capability = 'paging' | 'chat' | 'telemetry' | 'cloud' | 'oncall-read';
```

Unchanged — no new capability value is introduced. `'chat'` is the capability this story's gate
checks (see research.md R4 for why `'paging'` is explicitly out of scope here).

## New (in-process only, not persisted)

### Eligible-provider-id derivation

A pure function of the registry's current adapter set — not a stored entity, not cached beyond
the lifetime of one `getEgressStatus` call (the registry itself is already an in-process,
long-lived singleton; nothing about this derivation changes its lifecycle).

```text
eligibleChatProviderIds(registry) = { d.id | d ∈ registry.describe('chat') }
```

### `EgressStatus` (`apps/core-api/src/integrations/integrations.service.ts`, existing interface — no field added or removed)

```ts
export interface EgressStatus {
  slackConfigured: boolean;      // UNCHANGED — informational, kept for back-compat
  pagerDutyConfigured: boolean;  // UNCHANGED — informational, kept for back-compat
  realEgressEnabled: boolean;    // DERIVATION CHANGES: was `slackConfigured && flag`,
                                  // becomes `chatCapableProviderConfigured && flag`
}
```

No field is added to this interface in this increment — `slackConfigured`/`pagerDutyConfigured`
remain exactly as they are today (per spec Assumptions: "existing informational fields ... may
remain for backward compatibility/observability"). Only the internal derivation of
`realEgressEnabled` changes.

## State transitions

None — this feature introduces no new state and no new transition. The existing `setRealEgress`
write path (the only mutation) is unchanged; only the *read-side derivation* used by
`getEgressStatus` (and transitively `isRealEgress`) changes which stored rows it treats as
satisfying the "provider configured" half of the existing two-part condition
(`providerConfigured && explicitFlag`).
