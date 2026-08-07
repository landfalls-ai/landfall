# Data model — 051 Real SFU + STT adapters

**There are no new persisted entities, no new tables, no schema change and no migration.** Every
durable thing this feature touches already exists. This document records the shapes it *adds in
code* and the rows it *reuses*.

---

## 1. Nothing new is persisted

| Concern | Where it lives | Change |
|---|---|---|
| LiveKit / Whisper connection config (non-secret) | `integration_configs` row, keyed `(tenantId, integrationId, connectionId)` — migration `0022`, feature 046 | **none** — two new `integrationId` values, no schema change |
| LiveKit API secret, Whisper API key | `SecretsBackend` (AWS Secrets Manager; LocalStack in dev/CI) — feature 041 | **none** — the existing `secretRef` path |
| Transcript | `voice.segment` timeline events — feature 020a | **none** — same event type, same payload shape |
| Health / staleness history | `lastHealthCheckAt` / `lastHealthStatus` on the same row — feature 019d | **none** |
| Uploaded audio bytes | **nowhere** (FR-014) | transcribed in-request, discarded |
| Room token | **nowhere** | minted per request, returned, never stored |

`VOICE_EVENT_TYPES` stays at exactly three members. `libs/persistence/prisma/schema.prisma` is
untouched. Both are asserted (SC-010).

---

## 2. Stored connection shapes (rows in the existing table)

### `livekit`

| Field | Type | Secret | Required | Notes |
|---|---|---|---|---|
| `url` | `url` | no | yes | The organization's LiveKit server, e.g. `wss://livekit.example.com`. Returned to clients as the token's `url`. |
| `apiKey` | `text` | no | yes | LiveKit API key. Becomes the token's `iss` claim. |
| `apiSecret` | `secret` | **yes** | yes | HS256 signing secret. Never returned by any read API. |

Several connections per organization are allowed (several deployments). Two unnamed ones →
`ambiguous`.

### `whisper`

| Field | Type | Secret | Required | Notes |
|---|---|---|---|---|
| `baseUrl` | `url` | no | yes | OpenAI-compatible base, e.g. `http://whisper.internal:8000/v1` or `https://api.openai.com/v1`. |
| `apiKey` | `secret` | **yes** | **no** | Omitted for a self-hosted server that needs no credential — the cheapest way for an operator to try this feature. |
| `model` | `text` | no | no | Defaults to the adapter's documented default. |

---

## 3. New in-code shapes (`libs/voice`)

### `AudioSttRequest` — input to the new port

| Field | Type | Notes |
|---|---|---|
| `incidentId` | `string` | carried onto the resulting `VoiceTranscript` |
| `audio` | `Uint8Array` | the decoded bytes; never stored |
| `contentType` | `string` | from the allow-list; passed through as the multipart part type |
| `filename` | `string` | derived from `contentType`; some engines key off the extension |
| `speaker` | `string` | the **verified session subject** (FR-013) — never body-supplied |
| `lang?` | `VoiceLang` | optional hint passed to the engine; the engine's answer still wins |

### `AudioSttAdapter` — the new port

```
transcribe(req: AudioSttRequest): Promise<VoiceTranscript>
```

Distinct from `SttAdapter` (text, sync) and `StreamingSttAdapter` (text chunks, sync). Both of those
are unchanged.

### `MediaServerAdapter.issueToken` — widened return

`VoiceRoomToken` → `VoiceRoomToken | Promise<VoiceRoomToken>`. Additive.
`SimulatedMediaServerAdapter` remains synchronous.

### `VoiceRoomToken` — **shape unchanged**

Only the *values* change when a real connection resolves: `token` is a real signed JWT, `url` is the
organization's own server, `simulated` is `false`.

---

## 4. Resolution outcome (new typed union, `apps/core-api`)

The four outcomes, reusing `resolveConnection` from `@landfall/integrations` unchanged:

| Status | Media token | Audio transcription |
|---|---|---|
| `ok` | real LiveKit token | transcribe |
| `not-configured` | **simulated token** (today's behaviour) | **409 `transcription_not_configured`** |
| `ambiguous` | **409**, reason names all candidates | **409**, same |
| `unknown-connection` | **409**, names the missing id | **409**, same |

There is deliberately no fifth, best-effort arm — adding one would reintroduce exactly the silent
wrong-account read feature 046 exists to prevent.

---

## 5. Mapping the engine's answer onto `VoiceSegment`

The OpenAI-compatible `verbose_json` response carries `language`, `duration`, and a `segments[]`
array of `{ start, end, text }` in **seconds**.

| `VoiceSegment` field | Source | Rule |
|---|---|---|
| `speaker` | the request's `speaker` | the verified session subject; identical on every segment of one upload |
| `startMs` / `endMs` | `segment.start * 1000`, `segment.end * 1000`, rounded | relative to **this upload**, not to the recording |
| `text` | `segment.text` | **verbatim** — no trim beyond the engine's own output, no normalization, no translation |
| `lang` | response `language`, else `detectLang(text)` | the engine's answer always wins when present |
| `confidence` | omitted | the contract's `avg_logprob` is not a 0..1 confidence and must not be presented as one |
| `utteranceId` | omitted | this is the batch path; `utteranceId` belongs to 048's live path |

Provenance on every appended event: `{ engine: <whisper adapter id>, mode: 'batch' }`. No
`recordingKey` — nothing was recorded to storage (FR-014).

An engine response with **no** segments appends **nothing** and reports zero, rather than appending
one empty segment.

---

## 6. LiveKit token claims

| Claim | Value | Why |
|---|---|---|
| `iss` | the connection's `apiKey` | LiveKit's convention |
| `sub` / identity | the caller's verified session subject | FR-013/FR-019; never from the body |
| `nbf` / `exp` | now / now + TTL (existing 1h default) | unchanged from the simulated adapter |
| `video.room` | `{slug}:{incidentId}` | unchanged from the simulated adapter |
| `video.roomJoin` | `true` | the point of the token |
| `video.canPublish`, `canSubscribe`, `canPublishData` | `true` | a participant |
| `video.roomAdmin`, `roomList`, `roomCreate` | **absent** | least privilege (Principle II/V) — a participant token must not be able to administer the deployment |

The **admin** token minted inside `verify()` is a separate, 60-second token carrying `roomList` only.
It is never returned to any client.
