# Research: Alert Dedup and Recovery for Datadog and CloudWatch

**Feature**: `20260904-090804-alert-dedup-recovery`
**Date**: 2026-09-04

Checked against the live source at the branch base (`origin/dev` 5bf06edf), the deployed docs, and
the operator organization's own timeline on api-dev (read through the signed-in session).

## R1. What the ingest path does today (verified)

`POST /triggers` (`apps/core-api/src/triggers/triggers.controller.ts`, `TriggerIngestController`,
guarded by `IngestTokenGuard`, `@HttpCode(201)`) calls `normalizeAutomated(body)` (`normalize.ts:47`)
and then `TriggersService.ingestAutomated()` (`triggers.service.ts:207`), which is one line:
`this.ingest(normalized, org, normalized.source, 'token')`. `ingest()` (`:444`) always creates an
incident, appends `incident.triggered` and `severity.proposed`, audits, and auto-starts diagnosis.
There is no lookup of any kind. `resolve.ts:294` even assigns `sev4` to a CloudWatch `OK`
transition, so a recovery opens a low-severity room.

`normalizeDatadog` (`normalize.ts:558`) reads `title`, `alert_type`, `priority`, `body`, `tags`
(only when a real array) and stamps `occurredAt: now`. `normalizeCloudWatch` (`:505`) reads
`AlarmName`, `NewStateValue`, `NewStateReason`, `Trigger.{MetricName,Namespace,Dimensions}`,
`StateChangeTime`. Neither produces an identity. `NormalizedTrigger`
(`triggers.types.ts:11`) has no field for one.

The documented Datadog payload (`apps/docs/src/pages/integrations/Datadog.tsx:225-233`) is
`title / alert_type / priority / body / tags / link`. Datadog's webhook template variables that
carry identity and transition exist but are not asked for: `$ALERT_ID`, `$ALERT_TRANSITION`
(`Triggered`, `Re-Triggered`, `Recovered`, `No Data`, `Warn`, `Re-Warn`…), `$ID` (event id),
`$ALERT_CYCLE_KEY`. The CloudWatch forwarder (`CloudwatchAlerts.tsx:120-140`) sends the alarm's own
JSON, which already carries `AlarmArn`, `AlarmName`, `AWSAccountId`, `Region`, `NewStateValue`,
`OldStateValue`, `StateChangeTime`.

On the operator organization (read 2026-09-04): 39 of the first page of incidents are open and
titled "[core-api] Log volume above expected on dev", `source: datadog`, `entity service:core-api`,
`ingest: token`, no `externalRef`, half with the body "Log volume crossed the threshold…" and half
"Log volume is back within the expected range". Some carry an auto-started agent run and an
`oncall.schedule.resolved` entry; none carry human activity beyond that on the pages sampled.

## R2. The patterns to reuse (verified), and the one gap

- **Attach identity on the trigger entry.** `ExternalTriggerRefSchema`
  (`libs/contracts/src/trigger-events.ts:116`): `{ system, id, deliveryId, url? }`, optional on
  `IncidentTriggeredPayloadSchema` (`:129`). `ingest()` already stamps it when given.
- **Attach lookup.** `TriggersService.findAlertmanagerIncidentByGroupKey` (`triggers.service.ts:407`)
  is a JSONB-path query on `timeline_events` for `incident.triggered` with
  `externalRef.system = 'alertmanager'` and `externalRef.id = groupKey`, unbounded by incident
  status (a Prometheus group can fire for hours). `ingestAlertmanager` (`:378`) returns
  `{ outcome: 'opened' | 'attached', incidentId, workspaceUrl }`.
- **Follow-up append with concurrency retry.** `PagerDutyWebhookService.appendFollowUp` (`:225`)
  appends `pagerduty.escalated` / `pagerduty.resolved` via `appendAtNextSeq` (`:271`): three
  attempts on an "expectedSeq stale" conflict, `appendSystemEvent` with the provider as actor.
  Its header records the design rule this feature inherits: a provider's resolution does **not**
  append `status.changed`; closing the room is a human's decision.
