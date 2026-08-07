# Contract — voice provider surfaces (051)

Two existing surfaces gain behaviour, one endpoint is added, and two providers join the existing
integrations API. Nothing else changes.

---

## 1. `POST /o/:slug/incidents/:incidentId/voice/token` — **behaviour change, shape unchanged**

Guards, route, and response shape are exactly as today. What changes is where the values come from.

**Response 201** (`VoiceRoomToken`, unchanged shape):

```json
{
  "room": "acme:11111111-1111-1111-1111-111111111111",
  "identity": "<verified session subject>",
  "token": "<signed JWT>",
  "url": "wss://livekit.acme.example.com",
  "expiresAt": "2026-08-07T13:00:00.000Z",
  "simulated": false
}
```

**Resolution table**

| Organization's `livekit` connections | Result |
|---|---|
| none | **201** with today's simulated token: `token` prefixed `sim.`, `url` `wss://simulated.local/rtc`, `simulated: true` |
| exactly one | **201** with a real signed token, the organization's own `url`, `simulated: false` |
| two or more, request names none | **409** `{ "error": "ambiguous", "detail": "<reason naming all candidates>" }` |
| request names one that does not exist | **409** `{ "error": "unknown-connection", "detail": "<reason>" }` |

An optional `connectionId` may be supplied (query or body) to name a connection; naming a
non-existent one is the `unknown-connection` error above, **never** a fallback to whatever remains.

Errors carry a reason because the caller is an authenticated member of the organization whose own
configuration is being described — this is not an unauthenticated surface where reason-free
responses matter (contrast feature 040's SNS endpoint).

---

## 2. `POST /o/:slug/incidents/:incidentId/voice/transcribe-audio` — **new**

Same guard chain as every other voice route: `SessionAuthGuard` + `PoliciesGuard` +
`@RequirePermission('member', { objectType: 'organization', param: 'slug' })`. Rate-limited well
below the streaming chunk route (which is 600/60s) — this one is human-frequency and each call
costs an outbound request and provider compute.

**Request**

```json
{
  "audio": "<base64>",
  "contentType": "audio/webm",
  "lang": "he"
}
```

- `audio` — **required**, base64. Decoded size cap **5 MiB** (the same number feature 025 enforces
  on artifact bytes); the existing 12 MiB JSON parser limit accommodates the encoded form.
- `contentType` — **required**, from the allow-list: `audio/wav`, `audio/webm`, `audio/ogg`,
  `audio/mpeg`, `audio/mp4`, `audio/flac`.
- `lang` — optional hint. The engine's reported language still wins.
- There is **no** `speaker` field. The speaker is the verified session subject (FR-013); accepting
  one from the body would let a member attribute words to someone else on an immutable timeline.

**Response 201**

```json
{ "engine": "whisper", "appended": 3, "lang": "he" }
```

**Errors**

| Condition | Status | Body |
|---|---|---|
| no `whisper` connection configured | 409 | `{ "error": "transcription_not_configured" }` |
| two or more unnamed connections | 409 | `{ "error": "ambiguous", "detail": "…" }` |
| named connection does not exist | 409 | `{ "error": "unknown-connection", "detail": "…" }` |
| no active consented recording | 409 | `{ "error": "recording_not_active" }` |
| missing / non-base64 `audio`, missing or non-allow-listed `contentType` | 400 | `{ "error": "invalid_audio" }` |
| decoded bytes over the cap | 400 | `{ "error": "audio_too_large" }` — **refused, never truncated** |
| provider unreachable, non-2xx, or unparseable response | 502 | `{ "error": "transcription_failed", "detail": "…" }` — **zero events appended** |

**Ordering guarantee**: consent is re-derived from the timeline *before* any byte leaves the
process, so a refused upload never reaches the organization's provider.

---

## 3. Integrations API — two new providers, **no new routes**

Both appear through the existing endpoints (`GET /o/:slug/integrations`,
`POST /o/:slug/integrations/:id/configure`, `POST /o/:slug/integrations/:id/health`,
`DELETE …/connections/:connectionId`) with no controller change.

### `livekit`

```
capabilities: ["media"]
fields:
  url        url     required  "LiveKit server URL (wss://…)"
  apiKey     text    required  "LiveKit API key"
  apiSecret  secret  required  "LiveKit API secret"
```

`verify()` → `ListRooms` on the organization's server with a 60-second, `roomList`-only admin token,
through `ctx.fetchImpl`.

| Outcome | `HealthResult` |
|---|---|
| 2xx | `{ ok: true, status: 'connected', detail: 'LiveKit credentials accepted (<host>)' }` |
| 401 / 403 | `{ ok: false, status: 'failed', detail: 'LiveKit rejected the API key/secret' }` |
| other non-2xx | `{ ok: false, status: 'failed', detail: 'LiveKit HTTP <status>' }` |
| transport error | `{ ok: false, status: 'failed', detail: '<message>' }` |

### `whisper`

```
capabilities: ["transcription"]
fields:
  baseUrl  url     required  "OpenAI-compatible base URL (…/v1)"
  apiKey   secret  optional  "Leave blank for a self-hosted server that needs no credential"
  model    text    optional  "Defaults to the adapter's documented default"
```

`verify()` → one transcription request carrying a **silent WAV synthesized in code** (no checked-in
fixture), through `ctx.fetchImpl`. Any 2xx is `connected`; 401/403 is a credential failure; anything
else is reported with its status.

### Verify-before-save

Both ids join the existing `VERIFY_BEFORE_SAVE` set, so `configure` runs the health check **before**
persisting. On failure: **nothing** is written — not the row, not the secret.

### Secrets

`apiSecret` / `apiKey` are declared `secret`, so `partitionSecrets` routes them to the
`SecretsBackend` and every read API returns only their key **names**. Asserted for both providers.

---

## 4. Internal contract — `IntegrationsService` connection resolution

```
resolveIntegrationConfig(slug, integrationId, connectionId?):
  Promise<
    | { status: 'ok'; connectionId: string; config: IntegrationConfigValues }
    | { status: 'not-configured' | 'ambiguous' | 'unknown-connection'; reason: string }
  >
```

- Server-side only. `config` merges non-secrets with resolved secrets and is **never** returned by a
  controller.
- Fails closed exactly as `configWithSecrets` does today: a secrets-backend error **propagates**
  (it is never caught here), and a read missing a key the row says is set is a refusal, never a
  partial credential set.
- The existing private `configWithSecrets` becomes a thin wrapper that collapses the three non-`ok`
  statuses to `undefined` and logs the same warning — **no behaviour change for any existing
  caller** (Slack, PagerDuty, the comms bridge), asserted by their existing tests passing
  unmodified.
