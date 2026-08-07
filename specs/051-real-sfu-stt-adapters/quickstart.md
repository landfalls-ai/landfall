# Quickstart — 051 Real SFU + STT adapters

Two audiences: the **implementer** (an agent, with no credentials) and the **operator** (a human,
who has them). The split is the whole point of the feature.

---

## Part A — For the implementer (no credentials, ever)

Everything in this feature is buildable and fully testable with **no real credential**, because both
providers are exercised against in-process simulated servers.

```bash
pnpm install
pnpm nx run voice:test
pnpm nx run integrations:test
pnpm nx run core-api:test
pnpm nx run-many -t typecheck
```

**What you must never do** (GR-001): obtain, enter, or commit a LiveKit API secret, an OpenAI API
key, or any other provider credential; add one to `.env`, to a Terraform file, to SSM, or to a test
fixture. Every secret a test uses is generated per run with `randomBytes`.

**Two checks that must stay green, unmodified**:

```bash
pnpm exec jest --config apps/core-api/jest.config.ts -t "streaming"   # SC-008
pnpm exec jest --config apps/core-api/jest.config.ts -t "no-voice-credentials"  # SC-009
```

If either forces you to edit `streaming-mock-only.spec.ts`, **stop** — the scope has drifted into
the streaming/Egress work this feature explicitly excludes.

---

## Part B — For the operator: enabling real voice for one organization

Nothing below requires a redeploy, an environment variable, or a code change (SC-011).

### 1. Stand up (or point at) a LiveKit deployment

Self-hosted, one binary:

```bash
docker run --rm -p 7880:7880 -p 7881:7881 livekit/livekit-server --dev
```

Dev mode uses the well-known key/secret pair `devkey` / `secret` — **fine for a throwaway local
server, never for anything reachable**. For a real deployment, generate a key pair with
`livekit-server generate-keys` (or take one from LiveKit Cloud).

### 2. Configure the LiveKit connection

Settings → **Integrations** → **LiveKit** → Configure:

| Field | Value |
|---|---|
| `url` | `wss://livekit.yourcompany.example` (or `ws://localhost:7880` for the dev server) |
| `apiKey` | your LiveKit API key |
| `apiSecret` | your LiveKit API secret |

Landfall calls your server **before saving**. If the credentials are refused, **nothing is
persisted** — not the row, not the secret. Fix and retry.

Equivalent API call:

```bash
curl -X POST "$API/o/$SLUG/integrations/livekit/configure" \
  -H 'content-type: application/json' -H "cookie: $SESSION" \
  -d '{"config":{"url":"wss://…","apiKey":"…","apiSecret":"…"}}'
```

> **Several deployments?** Give each a `connectionId` and a `label`. Then **every** token request
> must name one — two unnamed connections is an `ambiguous` refusal, on purpose. Landfall will not
> guess which of your LiveKit deployments an incident belongs on.

### 3. Verify

```bash
curl -X POST "$API/o/$SLUG/incidents/$INCIDENT/voice/token" -H "cookie: $SESSION"
```

You should see `"simulated": false`, your own `url`, and a real JWT. Paste the token into
LiveKit's own connection tester to confirm a client can join.

### 4. (Optional) Configure transcription

Self-hosted, no credential at all:

```bash
docker run --rm -p 8000:8000 fedirz/faster-whisper-server:latest-cpu
```

Settings → **Integrations** → **Whisper** → Configure:

| Field | Value |
|---|---|
| `baseUrl` | `http://whisper.internal:8000/v1` — or `https://api.openai.com/v1` |
| `apiKey` | **leave blank** for a self-hosted server that needs none |
| `model` | leave blank for the default |

Landfall verifies by sending one synthesized silent clip before saving.

### 5. Verify transcription

```bash
curl -X POST "$API/o/$SLUG/incidents/$INCIDENT/voice/recording/start" \
  -H 'content-type: application/json' -H "cookie: $SESSION" -d '{"consent":true}'

curl -X POST "$API/o/$SLUG/incidents/$INCIDENT/voice/transcribe-audio" \
  -H 'content-type: application/json' -H "cookie: $SESSION" \
  -d "{\"audio\":\"$(base64 -i sample.webm)\",\"contentType\":\"audio/webm\"}"

curl "$API/o/$SLUG/incidents/$INCIDENT/voice/summary" -H "cookie: $SESSION"
```

The transcript appears as ordinary `voice.segment` events, so the summary, the postmortem voice
section, the vetting surface and the MCP brief all pick it up with no further work.

### 6. Turning it off

Delete the connection (Integrations → the connection → Remove). Its secret is deleted with it. The
token endpoint reverts to the simulated token immediately; the audio endpoint reverts to refusing
with `transcription_not_configured`. **No data is lost** — segments already on the timeline stay
where they are, because they are timeline events, not provider state.

---

## What this does *not* give you yet

- **Live captions from real audio.** Real-time streaming STT is out of scope (spec §"Out of scope"
  #1); the streaming endpoints still run the text mock.
- **Automatic recording of the room.** Landfall transcribes audio a client uploads. Pulling the
  room's own audio out of LiveKit needs LiveKit Egress + object storage + a retention policy, which
  remains the open 020b follow-up.
- **Speaker labels for a room mix.** Whisper does not diarize; every segment of an upload is
  attributed to the uploader. Per-track Egress recording is what solves this properly.

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Token still says `simulated: true` | no LiveKit connection resolved for this organization | check Integrations; a failed verify means nothing was saved |
| `409 ambiguous` | two or more unnamed connections for one provider | name a `connectionId` on the request, or remove the extra connection |
| `409 unknown-connection` | the named connection was deleted | it is an error on purpose — Landfall will not repoint you at a different deployment |
| `409 recording_not_active` | no consented recording is open | `POST voice/recording/start` with `consent: true` first |
| `409 transcription_not_configured` | no Whisper connection | configure one; Landfall will not invent transcript text |
| `400 audio_too_large` | over the 5 MiB decoded cap | split the clip — it is refused, never truncated |
| `502 transcription_failed` | your endpoint errored or is unreachable | check it; **zero** events were appended |
