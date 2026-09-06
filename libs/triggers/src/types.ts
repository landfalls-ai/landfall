// types.ts — multi-source trigger model (feature 011). Every provider's alert is
// normalized into ONE canonical trigger so the incident pipeline stays
// source-agnostic; similarity + paging are projections/drafts over that.

// ONE VOCABULARY (pluggable-core US4, research.md R17; closes story #320).
// `TriggerSource` used to be this file's own four-value union, disagreeing
// with the contracts enum that actually types `incident.triggered`. It is now
// the contracts enum, re-exported, and `TRIGGER_SOURCES` is the contracts-
// derived ordered list. The preview dispatcher below (`normalizeTrigger`) still
// speaks only for the sources it has a canonical mapper for; see its `default`.
export type { TriggerSource } from '@landfall/contracts';
export { TRIGGER_SOURCES } from '@landfall/contracts';

import type { TriggerSource } from '@landfall/contracts';

export interface CanonicalTrigger {
  source: TriggerSource;
  entity: string;   // affected entity (service/host/monitor scope)
  severity: string; // normalized severity label (e.g. SEV-1..4 / info)
  title: string;    // short human title
  signal: string;   // the metric/log/query that fired
  receivedAt: string;
  raw: Record<string, unknown>;
}

export interface IncidentSummary {
  incidentId: string;
  title: string;
  entity: string;
  signal: string;
}

export interface SimilarIncident extends IncidentSummary {
  score: number;
  reasons: string[];
}

export interface PageDraft {
  entity: string;
  severity: string;
  joinUrl: string;
  text: string;
}
