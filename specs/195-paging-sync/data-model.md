# Data Model: Bi-Directional Paging-Tool Sync

**Revised 2026-09-11** post senior design review. No new database table (unchanged). This feature
extends three existing shapes: the comms message event family, the integration config store's
non-secret fields, and the inbound webhook handlers' parsed-event shapes.

## 1. Comms message — new `kind` values, NO new field (M1/S9)

| Field | Type | Notes |
|---|---|---|
| `kind` | `'pd-action' \| 'og-action'` | New values alongside existing ones. |
| `channel` | `string` | `pagerduty:<verb>:<pdIncidentId>` \| `opsgenie:<verb>:<ogAlertId>`. **The verb (`acknowledge`\|`resolve`\|`note` for PD; `acknowledge`\|`close`\|`note` for OG) lives entirely here** (M1) — there is no `action` field anywhere in this shape. Parsed/built by `libs/comms/src/paging-target.ts`'s `parsePagingTarget`/`encodePagingTarget`, the sole parser (research.md R10). |
| `body` | `string` (for `note`) | Existing field, reused verbatim. |
| `version` | `string` | Existing field, unchanged semantics — `versionOf(channel, body)` already hashes `channel`, so the verb is version-bound for free. |

State machine (identical to every existing comms kind):

```
drafted --(approve)--> approved --(send, ok)--> sent
                              \--(send, err)--> failed
```

**New gate behavior (M4)**: `approve()` refuses when the caller sets `viaStandingApproval: true`
and `channel` is a paging channel. This is a code path, not a data shape — recorded here because
it changes what CAN reach `approved` for this `kind`.

**"Create" is not part of this shape in v1** (M2/M3, dropped scope) — no `pagerduty:new`,
no `create` verb, no service-id field.

## 2. Paging write-enable flag (config-store marker row)

Same storage shape `EGRESS_FLAG_ID`/`realEgressEnabled` uses — a marker `configured: true` row per
tenant, no secrets.

| Field | Type | Notes |
|---|---|---|
| `integrationId` | `'pagerduty-write' \| 'opsgenie-write'` | New reserved marker ids. |
| `connectionId` | `DEFAULT_CONNECTION_ID` | Same reserved sentinel the egress flag uses — and, per S1/R12, the only connection id this feature ever writes against (multi-connection PD/OG orgs cannot enable paging writes in v1). |
| `nonSecrets.writeEnabled` | `boolean` | Default `false`. **Computed and consumed independently of `realEgressEnabled`/`isRealEgress` (M5)** — see research.md R4. |
| `nonSecrets.writeAsEmail` | `string` (PagerDuty only) | The PD user email sent as the `From` header on every write. |
| `nonSecrets.writeAsUserId` | `string` (PagerDuty only) | **New (M7)**: `writeAsEmail` resolved to a real PD user id via `GET /users?query=<email>` **at enable time** (not deferred to first-write). Enabling fails (`400`) if no match. Used ONLY for self-authored-echo comparison against PD's real `event.agent.id` — never for the write call itself, which still uses `writeAsEmail` in the `From` header per PD's own API contract. |
| `nonSecrets.enabledAt` / `enabledBy` | `string` | Audit fields. |

Opsgenie's write endpoints need no equivalent email/user-id field — see §4 for its own
self-authored-echo mechanism, which uses a fixed attribution string instead.

## 3. PagerDuty adapter config — one new field (unchanged from original) plus the derived id above

Extends `PagerDutyIntegrationAdapter`'s existing `configSchema.fields`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `writeAsEmail` | `string` (non-secret) | Only when `pagerduty-write` is enabled | Collected on the write-enable toggle route (not the general config wizard — nit fix: this field's *validation* lives in `pagerduty-adapter.ts`'s own `configSchema`/write-enable handler, never `config-store.ts`, which is only the persistence port). |

## 4. Inbound webhook events — new fields, no new event type (M6/M7, REWRITTEN)

### PagerDuty

`PdWebhookEvent` (`libs/triggers/src/pagerduty.ts`) gains one field, parsed defensively from
`event.agent` (a PD `user_reference`) and never stored as a separate timeline event:

| Field | Type | Notes |
|---|---|---|
| `agent` | `{ id: string; type: string } \| undefined` | PD's own webhook `event.agent`. `undefined` when PD sends none (older subscriptions, or event types that never carry one). |

`PagerDutyWebhookService.appendFollowUp` suppresses (no timeline event, an audit row instead —
mirroring the existing `pagerduty.event.ignored` shape with `reason: 'self_authored_echo'`) an
`incident.resolved` delivery whose `event.agent?.id` equals the tenant's stored `writeAsUserId`
(§2). **This is the only PD event type this feature suppresses** — `escalated`/`triggered`
deliveries are never Landfall's own writes, and ack/note produce no PD webhook event at all
(`PD_EVENT_TYPES` still `{triggered, escalated, resolved}`, unchanged).

### Opsgenie

`NormalizedOpsgenieAction` (`apps/core-api/src/triggers/triggers.types.ts`) gains one field, mapped
the same defensive "map never interpret" way every other field on it already is:

| Field | Type | Notes |
|---|---|---|
| `actor` | `string \| undefined` | `payload.username` if present, else `payload.alert.username` — OG's free-text requester-attribution field (R2), echoed back verbatim on the action webhook. `undefined` when OG sends neither. |

`OpsgenieLinkService.recordAction`'s caller short-circuits to `{outcome: 'ignored'}` (no timeline
event, no link-row mutation) when `normalized.actor === OPSGENIE_WRITEBACK_ACTOR`
(`'landfall-writeback'`, a fixed constant every OG write this feature performs sets as the request
body's `user` field) — checked **before** the existing `(type, opsgenieAlertId, actionAt)`
redelivery dedup, which cannot by itself distinguish "Landfall's own echo" from "a genuinely new
action" (their `actionAt` values differ).

## 5. Room ↔ PD-incident / OG-alert link (read-only reuse, + one new reverse lookup)

Not introduced by this feature. The existing forward lookups are read to resolve a channel's
`<pdIncidentId>`/`<ogAlertId>` at draft time and to gate the room-link-note at-most-once check.
**New**: a reverse lookup (incident id → external id), needed by the room UI to know what to
address a draft at:

- PagerDuty: `SELECT payload->'externalRef'->>'id' FROM timeline_events WHERE incident_id = $1 AND
  type = 'incident.triggered' AND payload->'externalRef'->>'system' = 'pagerduty'` (the mirror of
  `PagerDutyWebhookService.decide()`'s existing forward query).
- Opsgenie: a new `OpsgenieLinkService.findByIncident(tenantId, incidentId)` method
  (`opsgenieAlertLink.findFirst({ where: { tenantId, incidentId } })`) — the table already has a
  plain (non-unique) `incidentId` column, so this is a read-only addition, no schema change.

## 6. Room-link-note at-most-once check (S5, REWRITTEN)

The original draft proposed checking `payload.roomLinkNote === true` on a `sent` event — but
`sentEvent()`'s payload shape (`{messageId, version, channel, simulated, output, sentBy, at}`)
never carries forward the `drafted` event's extra marker fields, so that check could never observe
the marker at all.

**Fix**: the check reads the raw timeline (not through `reduceMessage`/`reduceAll`, which also
does not thread arbitrary `extra` fields onto its reduced `OutboundMessage` shape) and joins by
`messageId`:

1. Find every `comms.message.drafted` event whose payload has `kind` ∈ `{'pd-action','og-action'}`
   AND `roomLinkNote === true` (the `extra` param already threaded through `CommsService.draft()`,
   same mechanism `channel-mirror`/`bridge-entry` already use for their own markers) AND a
   `channel` addressing the provider in question.
2. A room-link note has already been sent for that provider/link iff **any** `comms.message.sent`
   event exists whose `payload.messageId` is one of the ids from step 1.

This is a direct raw-event join, not a `reduceMessage`/`reduceAll` change — no change to the
general comms reduction logic, keeping the fix scoped to this one feature's own read.
