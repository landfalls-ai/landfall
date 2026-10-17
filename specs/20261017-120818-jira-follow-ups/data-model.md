# Data Model: Follow-ups and Jira Ticket Trace

## Timeline events (truth)

All `followup.*` types are in `SERVER_ONLY_EVENT_TYPES`.

| Type | Actor | Payload |
|---|---|---|
| `followup.created` | human | `{followUpId: uuid, description: string(1..2000), ownerUserId?: string, ownerName?: string, source: {kind: 'manual'\|'suggestion'\|'improvement', ref?: string}}` |
| `followup.updated` | human | `{followUpId, description?, ownerUserId?, ownerName?, status?: 'open'\|'in-progress'\|'done'\|'dropped'}` (at least one field) |
| `followup.candidate.dismissed` | human | `{candidateKey: string}` (`suggestion:<seq>` or `improvement:<id>`) |
| `followup.linked` | human (the pusher) | `{followUpId, system: 'jira', issueKey, issueUrl, messageId}` |
| `followup.external_status` | system `follow-up-sync` | `{followUpId, issueKey, statusName, statusCategory: 'new'\|'indeterminate'\|'done', checkedAt}` |
| `followup.external_unavailable` | system `follow-up-sync` | `{followUpId, issueKey, reason: 'not-found'\|'forbidden'\|'unauthorized', checkedAt}` |

`ownerUserId` is stored for identity and is never rendered (Principle II, feature 031).

## FollowUpView (the fold: `projectFollowUps(events)`)

```ts
{
  followUpId; description; ownerName?; ownerUserId?; status;
  source: {kind; ref?};
  createdAt; createdBy;                      // display name
  link?: {system: 'jira'; issueKey; issueUrl; linkedBy};
  external?: {statusName; statusCategory; checkedAt; unavailable?: reason};
  history: {seq; at; by; change}[];
}
```

Rules:
- Fields are latest-wins in seq order.
- `external.statusCategory === 'done'` sets `status = 'done'`, with history `by: 'Jira'`, but only when the status is open or in-progress. A dropped follow-up stays dropped.
- Every human-authored payload carries `displayName`, the actor's name resolved by the service.
- A later human update can reopen it.
- `followup.external_unavailable` keeps the last known external status and sets `unavailable`.

## Candidate (derived, never stored)

`{candidateKey; text; source: {kind: 'suggestion'|'improvement'; ref}}`. It is excluded when accepted (a `followup.created` with `source.ref == candidateKey`), dismissed, or when its text matches a follow-up's description after normalisation.

## `incident_follow_ups` (projection, migration 0077)

| Column | Type | Notes |
|---|---|---|
| tenant_id | uuid | FORCE RLS, `tenant_isolation` policy |
| incident_id | uuid | FK incidents |
| follow_up_id | uuid | PK with tenant_id |
| description | text | first 500 characters |
| owner_name | text null | |
| status | text | open, in-progress, done or dropped |
| issue_key | text null | |
| issue_url | text null | |
| external_category | text null | |
| external_status_name | text null | compared by the poll (review finding 13) |
| last_seq | bigint | the newest timeline seq folded in; the upsert only advances (review finding 6) |
| external_checked_at | timestamptz null | |
| external_unavailable | text null | |
| updated_at | timestamptz | |

Indexes:
- `(tenant_id, incident_id)`
- partial `(tenant_id) WHERE issue_key IS NOT NULL AND status NOT IN ('done','dropped')`

SECURITY DEFINER `landfall_list_follow_up_sync_tenant_ids()` returns distinct tenant ids from that partial index, mirroring `landfall_list_slo_tenant_ids` (migration 0012).

The table is upserted from the fold after every append, and is fully rebuildable from the timeline.

## Jira connection (integration config)

The integration id is `jira`:

| Field | Kind | Notes |
|---|---|---|
| `siteUrl` | url | https, or plain-http private only when insecure URLs are allowed locally |
| `email` | text | |
| `apiToken` | secret | |
| `projectKey` | text | validated with `validateReferences` |
| `issueType` | text | default "Task" |
| `writeEnabled` | boolean | default false |
