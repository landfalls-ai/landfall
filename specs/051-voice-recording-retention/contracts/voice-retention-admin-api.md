# Contract: voice retention administration (feature 051, US3)

Two routes, both **administrator-gated** — `@RequirePermission('admin', { objectType: 'organization',
param: 'slug' })`, matching `guest-join.controller.ts`, `sso-policy.controller.ts` and the SCIM admin
controller. A plain member is refused (FR-023 / US3 acceptance 4).

Both exist only when `VOICE_AUDIO_ENABLED=true`.

---

## `GET /o/:slug/voice/retention`

**Response 200**

```jsonc
{
  "retentionDays": 30,        // the EFFECTIVE window used for new recordings
  "source": "default",        // "default" | "organization"
  "limits": { "minDays": 1, "maxDays": 90, "defaultDays": 30 }
}
```

`source` is `"organization"` when the organization has set its own value, `"default"` when it has not.
Making the distinction visible matters: an administrator needs to know whether they are looking at their
own decision or at the platform's.

---

## `PATCH /o/:slug/voice/retention`

**Request**

```jsonc
{ "retentionDays": 7 }        // or { "retentionDays": null } to restore the platform default
```

**Response 200** — the same shape as `GET`, reflecting the new value, plus:

```jsonc
{ "…": "…", "recordingsShortened": 3 }
```

`recordingsShortened` counts not-yet-deleted recordings whose effective expiry moved **earlier** as a
result. It is always `0` when the window was lengthened.

**Behaviour**

- The new value applies to all **future** recordings in this organization.
- For **existing** not-yet-deleted recordings, the effective expiry moves to
  `LEAST(expires_at, started_at + retentionDays)` — i.e. **only earlier, never later** (FR-024).
  Retroactively extending retention on audio that was consented to under a shorter window is a consent
  violation, not a configuration change (research §7).
- The timeline's stamped `expiresAt` on `voice.recording_started` is **not** rewritten. It records what was
  consented to; the ledger records what will actually happen. They are allowed to differ.

**Errors**

| Status | `error` | When |
|---|---|---|
| 400 | `invalid_retention` | Not an integer, or outside `[minDays, maxDays]`. There is **no** value meaning "keep forever" (SC-008). |
| 403 | — | Caller is not an organization administrator (framework response). |

---

## `POST /o/:slug/incidents/:incidentId/voice/recordings/:recordingId/expire`

Expires one recording **immediately**. Administrator-gated.

**Response 200**

```jsonc
{ "recordingId": "0199a1f2-…", "state": "deleted", "chunksDeleted": 42, "deletedAt": "2026-08-03T12:00:00.000Z" }
```

When the call returns, the bytes are already gone from the object store, the ledger row reads `deleted`,
and `voice.recording_expired` (with `"reason": "admin-expire"`) is on the incident's timeline.

This runs the **same** `expireOne()` routine the scheduled sweep runs — one code path, so the immediate and
the scheduled route cannot drift apart (FR-025).

**Errors**

| Status | `error` | When |
|---|---|---|
| 404 | `not_found` | Unknown recording, wrong incident, or wrong organization. Byte-identical to any other `not_found`. |
| 200 | — | Already deleted: idempotent, returns the existing terminal state with `chunksDeleted: 0`. |
| 403 | — | Caller is not an organization administrator. |
