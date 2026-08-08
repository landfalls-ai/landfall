// types.ts — multi-source trigger model (feature 011). Every provider's alert is
// normalized into ONE canonical trigger so the incident pipeline stays
// source-agnostic; similarity + paging are projections/drafts over that.

export type TriggerSource = 'datadog' | 'coralogix' | 'grafana' | 'pagerduty';

export const TRIGGER_SOURCES: readonly TriggerSource[] = [
  'datadog',
  'coralogix',
  'grafana',
  'pagerduty',
];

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