- **Serialized decision.** `PagerDutyWebhookService.decide` (`:147`) takes
  `pg_advisory_xact_lock(hashtext('pd:<tenant>:<pdIncidentId>'))` inside a `withTenant`
  transaction so two deliveries for one PagerDuty incident cannot both open a room. The
  Alertmanager path skips this and records the residual race in its header.
- **Gap**: none of these is bounded to open incidents. For a title-based identity that is wrong (a
  monitor that alerts again next week must not attach to last week's resolved room), so this
  feature's lookup joins `incidents.status` and excludes `DEFAULT_RESOLVED_STATUSES`
  (`incidents.service.ts:62`, the same vocabulary the metrics fold uses) plus `archived`.

## R3. Identity and kind (decisions)

**Datadog**

| | Source field | Fallback |
|---|---|---|
| alert identity | `alert_id` → `datadog:alert:<id>` | `datadog:title:<sha256(title \| sorted tags)>` |
| delivery identity | `event_id` (`$ID`), `deliveryIdSource: 'provider'` | `sha256(alert_type \| alert_transition \| title \| body \| tags)`, `deliveryIdSource: 'derived'` (never a replay key: a re-notify with an unchanged message hashes the same and must still be recorded as a repeat) |
| kind | `alert_transition`: Triggered/Re-Triggered/Warn/Re-Warn → trigger or repeat; Recovered → recovery; No Data → no-data | `alert_type`: error/warning → trigger; success → recovery; info → no-data |

`Re-Triggered`/`Re-Warn` and a `Triggered` that finds an open room are both "repeat" at decision
time; the normalizer emits `trigger`, the decision downgrades to `repeat` when a room exists.

**CloudWatch**

| | Source field | Fallback |
|---|---|---|
| alert identity | `AlarmArn` → `cloudwatch:<arn>` | `cloudwatch:<AWSAccountId>:<Region>:<AlarmName>` |
| delivery identity | `StateChangeTime \| NewStateValue`, `'provider'` | `sha256(body)`, `'derived'` |
| kind | `NewStateValue`: ALARM → trigger; OK → recovery; INSUFFICIENT_DATA → no-data | trigger |

Both land on the existing `externalRef` shape (`system`, `id`, `deliveryId`, `url` from Datadog's
`link`), so no new contract field is needed on the trigger entry. `NormalizedTrigger` gains
`externalRef?`, `deliveryIdSource?: 'provider' | 'derived'` and `kind?` (`'trigger' | 'recovery' |
'no-data'`); every other normalizer leaves them undefined and is untouched (FR-010). The
`'provider' | 'derived'` distinction mirrors `NormalizedOpsgenieAction.actionAtSource: 'receipt'`
(`triggers.types.ts:78-110`), the codebase's existing way of saying "this value was made up here".

**Alternative rejected**: an `AlertIdentity` table keyed by provider id (the Opsgenie link-table
shape). The trigger entry already carries the identity and the JSONB lookup is what Alertmanager
and PagerDuty use; a table would be a second source of truth for one query.

## R4. The decision (open, attach, record, ignore)

`TriggersService.ingestAutomated` becomes: if `normalized.externalRef` is absent (every other
source), call `ingest()` as today. Otherwise the DECISION runs inside one short `withTenant`
transaction and the WRITE runs after it, exactly the split `PagerDutyWebhookService.decide()`
makes (`pagerduty.service.ts:147-201`: lock, replay check, lookup, return; the append happens
outside). `withTenant` is a Prisma interactive transaction with the default 5 s timeout
(`libs/persistence/src/tenant/with-tenant.ts:36-40`, no `transactionOptions` on `PrismaService`),
and `ingest()` opens its own transactions plus an OpenFGA write, so holding the lock across it
would time out after opening the room and 5xx the provider into a retry: the bug being fixed.

Decision transaction:
1. `pg_advisory_xact_lock(hashtext('trigger:<tenant>:<externalRef.id>'))` (FR-009).
2. Find the open room: `incident.triggered` with matching `externalRef.system` + `id`, joined to
   `incidents` whose lower-cased `status` is not in `DEFAULT_RESOLVED_STATUSES` (from
   `@landfall/org-metrics`, already imported by `incidents.service.ts:27`) and not `archived`,
   newest first (the vocabulary `join-before-create.resolver.ts:144` already composes).
3. Replay check, ONLY when `deliveryIdSource === 'provider'`: any `incident.triggered` /
   `trigger.repeated` / `trigger.recovered` on that room whose `externalRef.deliveryId` equals this
   delivery's → decision `replay`.
4. Return `{ existingIncidentId | null, replay }`.

Then, outside the transaction, by kind:
- replay → `attached` (kind trigger) or `ignored`/`replay` (recovery, no-data), nothing appended;
- trigger, room found → append `trigger.repeated` → `attached`;
- trigger, no room → `ingest()` with `externalRef` → `opened`;
- recovery, room found → append `trigger.recovered` → `recorded`; no room → `ignored`;
- no-data, room found → append `trigger.repeated` with `kind: 'no-data'` → `recorded`; no room
  → `ignored`.

**Residual race, recorded**: between the decision "no room" and `ingest()` appending
`incident.triggered` (which is what the next decision finds), a second first delivery for the same
alert can also decide "open". The Alertmanager path (`triggers.service.ts:367-376`) and PagerDuty
(`pagerduty.service.ts:140-146`) record the same window; Datadog re-notifies minutes apart and
CloudWatch sends one message per state change, so the window is not reached in practice. Closing
it would mean appending the two seed events inside the create transaction (a refactor of
`ingest()` and `IncidentsService.create`), deliberately out of scope.

Appends use PagerDuty's `appendAtNextSeq` shape (three attempts on the `expectedSeq stale`
`ConflictException`, `incidents.service.ts:462`), moved into `TriggersService` as
`appendFollowUpAtNextSeq` and used by PagerDuty and this path (the `selfmon` and `opsgenie-link`
copies stay where they are). Actor is the provider (`datadog` / `cloudwatch`).

