// events.ts — the voice.* timeline event vocabulary (feature 020). Voice activity
// is appended to the same event-sourced incident timeline as findings/queries/
// remediations, so the conversation is part of the record. Payloads carry
// provenance; segment text is untrusted data.
import type { VoiceProvenance, VoiceSegment } from './types';

/** Dotted voice event types emitted onto the incident timeline. */
export const VOICE_EVENT_TYPES = {
  /** A recording session began (consent-gated; visible to participants). */
  RECORDING_STARTED: 'voice.recording_started',
  /** A recording session ended. */
  RECORDING_STOPPED: 'voice.recording_stopped',
  /** One diarized transcript segment ("who said what, when"). */
  SEGMENT: 'voice.segment',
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
