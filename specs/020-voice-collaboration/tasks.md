# Tasks: Voice Collaboration (020)

## 020a — pure transcript/timeline core (THIS increment)
- [x] T001 Scaffold libs/voice (jest lib) + @landfall/voice path
- [x] T002 types.ts — VoiceSegment, VoiceProvenance, VoiceTranscript, SpeakerStat, VoiceSummary (text = untrusted data)
- [x] T003 events.ts — VOICE_EVENT_TYPES (recording_started/stopped/segment) + segmentPayload (provenance embedded)
- [x] T004 correlate.ts — transcriptToTimelineEvents (base + startMs → wall-clock voice.segment events) + buildVoiceSummary (deterministic per-speaker/lang/digest; no model; text verbatim)
- [x] T005 test/voice.spec.ts — 4 tests (correlation offsets + provenance + raw text; invalid base throws; summary aggregation; empty transcript)

## 020b — core-api voice module (rooms/tokens/recording)
- [ ] T006 buy-vs-build note (research.md): OSS WebRTC SFU (LiveKit vs mediasoup/Janus) + STT (local Whisper vs providers) — Principle I evidence
- [ ] T007 VoiceModule: per-incident room + token issuance against the SFU (app issues tokens, does NOT hand-roll media); SIMULATED token/media flow in dev (no real SFU creds)
- [ ] T008 consent-gated recording lifecycle → emit voice.recording_started/stopped timeline events; recording to object storage (LocalStack S3 in dev), tenant-scoped + retention
- [ ] T009 append voice.segment events (via transcriptToTimelineEvents) + booted integration test

## 020c — STT adapter (Hebrew + English)
- [ ] T010 SttAdapter port {transcribe(audio|stream): VoiceTranscript} with diarization; MockSttAdapter (dev/tests) + a local-Whisper adapter; a provider option via the 018 wizard (creds user-entered)
- [ ] T011 live (streaming) + batch (over recording) paths; language detection he/en

## 020d — postmortem voice summary + web panel
- [ ] T012 scribe: fold buildVoiceSummary output into the postmortem draft (a voice summary section; propose-only)
- [ ] T013 web voice panel: join/mute/leave + live transcript in the war room (presence ties to 006)

## Guardrails (enforced across 020)
- Consent + privacy: recording opt-in + visible; voice/transcripts are PII — tenant isolation, retention, access control.
- Transcript text is DATA on the timeline — cannot trigger actions or widen scope; postmortem summary draft/propose-only.
- Autopilot NEVER wires real STT/media creds or a hosted SFU — dev/tests use a local model / mock + simulated token/media flow.

## Follow-up (carried from 018)
- [ ] T014 durable VAULT-backed ConfigStore (non-secrets→Postgres RLS; secret VALUES→External Secrets/Vault; never a plaintext DB column)
