# Phase 1 Data Model: Per-Capability Egress Consent

No schema change, no new Prisma model, no migration.

## Existing entity, widened shape (no structural change)

### `StoredIntegration` / marker row (`EGRESS_FLAG_ID = 'oncall-egress'`)

Same row, same table (`integration_configs`, feature 041). Only the **contents** of its
`nonSecrets` JSON field widen.

| Field (in `nonSecrets`) | Type | Before | After |
|---|---|---|---|
| `realEgressEnabled` | `boolean` | The single consent flag | Kept, written by the bulk route only, read as a back-compat fallback when `capabilities` is absent |
| `capabilities.comms` | `boolean` | — (new) | Stakeholder-comms consent |
| `capabilities.paging` | `boolean` | — (new) | On-call-paging consent |
| `capabilities.channelMirror` | `boolean` | — (new) | Incident-channel-mirror consent |

## New in-process types (not persisted as new structures — TypeScript shapes only)

```ts
export type EgressCapability = 'comms' | 'paging' | 'channelMirror';

export interface EgressStatus {
  slackConfigured: boolean;      // UNCHANGED — informational
  pagerDutyConfigured: boolean;  // UNCHANGED — informational
  realEgressEnabled: boolean;    // legacy summary field — kept for back-compat readers;
                                  // computed as "any capability armed" (see research.md)
  capabilities: Record<EgressCapability, boolean>; // NEW — the per-capability armed state
}
```

`EgressCapability` is a small, closed union local to this consent model — deliberately NOT unified
with `libs/integrations/src/types.ts`'s `Capability` type (`'paging' | 'chat' | 'telemetry' | 'cloud'
| 'oncall-read'`), which describes what a *provider* can do, a different concept from what an
*organization has consented to arm* (research.md notes this distinction explicitly in the parent
issue's own text: "The axis is the capability, not the provider").

## State transitions

- **Bulk set** (`PUT /o/:slug/oncall/egress {enabled}`): writes `capabilities = {comms: enabled,
  paging: enabled, channelMirror: enabled}` and `realEgressEnabled = enabled`, in one
  `store.save()` call — the same single-write shape the existing endpoint already has.
- **Per-capability set** (`PUT /o/:slug/oncall/egress/:capability {enabled}`): a read-modify-write —
  read the current row, set only the named capability's key, leave the other two and the legacy
  `realEgressEnabled` field untouched, write back. No transaction is needed beyond the existing
  `store.save()` semantics (a full-row upsert), since only one admin action is expected to race
  with itself in practice and the existing marker row has no optimistic-concurrency requirement
  today.
- **Read** (`GET /o/:slug/oncall/egress`): pure derivation, no write. Computes `capabilities` per
  R1's back-compat rule, then `realEgressEnabled = capabilities.comms || capabilities.paging ||
  capabilities.channelMirror` (informational "is anything armed" summary — see research.md R1/R4).