**Response**: `TriggerResult` gains `outcome` and `reason?`; `ingest()` itself sets
`outcome: 'opened'` so every existing caller (manual, edge, PagerDuty) is covered in one place.
The controller keeps `@HttpCode(200)` and sets `response.statusCode = 201` for `opened` through
`@Res({ passthrough: true })`, the technique `pagerduty.controller.ts:52-73` and
`selfmon.controller.ts:75` use (the Alertmanager controller uses a fixed 202).

## R5. Events, rendering, record

Two new event types in `libs/contracts/src/trigger-events.ts` next to `TRIGGER_EVENT_TYPES`:

- `trigger.repeated` — payload `{ source, externalRef, occurredAt, message, kind: 'repeat' | 'no-data', state? }`
- `trigger.recovered` — payload `{ source, externalRef, occurredAt, message, state? }`

Rendering (all verified sites): `messageRenderers.tsx` has no case for provider follow-ups today
(`pagerduty.resolved` renders nothing, `default: break` then `return null`); the two new types get
a `SystemLine` each and join `ChatStream.filterChatEvents`'s allowlist. `StatusPage.tsx:68`
builds its live feed from `FEED_TYPES` (findings and hypotheses); the recovery joins it, and the
header gains a one-line "alert recovered 12:41 · room still open" when the latest of
`trigger.recovered` / `trigger.repeated(kind repeat)` is a recovery. `libs/scribe/src/postmortem.ts`
has no case for any provider follow-up (`pagerduty.*`, `opsgenie.*` are not folded either); the
two new types get their own cases producing timeline kinds `alert-repeated` and `alert-recovered`
(`kind` is a plain string, `libs/scribe/src/types.ts:72`).

