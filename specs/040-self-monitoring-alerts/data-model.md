# Phase 1 Data Model: Landfall Monitors Its Own Infrastructure

**Zero Prisma schema change.** Every entity below is either an existing table used unmodified, a
new timeline event type folded into the existing event-sourced projection (the pattern feature 036
established with `demo.marked`), or transient in-process state. No migration is required.

---

## 1. Existing entities, unmodified

| Entity | Source | Role in this feature |
|---|---|---|
| `Organization` | `libs/persistence/prisma/schema.prisma` | The operator's org, resolved by slug from `SELFMON_ORG_SLUG`. Owns every self-monitoring incident. `triggerIngestTokenHash` is **not** used by this feature (research.md Decision 1). |
| `Incident` | same | A self-monitoring incident is an **ordinary** incident row — same `IncidentsService.create()` path, same per-org `number` allocation (feature 031), same `status`/`severity`/`title` read-model columns. Nothing distinguishes it at the table level; the marker is on the timeline. |
| `TimelineEvent` | same | Carries every event below. Append-only, `UNIQUE(incident_id, seq)`, tenant-scoped by RLS. |
| `AuditLogEntry` | same, via `AuditService` | Every rejection (FR-009), every ignored alert, every circuit-breaker trip, every subscription confirmation. `tenantId: null` for pre-tenant-resolution rejections, matching `IngestTokenGuard`'s existing shape. |

---

## 2. New timeline event types

