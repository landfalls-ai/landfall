# Contract: Self-Monitoring Coverage — `GET /o/:slug/self-monitoring/coverage`

**Traces to FR-011 / US3** — *"System MUST make it discoverable when alerts occurred during a
period in which Landfall was unable to record them."*

This is the surface that makes **silence distinguishable from health**. Without it, "no
self-monitoring incidents this week" is ambiguous between "nothing fired" and "the whole path has
been broken since Tuesday" — and a monitoring feature whose failure mode looks identical to
success is worse than none.

---

## 1. Route

```
GET /o/:slug/self-monitoring/coverage
```

Guards: `SessionAuthGuard` + `PoliciesGuard` with
`@RequirePermission('member', { objectType: 'organization', param: 'slug' })` — the same posture as
every other org-scoped read in the repo. **Read-only.** Mounted whenever the module is registered
(it does not require `SELFMON_ENABLED` — reporting that ingest is *off* is exactly its job).

## 2. Response `200`

```jsonc
{
  "ingestEnabled": true,
  "reconcileEnabled": true,
  "topicArnConfigured": true,          // SELFMON_SNS_TOPIC_ARN is set (the ARN itself is NOT returned)
  "lastSweepAt": "2026-07-31T07:15:00.000Z",  // null ⇒ never run since this replica started
  "sweepStale": false,                 // true when lastSweepAt is null or older than 2× the interval
  "lastGapDetectedAt": "2026-07-30T22:41:00.000Z",  // null when none
  "gapsLast24h": 1,
  "allowlistedAlarms": [
    {
      "alarmName": "landfall-dev-log-ingest-daily",
      "environment": "dev",
      "severity": "sev4",
      "lastAlertAt": "2026-07-31T00:04:11.000Z",   // null when never
      "openIncidentId": "0198f2…"                   // null when no open episode
    }
  ],
  "independentChannel": {
    "kind": "email-on-sns-topic",
    "assumedActive": true,
    "note": "Landfall cannot verify this channel — it is deliberately outside Landfall. Verified by the operator receiving mail, not by this endpoint."
  }
}
```

**`independentChannel.assumedActive` is a constant `true`, and that honesty is the point.** It is
not a health check. Landfall has no way to confirm that the email subscription still exists,
that the address still receives, or that the mail is not in spam — and pretending otherwise would
manufacture exactly the false confidence US3 exists to prevent. The `note` ships in the payload so
any UI rendering this field cannot silently present it as a green tick.

**`topicArnConfigured` is a boolean, not the ARN.** The ARN embeds the AWS account id; there is no
reason to hand it to every org member.

## 3. `sweepStale` — the anti-illusion signal

`sweepStale = lastSweepAt === null || (now - lastSweepAt) > 2 × reconcileIntervalMs` (30 minutes
at the default 15-minute interval).

`lastSweepAt` is in-memory and resets to `null` on restart. This is deliberate: a freshly restarted
replica correctly reports "coverage unverified since restart" rather than inheriting a stale
"healthy". Any consumer of this endpoint MUST treat `sweepStale: true` as **"coverage unknown"**,
never as "all clear".

## 4. Errors

| Status | When |
|---|---|
| 401 | No/invalid session |
| 403 | Session is not a member of `:slug` |
| 404 | Unknown org slug (behind the session guard, so no unauthenticated slug-existence oracle — unlike the ingest endpoint, which returns 503 for exactly this reason) |

## 5. Web surface (out of P1 scope; recorded for the follow-up)

A single-line banner on the org incident list when `sweepStale || gapsLast24h > 0`:

> ⚠ Self-monitoring coverage unverified since 07:15 — alerts may have fired without being recorded.

Deliberately **not** part of the P1 MVP: US3 is P2, and the endpoint is independently testable via
HTTP. Tracked as a polish task.

## 6. What this endpoint cannot tell you

Stated here so nobody builds a dashboard implying otherwise:

- It **cannot** report on a window in which core-api was down. It is served *by* core-api. During
  an outage the honest signals are the email channel and the SNS delivery-failure log — both
  outside Landfall (research.md Decision 12.2).
- It **cannot** detect an alarm that was deleted in AWS *and* removed from the allow-list at the
  same time. Nothing would know to look for it.
- After a total loss of Landfall's database, it reports "no gaps" because it has no record of
  anything — including of its own amnesia.

The reconciliation sweep (research.md Decision 12.3) closes the first of these **retrospectively**,
once Landfall is back. Nothing closes it in real time. That is a property of the problem, not of
this design.
