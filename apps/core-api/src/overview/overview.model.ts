// overview.model.ts: the pure part of the Overview summary (no Nest, no I/O).
//
// The org home page used to make four reads to draw four panels: the metrics,
// the incident list, the open improvements and the whole second-brain entry
// list (the heaviest of them, with every entry's evidence-derived fields, only
// to count them and quote three). One read now answers all four, each part
// settling on its own: a part that fails is reported in `unavailable` and sent
// as `null`, so one slow or refused source never blanks the other panels.
import type { Improvement } from '@landfall/contracts';
import type { OrgMetrics } from '@landfall/org-metrics';
import type { IncidentView } from '../incidents/incidents.service';
import type { MemoryEntryListItem } from '../org-memory/memory-entry-presenter';

/** How many incidents the home panels draw from: open ones first, then the last settled. */
export const OVERVIEW_INCIDENT_LIMIT = 50;

/** A quoted lesson on the home page is a teaser, not the entry. */
export const OVERVIEW_SUMMARY_MAX_CHARS = 240;

export type OverviewPart = 'metrics' | 'incidents' | 'improvements' | 'memory';

/** The fields of a second-brain entry the home panel reads: counts and a quote. */
export interface OverviewMemoryEntry {
  id: string;
  title: string;
  summary: string;
  status: MemoryEntryListItem['status'];
  kind?: MemoryEntryListItem['kind'];
  maturity?: MemoryEntryListItem['maturity'];
  corroborations?: number;
  lastConfirmedAt?: string | null;
  updatedAt: string;
}

export interface OrgOverview {
  metrics: OrgMetrics | null;
  incidents: IncidentView[] | null;
  /** Open improvements only. */
  improvements: Improvement[] | null;
  memory: OverviewMemoryEntry[] | null;
  /** Which parts could not be read, so the page can say so per panel. */
  unavailable: OverviewPart[];
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

/** The home page's view of the entry list: only what it reads, summaries cut short. */
export function toOverviewMemory(items: readonly MemoryEntryListItem[]): OverviewMemoryEntry[] {
  return items
    .filter((e) => e.status !== 'deleted')
    .map((e) => ({
      id: e.id,
      title: e.title,
      summary: truncate(e.summary, OVERVIEW_SUMMARY_MAX_CHARS),
      status: e.status,
      kind: e.kind,
      maturity: e.maturity,
      corroborations: e.corroborations,
      lastConfirmedAt: e.lastConfirmedAt,
      updatedAt: e.updatedAt,
    }));
}

type Settled<T> = PromiseSettledResult<T>;

/** Folds four settled reads into the response, naming whichever failed. */
export function assembleOverview(parts: {
  metrics: Settled<OrgMetrics>;
  incidents: Settled<IncidentView[]>;
  improvements: Settled<Improvement[]>;
  memory: Settled<OverviewMemoryEntry[]>;
}): OrgOverview {
  const unavailable: OverviewPart[] = [];
  const take = <T>(name: OverviewPart, r: Settled<T>): T | null => {
    if (r.status === 'fulfilled') return r.value;
    unavailable.push(name);
    return null;
  };
  return {
    metrics: take('metrics', parts.metrics),
    incidents: take('incidents', parts.incidents),
    improvements: take('improvements', parts.improvements),
    memory: take('memory', parts.memory),
    unavailable,
  };
}