## R6. Documentation (integration definition of done)

- `Datadog.tsx` payload block adds `"alert_id": "$ALERT_ID"`, `"alert_transition": "$ALERT_TRANSITION"`,
  `"event_id": "$ID"` with a callout: what each enables and that a payload without them still
  attaches by title and tags.
- `CloudwatchAlerts.tsx` states the forwarder needs no change: the alarm ARN is the identity and
  an OK transition is recorded on the open room, never opened.
- `architecture/Integrations.tsx` "incident-triggering model" section (`:125-180`) gains the
  open / attach / record outcomes and the human-resolution rule.

## R7. Backlog cleanup (FR-012)

A maintenance script, not an endpoint: `tools/archive-duplicate-alert-incidents.ts` (the repo's
one-off operator scripts live in `tools/`, e.g. `tools/mark-organization-internal.ts`, run with
ts-node; there is no `scripts/` directory). It reads the organization's incidents through the
public API with the operator's token (paginated `GET /o/:slug/incidents?limit=200&cursor=`,
`{ items, nextCursor }`), groups open ones by the fallback identity (title plus entity, since the
pre-feature rooms carry no tags), keeps the newest per group, reads each candidate's timeline and
skips (and prints) any room that has an entry whose `actorType` is `human` or `edge` (the
actor-based test `apps/core-api/src/edge/provisional.ts:124-137` already uses for "did anyone act
here"; system and agent entries do not protect a room), and archives the rest by appending
`status.changed { status: 'archived', reason: 'duplicate-alert', keptIncidentId }` through the
ordinary human-only append route (so the record names the operator; `status.changed` is human-only
but not admin-gated, `incidents.controller.ts:115-118`). `--dry-run` prints the plan; a second real
run finds nothing to do.

Token: the CLI is Go and caches the operator's session at
`$XDG_CONFIG_HOME/landfall/credentials.json` (default `~/.config/landfall/credentials.json`) with
keys `access_token`, `refresh_token`, `expires_at` (millisecond epoch), `org_slug`
(`external/landfall-cli/internal/auth/credentials.go:34,73-96,128-144`). The script reads that
file (honouring `XDG_CONFIG_HOME`, refusing an expired token) with `LANDFALL_TOKEN` as the
override. The older memory note pointing at a Node `getCachedAccessToken` is stale and is
corrected with this feature.

**Archived must not count as open (FR-013).** `computeIncidentMetrics` sets
`open: resolvedAt === null` with `DEFAULT_RESOLVED_STATUSES = ['resolved','closed','mitigated',
'recovered','done']` (`libs/org-metrics/src/metrics.ts:86`, `types.ts:59`), so an archived room is
still counted open by the overview tile (`OrgDashboardPage.tsx:443`) and coloured open by the list
(`:207`). The war-room side already treats archived as ended (`libs/warroom-ui/src/lib/incidentEnd.ts:12-19`,
`join-before-create.resolver.ts:144`). Decision: `computeIncidentMetrics` treats `archived` as
not open (unit test in `libs/org-metrics`), and the list's status regex includes `archiv`. This
also corrects the provisional sweep's archived rooms, counted open today.

## R8. What is deliberately not in scope

- Automatic resolution on recovery (an organization setting later; Principle V precedent kept).
- Alertmanager's unbounded attach lookup (left as recorded in its own header).
- Any change to the Datadog *source* connection (telemetry reads), to the ingest token, or to the
  `trigger-ingest` deployable's routing. Caddy routes the bare `/triggers` to `trigger-ingest:3012`
  (`Caddyfile.tftpl:131-133`), which runs the core-api image with `APP_ENTRY: trigger-ingest.main.js`
  and imports `TriggersModule` (`ingest-app.module.ts:23`); `deploy-aws-dev.yml` pulls and
  restarts every service (`:154-155`), so the fix ships through the trigger-ingest process on the
  normal dev deploy. The dev verification hits that process, not core-api.
