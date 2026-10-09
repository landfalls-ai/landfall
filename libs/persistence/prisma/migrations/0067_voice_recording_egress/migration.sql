-- 0067_voice_recording_egress — specs/20260919-voice-passive-presence.
--
-- Two additive, nullable columns on `voice_recordings` so a recording can be
-- produced by a LiveKit Room Composite Egress job (every participant's audio
-- mixed server-side into one file) instead of only one browser's own
-- MediaRecorder chunks. `egress_id` is the Egress job id; `output_key` is the
-- one object-store key holding the finished mixed file once Egress completes.
-- The existing chunk-count/total-bytes columns are untouched and remain the
-- path for a recording produced the old way (no code removed, no backfill:
-- both are NULL on every pre-existing row, which is exactly "not an Egress
-- recording").

ALTER TABLE "voice_recordings"
  ADD COLUMN "egress_id" TEXT,
  ADD COLUMN "output_key" TEXT;
