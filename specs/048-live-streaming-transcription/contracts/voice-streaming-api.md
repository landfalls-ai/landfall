# Contract: Voice Streaming Session REST API (feature 048)

Three endpoints added to the existing member-gated voice controller
(`apps/core-api/src/voice/voice.controller.ts`,
`@Controller('o/:slug/incidents/:incidentId/voice')`).

**Inherited, unchanged from 020b — not restated per endpoint:**

- `SessionAuthGuard` + `PoliciesGuard` + `@RequirePermission('member', { objectType: 'organization', param: 'slug' })`.
- The **actor is always the verified session subject** (`req.user.sub`); it is never read from the body.
- `401` without a valid session; `403` for a non-member; `404` for an unknown slug/incident.
- The global `ThrottlerGuard` applies; the chunk route overrides the limit (research §7).

**Precondition shared by `open` and `chunk` (FR-012)**: the incident's timeline must show an active
consent-gated recording — a `voice.recording_started` with no later `voice.recording_stopped`. Otherwise
`409 recording_not_active`. This is the existing 020b consent gate, re-derived from the timeline so it
holds on any replica; no new consent concept is introduced.

---

## `POST /o/:slug/incidents/:incidentId/voice/stream/open`

Opens a streaming transcription session.

**Request body**: none required.

**Response `201`**

```jsonc
{
  "sessionId": "vs_9f2c1ab4e7d0",
  "engine":    "mock-stream",
  "startedAt": "2026-08-03T09:14:22.104Z",
  "limits": { "maxTextChars": 4000, "maxFinals": 2000 }
}
```

**Errors**

| Status | Code | When |
|---|---|---|
| `409` | `recording_not_active` | No active consent-gated recording on this incident. |

---

## `POST /o/:slug/incidents/:incidentId/voice/stream/:sessionId/chunk`

Pushes one hypothesis for one utterance. This is the high-frequency route.

**Throttle**: 600 requests / 60s per caller (overrides the global 300/60s).

**Request body** — one `SttStreamChunk` (see [data-model.md §2](../data-model.md)):

```jsonc
{
  "utteranceId": "u-7f3a91c2",
  "revision":    3,
  "speaker":     "alice",
  "startMs":     0,
  "endMs":       2100,
  "text":        "The 5xx started right",
  "isFinal":     false,
  "lang":        "en",          // optional; absent → detected (he/en)
  "confidence":  0.71           // optional
}
```

**Response `201`**

```jsonc
{
  "outcome":     "broadcast",       // "broadcast" | "append" | "drop"
  "utteranceId": "u-7f3a91c2",
  "reason":      null,              // set only when outcome === "drop"
  "appended":    0,                 // 1 when a voice.segment was written, else 0
  "finalsAppended": 4               // running total for this session
}
```

`reason` ∈ `stale-revision` | `already-finalized` | `duplicate-final` | `empty-text`.

A drop is **`201`, not an error** — superseded and duplicate results are the normal, expected shape of a
stream, and a client must not treat them as failures or retry them.

**Behaviour**

- `isFinal: false` and accepted → a `voice.partial` is broadcast into the incident's realtime room.
  Nothing is persisted.
- `isFinal: true` and accepted → **one** `voice.segment` timeline event is appended immediately (not at
  close), through the existing audited append path, carrying the text verbatim, `utteranceId`, and
  provenance `{ engine, mode: "live" }`.
- A final whose `utteranceId` already appears as a `voice.segment` on this incident appends **nothing** and
  returns `outcome: "drop", reason: "duplicate-final"` — including on a replica that never saw this session
  opened (FR-015).
- Realtime broadcast is best-effort: a broadcast failure never fails the request and never prevents an
  append (FR-018).

**Errors**

| Status | Code | When |
|---|---|---|
| `400` | `text_too_long` | `text` exceeds 4,000 chars. **Never truncated** — a truncated transcript line is a falsified record (FR-019). |
| `400` | `invalid_chunk` | Missing/ill-typed `utteranceId`, `revision`, `speaker`, `startMs`, `endMs`, `text`, `isFinal`; `endMs < startMs`; non-finite numbers. |
| `409` | `recording_not_active` | Consent precondition failed. |
| `409` | `session_closed` | The session was closed. |
| `429` | — | Throttled. |
| `429` | `session_final_cap` | The session has already appended 2,000 finals. |

---

## `POST /o/:slug/incidents/:incidentId/voice/stream/:sessionId/close`

Closes the session, flushing every still-open utterance into a `voice.segment` append (using its last
accepted partial), then marking the session terminal.

**Request body** (optional):

```jsonc
{
  "pendingChunks": [
    // zero or more SttStreamChunk bodies (same shape as the chunk endpoint,
    // §above) — the caller's own last-known state for any utterance it
    // never saw finalized. Recovery path for the case below. Capped at 20.
  ]
}
```

**Response `201`**

```jsonc
{
  "closed": true,
  "flushed": 1,          // utterances finalized by the flush
  "finalsAppended": 12   // total voice.segment events this session appended
}
```

**Behaviour**

- Idempotent: closing an already-closed session returns `closed: true, flushed: 0`.
- An open (not-yet-final) utterance's text lives ONLY in the in-process session of whichever replica
  last accepted a chunk for it (FR-021). **Closing a session this replica has no memory of therefore has
  nothing local to flush, by construction** — unless the request supplies `pendingChunks`. Each supplied
  chunk is folded through the exact same path a live `chunk` push would use (consent gate, revision/
  staleness checks, at-most-once append via the timeline), so a stale, duplicate, or already-finalized
  entry is harmless and a malformed one is dropped rather than failing the close. A caller with nothing to
  recover (or that never had a chunk to begin with) omits it and gets `flushed: 0`, same as before.
- `pendingChunks` is refused (silently, without failing the close) if the incident's timeline no longer
  shows an active consent-gated recording — it is a write path and MUST pass the same FR-012 gate as
  `chunk`, not a way to inject content after recording stops.
- A chunk pushed after close is refused with `409 session_closed`.
- An **abandoned** session (never closed, swept on the 15-minute idle TTL) flushes **nothing**. An
  abandoned guess is not a record.

---

## Unchanged endpoints (FR-023 / SC-005)

These keep their exact current behaviour and are **not** given the consent precondition — the asymmetry is
deliberate and recorded in spec §Out of scope:

- `POST .../voice/token`
- `POST .../voice/recording/start` · `POST .../voice/recording/stop`
- `POST .../voice/segments`
- `POST .../voice/transcribe`
- `GET .../voice/summary` — response shape unchanged; segments are now ordered by `(startMs, seq)` before
  the digest is built, which is a no-op for batch-produced transcripts (SC-008).
