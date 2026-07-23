# Feature Specification: Voice Collaboration

**Branch**: `020-voice-collaboration` | **Created**: 2026-07-23 | **Status**: In progress (020a pure core)
**Input**: See BRIEF.md. A voice-conversation service for the war room: members join with voice and talk
live; the conversation can be recorded (consent-gated) and analyzed during/after; transcribed (Hebrew +
English to start) with speaker diarization; transcript segments become event-sourced `voice.*` timeline
events correlated by time into the shared incident timeline; the scribe adds a voice summary to the
postmortem draft (propose-only).

## User Scenarios
### US1 — Live multi-party voice (P1)
Members join a per-incident voice room and hear/talk to each other (mute/leave; presence ties to feature
006). The app issues room tokens against an adopted OSS WebRTC SFU; it does NOT hand-roll media.
### US2 — Consent-gated recording (P1)
Recording is explicit + visible to participants; the room conversation is recorded per incident to
object storage, tenant-scoped, with a retention policy.
### US3 — Transcription + diarization (P1, Hebrew + English)
Speech→text with "who said what", available live (streaming) and after (batch). Pluggable STT adapter:
a local model (Whisper) / mock in dev+tests; a provider via the feature-018 wizard for prod.
### US4 — Timeline matching (P1, 020a core)
Transcript segments become `voice.segment` timeline events (speaker + start/end + text + provenance),
correlated by time into the shared incident timeline alongside findings/queries/remediations.
### US5 — Postmortem voice summary (P2)
The scribe (feature 008) consumes the transcript and adds a voice summary section to the postmortem
draft (key discussion points; per-speaker rollup), draft/propose-only.

## Requirements
- FR-001 (020a): a pure `@landfall/voice` model — VoiceSegment/VoiceTranscript + the `voice.*` event
  vocabulary + `transcriptToTimelineEvents` (base + offset → wall-clock events) + `buildVoiceSummary`
  (deterministic per-speaker/lang/digest rollup). Transcript text is UNTRUSTED DATA — never interpreted.
- FR-002 (020b): core-api voice module — room/token orchestration against an adopted SFU; consent-gated
  recording lifecycle emitting `voice.recording_started/stopped`; append `voice.segment` events.
- FR-003 (020c): a pluggable STT adapter port (local Whisper / mock in dev+tests; provider via 018) with
  diarization; live + batch.
- FR-004 (020d): scribe voice-summary section in the postmortem draft; a web voice panel (join/mute/
  leave + live transcript).
- Guardrail: consent + privacy (voice/transcripts are PII — tenant isolation, retention, access control);
  transcript text cannot trigger actions or widen scope; the summary is draft/propose-only; the autopilot
  NEVER wires real STT/media creds — dev/tests use a local model or a mock + simulated token/media flow.

## Success Criteria
- SC-001 (020a): transcript→timeline correlation + voice summary unit-tested; deterministic; text never
  rewritten; empty transcript yields a zeroed summary.
- SC-002: a member can join a voice room, recording is consent-gated + visible, and a transcript appears
  as `voice.segment` events on the incident timeline.
- SC-003: the postmortem draft includes a voice summary; 0 real voice/STT credentials used by the autopilot.

## Assumptions
- Buy/adopt CNCF-first: an OSS WebRTC SFU (LiveKit candidate) + an STT model/provider; the app orchestrates
  tokens/jobs, not media. Recordings in object storage (LocalStack S3 in dev). Reuses 006 presence, 008
  scribe, 018 integrations (provider creds + health), the incident event backbone.
