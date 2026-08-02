# Tasks: Voice Collaboration (020)

## 020a — pure transcript/timeline core (THIS increment)
- [x] T001 Scaffold libs/voice (jest lib) + @landfall/voice path
- [x] T002 types.ts — VoiceSegment, VoiceProvenance, VoiceTranscript, SpeakerStat, VoiceSummary (text = untrusted data)
- [x] T003 events.ts — VOICE_EVENT_TYPES (recording_started/stopped/segment) + segmentPayload (provenance embedded)
- [x] T004 correlate.ts — transcriptToTimelineEvents (base + startMs → wall-clock voice.segment events) + buildVoiceSummary (deterministic per-speaker/lang/digest; no model; text verbatim)
- [x] T005 test/voice.spec.ts — 4 tests (correlation offsets + provenance + raw text; invalid base throws; summary aggregation; empty transcript)

## 020b — core-api voice module (rooms/tokens/recording)
- [ ] T006 buy-vs-build note (research.md): OSS WebRTC SFU (LiveKit vs mediasoup/Janus) + STT (local Whisper vs providers) — Principle I evidence
- [x] T007 VoiceModule: per-incident room + simulated token issuance (SimulatedMediaServerAdapter; no real SFU creds) [020b]
- [x] T008 consent-gated recording lifecycle → voice.recording_started/stopped events (checkRecordingConsent requires consent===true). Object-storage recording + retention = 020b-follow-up [020b partial]
- [x] T009 append voice.segment events (segment ingestion) + GET summary projection + booted integration test [020b]

## 020c — STT adapter (Hebrew + English)
- [x] T010 SttAdapter port + MockSttAdapter (deterministic diarized transcript) + detectLang(he/en); wired to timeline via VoiceService.transcribe + POST .../voice/transcribe; local-Whisper/provider = follow-up [020c]
- [x] T011 he/en language detection per segment (batch path); live-streaming path = follow-up [020c partial] — delivered by `specs/048-live-streaming-transcription/`

## 020d — postmortem voice summary + web panel
- [x] T012 scribe: fold voice.segment events into a postmortem voice summary section (propose-only) [020d]
- [x] T013 web VoicePanel: join (simulated) + consent-gated record + live transcript, mounted in the war room; postmortem modal renders voice summary [020d]

## Guardrails (enforced across 020)
- Consent + privacy: recording opt-in + visible; voice/transcripts are PII — tenant isolation, retention, access control.
- Transcript text is DATA on the timeline — cannot trigger actions or widen scope; postmortem summary draft/propose-only.
- Autopilot NEVER wires real STT/media creds or a hosted SFU — dev/tests use a local model / mock + simulated token/media flow.

## Follow-up (carried from 018)
- [ ] T014 durable VAULT-backed ConfigStore (non-secrets→Postgres RLS; secret VALUES→External Secrets/Vault; never a plaintext DB column)