All three fold into the existing generic projection. Types unknown to `applyEvent()` are ignored
by design (`incident-events.ts`'s `default: return state`), so appending them is forward-compatible
even before the projection is updated.

### 2.1 `selfmon.marked` — the episode marker

Appended **once**, immediately after the incident is created. This is the event the dedup lookup
queries; it is what makes an incident findable by alarm.

```jsonc
{
  "type": "selfmon.marked",
  "payload": {
    "selfMonitoring": true,
    "alarmKey": "arn:aws:cloudwatch:us-east-1:123456789012:alarm:landfall-dev-log-ingest-daily",
    "alarmName": "landfall-dev-log-ingest-daily",
    "environment": "dev",
    "snsTopicArn": "arn:aws:sns:us-east-1:123456789012:landfall-combined-alerts"
  }
}
```

### 2.2 `selfmon.alert.raised` — an ALARM-state notification

Appended on the initial transition **and** on every repeat while the episode is open (FR-003 — the
repeat appends, it does not create). Carries everything FR-002/SC-002 require so a responder never
needs the AWS console.

```jsonc
{
  "type": "selfmon.alert.raised",
  "payload": {
    "alarmKey": "arn:aws:cloudwatch:...:alarm:landfall-dev-log-ingest-daily",
    "alarmName": "landfall-dev-log-ingest-daily",
    "environment": "dev",
    "state": "ALARM",
    "previousState": "OK",
    "metric": "IncomingBytes",
    "namespace": "AWS/Logs",
    "statistic": "Sum",
    "comparisonOperator": "GreaterThanThreshold",
    "threshold": 35651584,
    "period": 86400,
    "dimensions": [{ "name": "LogGroupName", "value": "/landfall/dev/core-api" }],
    "reason": "Threshold Crossed: 1 datapoint [41231234.0 (30/07/26 00:00:00)] was greater than the threshold (35651584.0).",
    "firedAt": "2026-07-31T00:04:11.000Z",
    "region": "us-east-1",
    "snsMessageId": "9f1c2b7e-…",       // FR-006 dedup key — see §4.1
    "repeat": false                       // true when appended to an already-open episode
  }
}
```

For an **AWS Budgets** notification (research.md Decision 8) the structured metric fields are
absent and `rawMessage` carries the verbatim text instead:

```jsonc
{
  "type": "selfmon.alert.raised",
  "payload": {
    "alarmKey": "budget:landfall-combined:100",
    "alarmName": "landfall-combined @ 100%",
    "environment": "all",
    "state": "ALARM",
    "shape": "aws-budgets",
    "subject": "AWS Budgets: landfall-combined has exceeded your alert threshold",
    "rawMessage": "AWS Budget Notification …",
    "firedAt": "2026-07-31T00:04:11.000Z",
    "snsMessageId": "…",
    "repeat": false
  }
}
```

### 2.3 `selfmon.alert.recovered` — an OK-state notification

**Deliberately not a `status.changed` event.** The projection's `status` is untouched, so nothing
auto-closes and a human still decides resolution (FR-004, Principle V).

```jsonc
{
  "type": "selfmon.alert.recovered",
  "payload": {
    "alarmKey": "arn:aws:cloudwatch:...:alarm:landfall-dev-log-ingest-daily",
    "state": "OK",
    "previousState": "ALARM",
    "reason": "Threshold Crossed: 1 datapoint … was not greater than the threshold …",
    "recoveredAt": "2026-07-31T06:12:03.000Z",
    "snsMessageId": "…"
  }
}
```

### 2.4 `selfmon.gap.detected` — a reconciliation finding (US3 / FR-011)

Written by the 15-minute sweep when CloudWatch's alarm history contains a `→ ALARM` transition
that Landfall has no `selfmon.alert.raised` event for. This is the event that makes an unrecorded
window visibly *unrecorded*.

```jsonc
{
  "type": "selfmon.gap.detected",
  "payload": {
    "alarmKey": "arn:aws:cloudwatch:...:alarm:landfall-dev-log-ingest-daily",
    "alarmName": "landfall-dev-log-ingest-daily",
    "missedTransitionAt": "2026-07-30T22:41:00.000Z",
    "detectedAt": "2026-07-31T07:15:00.000Z",
    "source": "cloudwatch:DescribeAlarmHistory",
    "note": "Alarm transitioned to ALARM while Landfall had no record of receiving the notification."
  }
}
```

### 2.5 Reused, unchanged

| Event | Source | Role |
|---|---|---|
| `incident.triggered` | `libs/contracts` `TRIGGER_EVENT_TYPES` (feature 002) | seq 0, exactly as the existing trigger gateway writes it. `source: 'cloudwatch'`, `ingest: 'token'` → **a new `ingest` value `'sns'`** is added to the existing union. |
| `severity.proposed` | same | seq 1. Severity comes from the allow-list entry (research.md Decision 7), with `basis` naming the allow-list as the provenance. |
| `status.changed` | `incident-events.ts` | Used **only** by a human closing/resolving the incident. This feature never writes it. |

---

## 3. Projection changes (`apps/core-api/src/incidents/incident-events.ts`)

Two new fields on `IncidentState`, folded from `selfmon.marked` — structurally identical to how
feature 036 folded `synthetic` from `demo.marked`.

```ts
export interface IncidentState {
  title: string | null;
  status: string | null;
  severity: string | null;
  number: number | null;
  synthetic: boolean;          // feature 036 — "this incident never happened"
  selfMonitoring: boolean;     // NEW (040) — "this is a real incident about Landfall's own infra"
  alarmKey: string | null;     // NEW (040) — the episode key; null for every other incident
}
```

```ts
// INCIDENT_EVENT_TYPES gains 'selfmon.marked'
case 'selfmon.marked':
  return {
    ...state,
    selfMonitoring: readBoolean(event.payload, 'selfMonitoring') ?? state.selfMonitoring,
    alarmKey: readString(event.payload, 'alarmKey') ?? state.alarmKey,
  };
```

`emptyState()` gains `selfMonitoring: false, alarmKey: null`.

### 3.1 A latent gap this feature must also fix: `title` and `status`

`title` and `status` are folded **only** from `incident.opened` — and the feature-002 trigger
gateway never appends that event. It creates the incident and goes straight to `incident.triggered`
(seq 0) + `severity.proposed` (seq 1). The consequence, verifiable in
`apps/core-api/src/incidents/incident-events.ts` today: **every trigger-created incident has
`title = null` and `status = null`** in the read model.

That directly contradicts this feature's FR-002 and spec Acceptance Scenario 1 ("an incident is
created ... whose **title** identifies the alarm"), and SC-002 ("a responder can determine what
fired ... entirely from the incident"). It is a pre-existing feature-002 defect that this feature
surfaces rather than causes.

**Fix** (task T006a) — add `'incident.triggered'` to `INCIDENT_EVENT_TYPES` and fold it:

```ts
case 'incident.triggered':
  return {
    ...state,
    title: readString(event.payload, 'title') ?? state.title,
    status: state.status ?? 'open',
  };
```

`IncidentTriggeredPayload` already carries `title`, so nothing new is written — only read.
The fix is strictly additive (both fields are `null` today), repairs feature 002's own path at the
same time, and a later `incident.opened` or `status.changed` still overrides.

**Deliberately not fixed here**: `severity.proposed` is **not** folded into `severity`. A proposal
is not a decision (Principle V), and the proposed severity is already on the timeline where a
responder can see it as a proposal. Changing that is a feature-002 question, not this one.

**`selfMonitoring` and `synthetic` are orthogonal booleans** and are never both true
(research.md Decision 11):

| `synthetic` | `selfMonitoring` | Meaning | In product-usage metrics? | In the incident list? | In postmortems? |
|---|---|---|---|---|---|
| `false` | `false` | An ordinary customer incident | ✅ | ✅ | ✅ |
| `true` | `false` | Feature 036's guided-demo incident — never happened | ❌ | ✅ (demo framing) | ❌ |
| `false` | `true` | **This feature.** A real incident about Landfall's own infrastructure | ❌ | ✅ (badge) | ✅ |

---

## 4. Keys and identity

### 4.1 `snsMessageId` — delivery dedup (FR-006)

- **Value**: the SNS envelope's `MessageId` (UUID), stable across SNS's own at-least-once retries.
- **Stored on**: every `selfmon.alert.*` payload.
- **Lookup**: `timeline_events` in the self-monitoring tenant where
  `payload->>'snsMessageId' = :id` and `occurred_at > now() - interval '2 hours'` (bounded by the
  ±1h freshness window, research.md Decision 3.6).
- **On hit**: return `200 {"status":"duplicate"}` and stop. **Never** a non-2xx — that would make
  SNS retry, converting a duplicate into a retry storm.

### 4.2 `alarmKey` — episode identity (FR-003, FR-013)

- **Value**: `AlarmArn` for CloudWatch alarms; `budget:<budget-name>:<threshold-percent>` for AWS
  Budgets notifications (which carry no ARN).
- **Stored on**: `selfmon.marked` (the queryable marker) and echoed on every `selfmon.alert.*`.
- **Lookup**: the newest incident in the tenant with a `selfmon.marked` event carrying this
  `alarmKey`, joined to `incidents` and filtered to an **open** status
  (`status IS NULL OR status NOT IN ('resolved','closed','archived')`).

### 4.3 Concurrency

```sql
SELECT pg_advisory_xact_lock(hashtext(:alarmKey));
```

Taken at the top of the processing transaction inside `withTenant`. Transaction-scoped, so it
releases on commit *or* rollback with no cleanup path, needs no table and no Redis, and
serializes only same-alarm deliveries.

### 4.4 Indexing

No new index. Volume is single-digit incidents per month, and `Incident.status` is a real column
so the join is cheap. **Threshold recorded**: if self-monitoring incidents ever exceed ~10k in one
org, add a partial expression index on `timeline_events ((payload->>'alarmKey')) WHERE type =
'selfmon.marked'`.

---

## 5. Episode state machine

The whole of FR-003/FR-004/FR-013 falls out of this one machine. States are **derived** (a fold),
never stored.

```
                     ┌──────────────────────────────────────────────┐
                     │                                              │
  (no open incident) │        ALARM notification, allow-listed      │
        NONE ────────┴────────────────────────────────────────────► OPEN_ALARMING
          ▲                    create incident                       │  │  ▲
          │                    + selfmon.marked                      │  │  │
          │                    + incident.triggered (seq 0)          │  │  │
          │                    + severity.proposed  (seq 1)          │  │  │
          │                    + selfmon.alert.raised                │  │  │
          │                                                          │  │  │
          │                        repeat ALARM  ─────────────────────┘  │  │
          │                        (append raised, repeat:true)          │  │
          │                                                              │  │
          │                        OK notification ──────────────────────┘  │
          │                        (append recovered; status UNCHANGED)     │
          │                                    │                            │
          │                                    ▼                            │
          │                            OPEN_RECOVERED ─────────────────────┘
          │                                    │        ALARM again (flap)
          │                                    │        → append raised, SAME incident
          │       human sets status            │
          └────── resolved / closed ◄──────────┘
                  (episode ends — a later ALARM starts a NEW episode)
```

| Transition | Incident created? | Requirement |
|---|---|---|
| `NONE` + ALARM | ✅ exactly one | FR-001 |
| `OPEN_*` + ALARM (repeat) | ❌ append only | FR-003, SC-003 |
| `OPEN_ALARMING` + OK | ❌ append only, **status untouched** | FR-004 |
| `OPEN_RECOVERED` + ALARM (flap) | ❌ append only | FR-013 |
| Any + duplicate `MessageId` | ❌ no-op, 200 | FR-006 |
| Any + non-allow-listed alarm | ❌ audited `selfmon.alert.ignored`, 200 | FR-014 |
| `NONE` + ALARM, but ≥3 incidents for this key in 24h | ❌ appended to the newest, `selfmon.circuit_breaker.tripped` | FR-012 |
| Resolved + ALARM later | ✅ a **new** episode | FR-003 (only *open* suppresses) |

---

## 6. Transient (non-persisted) state

| Concept | Shape | Notes |
|---|---|---|
| SNS signing-certificate cache | `Map<url, { pem, fetchedAt }>` | Max 8 entries, 24h TTL. Because the cert URL is pinned to one host it is effectively one entry. Non-authoritative — losing it costs one HTTPS fetch. |
| Rejection aggregation counters | `Map<'ip|reason', { count, firstAt, lastAt }>` | Flushed to the audit log at most once per minute per key (research.md Decision 10). Bounded to 1000 keys with LRU eviction so a rotating-IP flood cannot grow it without bound. Losing it costs a few extra audit rows. |
| `lastSweepAt` / `lastGapDetectedAt` | in-memory on `SelfMonReconcileService` | Surfaced by `GET .../coverage`. Resets to `null` on restart, which correctly reads as "coverage unverified since restart" rather than falsely reading as healthy. |

---

## 7. Terraform resource model (`deploy/aws/modules/budget/`)

| Resource | Change | Why |
|---|---|---|
| `aws_sns_topic.budget_alerts` | **MODIFIED** — `signature_version = 2` | Forces SHA-256 signatures so the endpoint can reject the deprecated v1 (research.md Decision 3.3). Must be applied **before** the HTTPS subscription. |
| `aws_sns_topic.budget_alerts` | **MODIFIED** — `sns_failure_feedback_role_arn` | Logs every failed HTTPS delivery to CloudWatch Logs **outside Landfall** (research.md Decision 12.2). Success feedback stays off (volume, no value). |
| `aws_iam_role.sns_feedback` + policy | **NEW** | The role SNS assumes to write delivery-status logs. |
| `aws_sns_topic_subscription.budget_alerts_email` | **MODIFIED** — `lifecycle { prevent_destroy = true }` | FR-010: the Landfall-independent channel must not be removed by accident. |
| `aws_sns_topic_subscription.landfall_https` | **NEW**, `count = var.enable_self_monitoring ? 1 : 0` | The delivery path. `endpoint_auto_confirms = true` so Terraform does not block waiting for a manual confirm; the app performs the handshake. |
| `aws_sns_topic.selfmon_gap_alerts` | **NEW** | A **separate** topic with an email subscription and **no HTTPS subscriber** — makes the delivery-failure feedback loop structurally impossible (research.md Decision 12.2). |
| `aws_cloudwatch_log_metric_filter` + `aws_cloudwatch_metric_alarm.sns_delivery_failure` | **NEW** | Alarms on any entry in the SNS failure-feedback log group; publishes to `selfmon_gap_alerts` only. |
| `aws_budgets_budget.combined` | unchanged | — |

New module variables: `enable_self_monitoring` (bool, default `false`), `selfmon_endpoint_url`
(string, default `""`). New output: `gap_alerts_topic_arn`.

---

## 8. Configuration (`libs/config`)

| Env var | Type | Default | Purpose |
|---|---|---|---|
| `SELFMON_ENABLED` | string `'true'`/`'false'` | `'false'` | Default-OFF. When false, `SelfMonitoringModule.register()` mounts **no controller** — the route does not exist (research.md Decision 14). |
| `SELFMON_SNS_TOPIC_ARN` | string | `''` | The pinned topic ARN. **Empty ⇒ fail closed**: the endpoint returns 503 and audits; it never falls open. |
| `SELFMON_ORG_SLUG` | string | `''` | The operator's org. Unset or unresolvable ⇒ 503 + audit (never 404 — that would leak slug existence to an unauthenticated caller). |
| `SELFMON_AWS_REGION` | string | `'us-east-1'` | Pins the `SigningCertURL` host allow-list (research.md Decision 3.4). |
| `SELFMON_MAX_INCIDENTS_PER_DAY` | number | `3` | Circuit breaker per `alarmKey` per rolling 24h (FR-012). |
| `SELFMON_RECONCILE_ENABLED` | string | `'true'` | US3's sweep. Separate from `SELFMON_ENABLED` so the safety net can run even if ingest is temporarily off. |

Accessor on `AppConfigService`:

```ts
get selfMonitoring(): {
  enabled: boolean; topicArn: string; orgSlug: string;
  region: string; maxIncidentsPerDay: number; reconcileEnabled: boolean;
}
```
