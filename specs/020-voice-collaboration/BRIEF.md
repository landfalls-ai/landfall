# Roadmap seed — 020 voice-collaboration

A **voice-conversation service** for the war room: when members log in they can **join with voice** and
talk to each other live; the conversation can be **recorded and analyzed during or after**; the
recording is **transcribed (start with Hebrew + English)**, **matched into the investigation timeline**,
and **summarized into the postmortem**.

## Capabilities
- **Live multi-party voice** in a war room: members join a per-incident voice room and hear/talk to each
  other (mute/leave, presence ties into feature 006). Push-to-talk optional.
- **Recording** (consent-gated): the room conversation can be recorded per incident, stored in object
  storage, tenant-scoped, with a retention policy. Recording is explicit + visible to participants.
- **Transcription + analysis** (Hebrew + English to start): speech→text with speaker diarization ("who
  said what"), available **live (streaming)** and **after** (batch over the recording). Extensible to
  more languages.
- **Timeline matching**: transcript segments become event-sourced `voice.*` timeline events
  (utterance/segment: speaker + start/end time + text + provenance), correlated by time into the shared
  incident timeline alongside findings/queries/remediations — so the conversation is part of the record.
- **Postmortem summary**: the scribe (feature 008) consumes the voice transcript and adds a **voice
  summary** section to the postmortem draft (key discussion points, decisions voiced), draft/propose-only.

## Architecture (buy/adopt, CNCF-first — Principle I)
- **Media server**: adopt an OSS WebRTC SFU — evaluate **LiveKit** (open source, rooms + egress/recording
  + token auth; strong fit) vs mediasoup/Janus; the app issues room tokens + orchestrates, it does NOT
  hand-roll media. Record the buy-vs-build evidence (§14.4).
- **STT (Hebrew+English)**: a pluggable transcription adapter — a **local model (Whisper, multilingual)**
  for dev/tests + a provider option via the feature-018 integrations wizard for production. Diarization
  via the model/provider.
- **Storage**: recordings in object storage (S3/LocalStack in dev), signed URLs, tenant-scoped, retention.
- **Service**: a new NestJS service/module (e.g. `apps/voice` or a core-api `voice` module) that manages
  rooms/tokens, kicks off recording+transcription jobs, and emits `voice.*` timeline events.

## Guardrails (critical)
- **Consent + privacy**: recording is opt-in and visible; voice/transcripts are sensitive PII — tenant
  isolation, retention limits, access-controlled. Constitution II.
- **Untrusted transcript**: transcript text is DATA on the timeline — it cannot trigger actions or widen
  scope (prompt-injection defense); the postmortem summary is draft/propose-only (V).
- **No real credentials autonomously**: real STT/media provider creds are user-configured (feature 018
  wizard + health check); dev/tests use a **local Whisper model or a mock STT**. The autopilot NEVER
  wires real voice/STT credentials or a hosted media server.
- **Event-sourced**: `voice.*` events on the incident timeline (IV); recording metadata + transcript
  segments reconstructable; the audio blob lives in object storage referenced by the events.

## Decompose (large → increments)
020a rooms + join-with-voice (media server + tokens + presence) · 020b recording + storage (consent,
retention) · 020c transcription (Hebrew+English, local Whisper/mock) + diarization · 020d timeline
matching (`voice.*` segment events) · 020e postmortem voice-summary (scribe). Pure parts (segment→event
mapping, time-correlation, summary projection) are jest-gated; media/STT use local model/mock in tests.

Depends on / surfaces: 006 (presence in the room), 008 (postmortem), 018 (real STT/media provider via the
integrations wizard). specs/020/{spec,plan,tasks}.md before implementation (runbook).
