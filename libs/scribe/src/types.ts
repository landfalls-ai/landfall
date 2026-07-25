// types.ts — the postmortem draft model (feature 008). The scribe READS the
// incident timeline and projects a structured, attributed draft; it never writes
// to external systems and never fabricates content.

export interface ScribeEvent {
  seq?: number;
  type: string;
  actorType?: 'human' | 'system';
  actorId?: string;
  occurredAt?: string;
  payload: Record<string, unknown>;
}

export interface Hypothesis {
  statement: string;
  confidence?: number;
}

export interface TimelineEntry {
  seq?: number;
  at?: string;
  kind: string;
  text: string;
  actor?: string;
}

export interface WidgetEntry {
  widgetId: string;
  title: string;
  type: string;
  status: string;
}

export interface ParticipantSection {
  humanActorId: string;
  agentInstanceId?: string;
  edgeAgentLabel?: string;
  /** feature 024: human name + kind so the postmortem never prints a raw id. */
  displayName?: string;
  kind?: 'member' | 'guest' | 'agent';
  contributions: number;
  items: string[];
}

export interface RemediationLedgerEntry {
  remediationId: string;
  description?: string;
  status: string; // proposed | approved | executed | failed
  approvedBy?: string;
  executor?: string;
  simulated?: boolean;
  /** feature 027: which remediation lane this entry belongs to, so the draft
   * distinguishes a temporary fast fix from the durable mitigation. */
  track?: 'fast-stabilization' | 'production-mitigation';
}

/** Per-speaker rollup for the voice summary section (feature 020d). */
export interface VoiceSpeakerRollup {
  speaker: string;
  utterances: number;
  talkMs: number;
}

/** A voice-conversation summary folded into the postmortem (feature 020d, draft-only). */
export interface VoiceSummarySection {
  segmentCount: number;
  totalTalkMs: number;
  languages: string[];
  speakers: VoiceSpeakerRollup[];
  /** Chronological one-line digest ("[mm:ss] speaker: text"), text verbatim (untrusted data). */
  digest: string[];
}

export interface PostmortemDraft {
  incidentId: string;
  summary: string;
  rootCause?: Hypothesis;
  consideredHypotheses: Hypothesis[];
  timeline: TimelineEntry[];
  widgets: WidgetEntry[];
  participants: ParticipantSection[];
  remediations: RemediationLedgerEntry[];
  /** Present only when the incident's timeline carried voice.segment events (020d). */
  voice?: VoiceSummarySection;
}

export const SCRIBE_EVENT_TYPES = {
  drafted: 'scribe.postmortem.drafted',
} as const;
