# Contract: Public Status Read API

## `GET /public/o/:slug/status`

**Auth**: none. **Rate limit**: per-IP throttle (research.md Decision 5).
**Cache**: `Cache-Control: public, max-age=30` (or similar short TTL) on
every response, including the 404 case below — a disabled/unknown org's
"not found" response is just as cacheable as an enabled one's feed, which is
also part of what keeps FR-003's byte-identical-response guarantee cheap to
serve at scale.

### 200 response (org exists and `publicStatusPageEnabled === true`)

```json
{
  "organization": "Acme",
  "updates": [
    {
      "postedAt": "2026-08-09T12:00:00.000Z",
      "kind": "status-update",
      "body": "We have identified the cause of elevated error rates and are deploying a fix."
    }
  ]
}
```

- `organization`: the org's **display name**, never its slug-as-identifier
  or any internal id (mirrors this platform's never-a-raw-identifier
  discipline — the slug is already in the URL the visitor navigated to, so
  this is not new exposure, but the response body itself carries no id).
- `updates`: reverse-chronological, only messages with `channel ===
  'public-status'` and an `approved` state, each carrying only `postedAt`
  (the approval timestamp), `kind` (the existing comms message kind —
  `status-update` or `milestone`), and `body` (the approved text verbatim).
  **No `incidentId`, no severity, no entity, no author identity, no message
  version, no raw event `seq`.**

### 404 response (org unknown OR `publicStatusPageEnabled === false`)

```json
{ "message": "Not found" }
```

Byte-identical for both cases (FR-003/SC-004) — the handler MUST NOT branch
on "org exists but disabled" vs "org doesn't exist" in any way that produces
a different response body, status code, header set, or timing profile an
attacker could distinguish through ordinary means.

### 429 response (rate limit exceeded)

Standard `@nestjs/throttler` 429 shape, consistent with this platform's other
public endpoints (e.g. `opsgenie-webhook.controller.ts`).

## What this endpoint explicitly does NOT do

- No pagination in v1 (component/uptime minimalism, per spec.md Assumptions)
  — a reasonable cap (e.g. most recent 50 updates) is applied server-side
  rather than returning unbounded history, but this is a size cap, not a
  pagination contract.
- No filtering/query parameters — the whole feed or nothing.
- No webhook/RSS output format — JSON only in this contract; the `apps/web`
  page renders it, it does not proxy a different format.
