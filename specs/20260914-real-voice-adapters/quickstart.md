# Real voice, locally

Defaults are the simulated media token and the mock speech engine; nothing below is needed for
tests or the collaboration harness. This is how to hear a teammate and get real transcription.

## 1. The media server

```bash
pnpm dev:up                       # now includes `livekit` (ws 7880, ICE tcp 7881 / udp 7882)
```

`deploy/docker/livekit.yaml` carries LiveKit's own placeholder key pair (`devkey`/`secret`) and
advertises `127.0.0.1` as the ICE address, which is what a browser on the host can reach.

On macOS, Docker Desktop's UDP proxy breaks WebRTC. Run the binary natively instead, same port and
pair: `brew install livekit && livekit-server --dev --node-ip 127.0.0.1`. If the macOS application
firewall is on in stealth mode, non-loopback UDP to the server is dropped and browsers will report
"could not establish pc connection"; allow `livekit-server` in System Settings → Network → Firewall,
or test against a deployed server.

## 2. A speech engine (optional)

Any OpenAI-compatible speech API. With no credential, a local Whisper server:

```bash
docker run -d --name landfall-speaches -p 8000:8000 ghcr.io/speaches-ai/speaches:latest-cpu
curl -X POST http://localhost:8000/v1/models/Systran/faster-whisper-tiny   # download once
```

Or OpenAI: `VOICE_STT_URL=https://api.openai.com/v1`, `VOICE_STT_API_KEY=...`, model `whisper-1`.

## 3. core-api

```bash
VOICE_AUDIO_ENABLED=true \
VOICE_MEDIA_PROVIDER=livekit LIVEKIT_URL=ws://localhost:7880 LIVEKIT_API_KEY=devkey LIVEKIT_API_SECRET=secret \
VOICE_STT_PROVIDER=openai-compatible VOICE_STT_URL=http://localhost:8000/v1 VOICE_STT_MODEL=Systran/faster-whisper-tiny \
pnpm nx serve core-api
```

`GET /o/<slug>/incidents/<id>/voice/capabilities` should answer
`{"media":"livekit","simulatedMedia":false,"speechEngine":"openai-compatible"}`.

## 4. In the browser

Open the same incident as two members in two browsers (or two profiles). Each joins the voice
room on entering the incident; the modal (🎙 on the roster line) says "Audio is live through the
livekit room" and offers Mute. Talk: the other side hears you, and your chip lights up from the
SFU's own speaker detection.

Tick "I consent to recording" and Start recording. In Chrome, Edge or Safari your words appear as
a live partial under your name and land as `voice.segment` rows when each utterance ends. Audio
chunks upload every 5 s. In Firefox there are no live captions; after Stop, "Transcribe recording
(openai-compatible)" sends the stored audio to the engine.

## 5. Without a browser

```bash
node libs/diagnosis-agent/local-harness/.runs/voice-e2e.mjs <slug> <incidentId> <outDir>
```

Two Playwright Firefox contexts with fake microphones join the room, one records, the browser
uploads audio chunks, and the engine transcribes them. The media hop is not something an automated
browser can prove on a firewalled Mac (see the plan's "Verified" section); it reports what the SFU
and the browser said. `VOICE_E2E_BROWSER=chromium` tries Chromium, whose fake microphone stalls
behind macOS's microphone gate here.

For the batch path alone, upload any wav/webm as one chunk and call
`POST .../voice/recordings/<recordingId>/transcribe {"speaker":"<name>"}`; the summary and the
postmortem's voice section pick the segments up.
