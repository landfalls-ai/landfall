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
