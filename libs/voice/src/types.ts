// @landfall/voice types (feature 020). Pure model for war-room voice conversation:
// a transcript is an ordered list of diarized segments ("who said what, when"). All
// times are milliseconds relative to the recording start; a base incident timestamp
// maps them onto the event-sourced incident timeline. Transcript text is UNTRUSTED
// DATA (constitution V): it is recorded and correlated, never interpreted as a
// command and never able to trigger an action or widen scope.

/** Spoken language of a segment. Hebrew + English to start; open string for more. */
export type VoiceLang = 'he' | 'en' | string;

/** One diarized utterance: a speaker + a time span + the transcribed text. */
export interface VoiceSegment {
  /** Diarization label / participant id ("who"). Stable within a transcript. */
  speaker: string;
  /** Start offset from the recording start, in ms (>= 0). */
  startMs: number;
  /** End offset from the recording start, in ms (>= startMs). */
  endMs: number;
  /** The transcribed text (UNTRUSTED — data only). */
  text: string;
  /** Detected language of this segment. */
  lang: VoiceLang;
  /** Optional STT confidence 0..1. */
  confidence?: number;
  /**
   * The streaming utterance this segment was finalized from (feature 048).
   * Absent on every segment appended before this feature and on every
   * batch-appended segment thereafter — additive and optional so existing
   * rows and the batch payload shape are untouched. It is the key for the
   * durable at-most-once check on the live path (FR-015).
   */
  utteranceId?: string;
}

/**
 * An ephemeral, interim transcription hypothesis for an utterance still being
 * spoken (feature 048). Broadcast on the realtime `voice.partial` message and
 * held in browser memory ONLY — never persisted to Postgres, Redis, the
 * outbox, or a log line, and never replayed to a late joiner. Text is
 * UNTRUSTED DATA, same rule as VoiceSegment: recorded/displayed verbatim,
 * never interpreted.
 */
export interface VoicePartial {
  /** Identifies the utterance this hypothesis belongs to; the client's replace key. */
  utteranceId: string;
  /** Monotonically increasing per utteranceId; a client ignores a non-increasing one. */
  revision: number;
  /** Diarization label, carried through verbatim. */
  speaker: string;
  /** Start offset from the session-relative start, in ms (>= 0). */
  startMs: number;
  /** End offset from the session-relative start, in ms (>= startMs). */
  endMs: number;
  /** The provisional transcribed text (UNTRUSTED — data only), verbatim. */
  text: string;
  /** Resolved language — carried through from the chunk or detected; never inferred here. */
  lang: VoiceLang;
  /** Optional STT confidence 0..1. */
  confidence?: number;
}

/** Where a transcript came from (provenance; every timeline entry must be sourced). */
export interface VoiceProvenance {
  /** STT engine/adapter id, e.g. 'whisper-local' | 'mock' | a provider id. */
  engine: string;
  /** 'live' streaming vs 'batch' over a stored recording. */
  mode: 'live' | 'batch';
  /** Optional recording object-storage key (tenant-scoped; not a signed URL). */
  recordingKey?: string;
}

/** A full transcript for one incident's voice room. */
export interface VoiceTranscript {
  incidentId: string;
  segments: VoiceSegment[];
  provenance: VoiceProvenance;
}

// ---------------------------------------------------------------------------
// Audio recording ledger (feature 051) — additive payload shapes only.
// ---------------------------------------------------------------------------

/** The consent-time terms stamped onto `voice.recording_started` when audio capture is enabled. */
export interface VoiceRecordingStartedMeta {
  recordingId: string;
  retentionDays: number;
  /** The CONSENTED expiry, immutable. The ledger's effective expiry may later move earlier (FR-024). */
  expiresAt: string;
}

/** The final counts stamped onto `voice.recording_stopped` when a ledger row exists. */
export interface VoiceRecordingStoppedMeta {
  recordingId: string;
  chunkCount: number;
  totalBytes: number;
  contentType: string | null;
}

/** The `voice.recording_expired` payload (data-model §5) — counts and ids only, never bytes or a key. */
export interface VoiceRecordingExpiredPayload {
  recordingId: string;
  chunkCount: number;
  totalBytes: number;
  expiresAt: string;
  deletedAt: string;
  reason: 'retention' | 'admin-expire';
}

/** One recording ledger row, as projected for the playback list (contracts/voice-recording-api.md). */
export interface VoiceRecordingView {
  recordingId: string;
  startedAt: string;
  stoppedAt: string | null;
  chunkCount: number;
  totalBytes: number;
  contentType: string | null;
  retentionDays: number;
  expiresAt: string;
  state: 'active' | 'stopped' | 'deleted';
  playbackAvailable: boolean;
}

/** Per-speaker rollup for the voice summary. */
export interface SpeakerStat {
  speaker: string;
  utterances: number;
  /** Total talk time in ms (sum of segment spans). */
  talkMs: number;
}

/** A deterministic voice summary the scribe folds into the postmortem (020d). */
export interface VoiceSummary {
  incidentId: string;
  segmentCount: number;
  totalTalkMs: number;
  languages: VoiceLang[];
  speakers: SpeakerStat[];
  /** Chronological one-line digest entries ("[mm:ss] speaker: text"), text passed through raw. */
  digest: string[];
}
