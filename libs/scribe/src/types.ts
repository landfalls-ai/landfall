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
}

export const SCRIBE_EVENT_TYPES = {
  drafted: 'scribe.postmortem.drafted',
} as const;
