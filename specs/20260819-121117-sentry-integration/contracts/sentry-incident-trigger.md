# Contract: Sentry Incident Trigger

Reuses the existing shared automated-ingest endpoint — **no new route**.

```
POST /triggers
Authorization: Bearer <org's ingest token>
Content-Type: application/json
```

(Same endpoint, same `IngestTokenGuard` authentication, as Datadog/CloudWatch/Coralogix. See
`apps/core-api/src/triggers/triggers.controller.ts`.)

## Recognized request bodies

### Shape A — Sentry Integration Platform issue-alert webhook (primary)

```json
{
  "action": "triggered",
  "actor": { "id": "sentry", "name": "Sentry", "type": "application" },
  "data": {
    "event": {
      "event_id": "e4874d664c3540c1a32eab185f12c5ab",
      "project": 1,
      "issue_id": "1117540176",
      "issue_url": "https://sentry.io/api/0/issues/1117540176/",
      "web_url": "https://sentry.io/organizations/acme/issues/1117540176/events/e4874d664c3540c1a32eab185f12c5ab/",
      "level": "error",
      "title": "ReferenceError: heck is not defined",
      "culprit": "?(<anonymous>)",
      "tags": [["browser", "Chrome 75.0.3770"], ["level", "error"]],
      "timestamp": 1566248777.677,
      "release": null
    },
    "triggered_rule": "Very Important Alert!"
  },
  "installation": { "uuid": "a8e5d37a-696c-4c54-adb5-b3f28d64c7de" }
}
```

### Shape B — legacy Sentry WebHooks plugin (fallback; the only shape guaranteeing a project slug)

```json
{
  "id": "1117540176",
  "project": "internal",
  "project_name": "Internal",
  "project_slug": "internal",
  "culprit": "?(<anonymous>)",
  "level": "error",
  "message": "ReferenceError: heck is not defined",
  "url": "https://sentry.io/acme/internal/issues/1117540176/",
  "event": { "event_id": "e4874d664c3540c1a32eab185f12c5ab", "tags": [["level", "error"]] }
}
```

## Response

`201 Created` with `TriggerResult` (existing shape) on either recognized shape — identical envelope
to every other automated source. `422 Unprocessable Entity` for any body matching none of the four
known shapes (CloudWatch, Datadog, Coralogix, Sentry) — no partial incident created (spec FR-008).

## Resulting `incident.triggered` payload (existing schema, `source: 'sentry'` new)

| Field | Value |
| --- | --- |
| `source` | `'sentry'` |
| `title` | Sentry issue title/message/culprit, in that precedence |
| `entity` | Resolved via `entityHints`: `service:<slug>` when a project slug is available (either shape); otherwise a non-resolving `project:<numeric-id>` hint, resolving to `{ kind: 'unknown', id: title }` |
| `rawSummary` | Title plus culprit when present |
| severity (`severityBasis`) | Via the new `sentry` arm in `resolveSeverity` → `sentrySeverity()`: `fatal→sev1`, `error→sev2`, `warning/info/debug/unknown→sev3`. **Must never read `basis: "cloudwatch state=ALARM"`** — that is the exact regression this feature's `normalize-sentry.spec.ts` asserts against. |
| `rawPayload` | The full, unredacted request body (deliberate — see spec Assumptions) |

## Idempotency / replay

Sentry may retry a webhook delivery (its own retry policy). This feature does **not** deduplicate —
matching Datadog/CloudWatch/Coralogix (none of which deduplicate either); each accepted delivery opens
its own incident through the same pipeline they already use (spec Edge Cases). Deduplication via
`externalRef` (the mechanism PagerDuty/Opsgenie/GitHub use on their own signature-verified routes) is
explicitly out of scope for this feature — recorded as a clean future hardening, not a gap introduced
silently.

## Non-goals reaffirmed

- No `Sentry-Hook-Signature` verification (Clarification #2 — authentication is the existing ingest
  token, not a Sentry-specific signature scheme).
- No new controller, guard, or body-size limit — the shared endpoint's existing 12 MB global JSON
  limit applies unchanged.
