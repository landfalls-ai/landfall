# Contract: voice recording audio API (feature 049)

All routes live on the **existing** `@Controller('o/:slug/incidents/:incidentId/voice')` guard chain:
`SessionAuthGuard` + `PoliciesGuard` + `@RequirePermission('member', { objectType: 'organization', param:
'slug' })`. The actor is **always** the verified session subject; nothing here reads an identity from a
body.

Every route in this document exists **only** when `VOICE_AUDIO_ENABLED=true`. When false the audio
controller is not registered, so these paths return the framework's ordinary 404 (FR-001).

---

## Changed: `POST /o/:slug/incidents/:incidentId/voice/recording/start`

Unchanged request (`{ "consent": true }`) and unchanged refusal without consent (400).

**Response 201 — when audio is enabled** (additive fields only):

```jsonc
{
  "recording": true,
  "provenance": { "engine": "simulated", "mode": "live" },
  "recordingId": "0199a1f2-…",
  "retentionDays": 30,
  "expiresAt": "2026-09-02T10:14:03.000Z"
}
```

When audio is disabled the response is byte-identical to today's (`{ recording, provenance }`).

Starting a recording while one is already active is refused: `409 { "error": "recording_already_active" }`.

---

## Changed: `POST /o/:slug/incidents/:incidentId/voice/recording/stop`

**Response 201 — when audio is enabled:**

```jsonc
{
  "recording": false,
  "recordingId": "0199a1f2-…",
  "chunkCount": 42,
  "totalBytes": 1893271,
  "contentType": "audio/webm"
}
```

Stopping when nothing is active stays as today.

---

## New: `POST /o/:slug/incidents/:incidentId/voice/recordings/:recordingId/audio`

Uploads one contiguous audio chunk. Rate-limited at **120 requests / 60 s** per caller (an override on the
global throttle), which is ~10× the rate a 5-second `MediaRecorder` timeslice produces.

**Request**

```jsonc
{
  "contentType": "audio/webm",
  "dataBase64": "GkXfo59Ch…"
}
```

`seq` is **not** accepted. The server allocates it (FR-005).

**Response 201**

```jsonc
{ "recordingId": "0199a1f2-…", "seq": 41, "size": 45120, "totalBytes": 1893271, "chunkCount": 42 }
```

**Errors** — every body is `{ "error": "<code>" }` and carries no other detail.

| Status | `error` | When |
|---|---|---|
| 400 | `invalid_chunk` | `dataBase64` missing / not a string / not valid base64 / decodes to zero bytes. |
| 409 | `recording_not_active` | No `voice.recording_started` without a later `voice.recording_stopped` on this incident, **or** the active recording's id ≠ `:recordingId`. |
| 404 | `not_found` | `:recordingId` is unknown, or belongs to another incident or organization. Byte-identical to any other `not_found`. |
| 410 | `gone` | The recording's bytes have been deleted. |
| 413 | `chunk_too_large` | The chunk exceeds `VOICE_MAX_AUDIO_CHUNK_BYTES`. Refused, never truncated. |
| 413 | `recording_too_large` | The chunk would push the recording past `VOICE_MAX_RECORDING_BYTES`. Refused, never truncated. |
| 415 | `unsupported_audio_type` | `contentType` is not on the allow-list, **or** differs from the type fixed by this recording's first chunk. |
| 429 | — | Throttled (framework response). |

**Ordering guarantee**: the ledger's `chunk_count` / `total_bytes` are advanced **before** the object write
(research §6). A caller that receives a 5xx after a store failure may see `chunkCount` include a chunk that
was not stored; retrying is safe and allocates a fresh sequence number.

---

## New: `GET /o/:slug/incidents/:incidentId/voice/recordings`

Lists this incident's recordings.

**Response 200**

```jsonc
{
  "recordings": [
    {
      "recordingId": "0199a1f2-…",
      "startedAt": "2026-08-03T10:14:03.000Z",
      "stoppedAt": "2026-08-03T10:51:44.000Z",
      "chunkCount": 42,
      "totalBytes": 1893271,
      "contentType": "audio/webm",
      "retentionDays": 30,
      "expiresAt": "2026-09-02T10:14:03.000Z",
      "state": "stopped",
      "playbackAvailable": true
    }
  ]
}
```

`playbackAvailable` is `state !== 'deleted' && !isExpired(expiresAt, now)` — computed at read time, so a
recording past its expiry reads as unavailable even before the sweep has run.

**No storage key, no bucket name, no signed URL appears in this response** (FR-013 / SC-007).

---

## New: `GET /o/:slug/incidents/:incidentId/voice/recordings/:recordingId/audio/:seq`

Returns the raw bytes of one chunk, proxied through the API.

**Response 200**

| Header | Value |
|---|---|
| `Content-Type` | The **declared** type recorded at upload — never sniffed from the store. |
| `Content-Length` | The chunk's byte length. |
| `Cache-Control` | `private, no-store` |
| `Content-Disposition` | `inline` |

Body: the chunk's bytes, byte-identical to what was uploaded.

**Errors**

| Status | `error` | When |
|---|---|---|
| 404 | `not_found` | Unknown `:recordingId`, wrong incident, wrong organization, or `:seq` outside `[0, chunkCount)`. **The object store is not read.** |
| 410 | `gone` | The recording is `deleted`, **or** past its effective expiry and not yet swept. |

There is deliberately **no** presigned-URL variant of this route, and no configuration that produces one.

Byte-range requests are not supported in this slice (spec §Out of scope 4); chunks are individually
addressable, which provides coarse seeking.
