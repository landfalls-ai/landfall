// events.ts — the voice.* timeline event vocabulary (feature 020). Voice activity
// is appended to the same event-sourced incident timeline as findings/queries/
// remediations, so the conversation is part of the record. Payloads carry
// provenance; segment text is untrusted data.
import type { VoiceProvenance, VoiceRecordingExpiredPayload, VoiceRecordingStartedMeta, VoiceRecordingStoppedMeta, VoiceSegment } from './types';

/** Dotted voice event types emitted onto the incident timeline. */
export const VOICE_EVENT_TYPES = {
  /** A recording session began (consent-gated; visible to participants). */
  RECORDING_STARTED: 'voice.recording_started',
  /** A recording session ended. */
  RECORDING_STOPPED: 'voice.recording_stopped',
  /** One diarized transcript segment ("who said what, when"). */
  SEGMENT: 'voice.segment',
  /**
   * The audio for one recording no longer exists (feature 051): the sweep or
   * an admin immediate-expire deleted every chunk. Appended by a SYSTEM actor
   * (`system:voice-retention`). Carries counts and ids only — never bytes or
   * a storage key (GR-004).
   */
  RECORDING_EXPIRED: 'voice.recording_expired',
} as const;

export type VoiceEventType = (typeof VOICE_EVENT_TYPES)[keyof typeof VOICE_EVENT_TYPES];

/** A minimal timeline event shape (matches the incident backbone append payload). */
export interface VoiceTimelineEvent {
  type: VoiceEventType;
  /** ISO 8601 wall-clock time the event maps to on the incident timeline. */
  occurredAt: string;
  payload: Record<string, unknown>;
}

/**
 * Build the payload for a `voice.segment` event (provenance embedded; text is
 * data). `utteranceId` (feature 048) is additive and optional: present only
 * when the segment carries one (the live path), so a batch-produced payload
 * is byte-identical to before this feature.
 */
export function segmentPayload(segment: VoiceSegment, provenance: VoiceProvenance): Record<string, unknown> {
  return {
    speaker: segment.speaker,
    startMs: segment.startMs,
    endMs: segment.endMs,
    text: segment.text,
    lang: segment.lang,
    ...(segment.confidence !== undefined ? { confidence: segment.confidence } : {}),
    ...(segment.utteranceId !== undefined ? { utteranceId: segment.utteranceId } : {}),
    provenance: { engine: provenance.engine, mode: provenance.mode, ...(provenance.recordingKey ? { recordingKey: provenance.recordingKey } : {}) },
  };
}

/**
 * Build the `voice.recording_started` payload (feature 020b, additive fields
 * feature 051). `recording` is supplied ONLY when audio capture is enabled and
 * a ledger row was minted — when omitted the payload is BYTE-IDENTICAL to the
 * pre-051 shape (FR-001/SC-013), which is what lets the existing voice
 * integration specs pass unmodified.
 */
export function recordingStartedPayload(
  base: { consent: true; startedBy: string; provenance: VoiceProvenance },
  recording?: VoiceRecordingStartedMeta,
): Record<string, unknown> {
  return {
    consent: base.consent,
    startedBy: base.startedBy,
    provenance: base.provenance,
    ...(recording
      ? { recordingId: recording.recordingId, retentionDays: recording.retentionDays, expiresAt: recording.expiresAt }
      : {}),
  };
}

/**
 * Build the `voice.recording_stopped` payload (feature 020b, additive fields
 * feature 051). `recording` is supplied ONLY when a ledger row exists for this
 * recording — omitted, the payload is byte-identical to before this feature.
 */
export function recordingStoppedPayload(
  base: { stoppedBy: string },
  recording?: VoiceRecordingStoppedMeta,
): Record<string, unknown> {
  return {
    stoppedBy: base.stoppedBy,
    ...(recording
      ? {
          recordingId: recording.recordingId,
          chunkCount: recording.chunkCount,
          totalBytes: recording.totalBytes,
          contentType: recording.contentType,
        }
      : {}),
  };
}

/**
 * Build the NEW `voice.recording_expired` payload (feature 051). Carries
 * counts and ids only — never bytes or a storage key (GR-004).
 */
export function recordingExpiredPayload(input: VoiceRecordingExpiredPayload): Record<string, unknown> {
  return {
    recordingId: input.recordingId,
    chunkCount: input.chunkCount,
    totalBytes: input.totalBytes,
    expiresAt: input.expiresAt,
    deletedAt: input.deletedAt,
    reason: input.reason,
  };
}
