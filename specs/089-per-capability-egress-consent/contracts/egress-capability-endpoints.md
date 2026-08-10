# Contract: Per-capability egress endpoints

## `GET /o/:slug/oncall/egress` (existing route, response shape widens additively)

Admin-gated (unchanged guard chain). Response:

```json
{
  "slackConfigured": boolean,
  "pagerDutyConfigured": boolean,
  "realEgressEnabled": boolean,
  "capabilities": {
    "comms": boolean,
    "paging": boolean,
    "channelMirror": boolean
  }
}
```

`slackConfigured`/`pagerDutyConfigured`/`realEgressEnabled` are **byte-identical fields** to
today (no field removed, no existing field's meaning silently swapped for a reader who only looks
at those three) — `capabilities` is purely additive. A pre-existing test asserting only on
`realEgressEnabled`/`slackConfigured` continues to pass unmodified.

## `PUT /o/:slug/oncall/egress` (existing route, unchanged request/response shape)

Admin-gated, audited (existing behavior). Request: `{ "enabled": boolean }`. Response: the same
`EgressStatus` shape as `GET`. **Behavior**: sets all three capabilities to `enabled` in one
write (research.md R4) — preserves the exact tenant-facing behavior the pre-existing
`oncall-egress-mode.integration-spec.ts` already asserts.

## `PUT /o/:slug/oncall/egress/:capability` (NEW route)

Admin-gated, audited (same guard chain: `SessionAuthGuard`, `PoliciesGuard`,
`RequirePermission('admin', ...)`). Path param `capability` ∈ `{comms, paging, channel-mirror}`
(kebab-case on the wire, mapped to the internal `EgressCapability` union — `channel-mirror` ↔
`channelMirror`). An unrecognized capability value returns 400.

Request: `{ "enabled": boolean }`. Response: the full, current `EgressStatus` (same shape as
`GET`), so the caller can see the effect on all three capabilities in one round trip even though
only one changed.

**Behavior**: read-modify-write of only the named capability's stored consent bit; the other two
capabilities' stored state is untouched (FR-002/FR-012).

**Audit**: because the capability is part of the URL, the existing `AuditInterceptor` already
produces a record whose `target` distinctly identifies which capability was changed and whose
`actor` identifies the admin who changed it — no interceptor change required (research.md R2).

## Internal contract: `IntegrationsService`

New methods, `getEgressStatus`/`setRealEgress` kept (widened internals, same external signature):

```ts
isRealEgressFor(slug: string, capability: EgressCapability): Promise<boolean>;
setEgressCapability(slug: string, capability: EgressCapability, enabled: boolean): Promise<EgressStatus>;
```

`isRealEgressFor` replaces the four call sites' use of `isRealEgress()` (`comms.service.ts:61`,
`oncall.service.ts:150`/`:333`, `channel-mirror.service.ts:127`), each passing its own capability.
The old `isRealEgress(slug)` may remain as a convenience equal to "is anything armed" for any
future/back-compat caller, but is no longer used by any of the four migrated call sites.
