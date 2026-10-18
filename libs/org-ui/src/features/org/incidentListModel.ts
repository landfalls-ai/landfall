// incidentListModel: the pure part of the Incidents list, specs/20261018-ui-overhaul
// (T052, FR-020). The address keys, the query key, the short age, the status look
// and the "show it under the title only if it adds something" rule, with no React
// and no I/O so each is tested without a render.
import { isEndedIncidentStatus } from '@landfall/contracts';
import { entityKindLabel } from '@landfall/warroom-ui';
import type { Incident } from '../../api';

export type IncidentFilter = 'open' | 'closed' | 'all';

export const INCIDENT_FILTER_ITEMS: ReadonlyArray<{ id: IncidentFilter; label: string }> = [
  { id: 'open', label: 'Open' },
  { id: 'closed', label: 'Closed' },
  { id: 'all', label: 'All' },
];

/** `?filter=` as read from the address. Open is the default and an unknown value is open. */
export function parseIncidentFilter(value: string | undefined | null): IncidentFilter {
  return value === 'closed' || value === 'all' ? value : 'open';
}

/**
 * What to write to the address for the list's view. Open and an empty search are
 * the defaults, so they delete their key (the contract in routes-and-aliases.md:
 * `filter` defaults to `open`).
 */
export function incidentQueryPatch(
  filter: IncidentFilter,
  q: string,
): { filter: string | undefined; q: string | undefined } {
  const text = q.trim();
  return { filter: filter === 'open' ? undefined : filter, q: text === '' ? undefined : text };
}

/**
 * The list's query key. The filters are in it, so each view has its own pages and
 * its own cursor; the first two parts are what `invalidateQueries` by prefix
 * (the Demo sandbox refreshing the list) has always matched.
 */
export function incidentsQueryKey(slug: string, filter: IncidentFilter, q: string): unknown[] {
  return ['org-incidents', slug, filter, q.trim()];
}

/**
 * "3h", "7d": the age of an incident in one short token, the way a dense list
 * wants it. The full date rides in a Tooltip. Empty when the date is not one.
 */
export function shortAge(iso: string, now: number = Date.now()): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const mins = Math.max(0, Math.floor((now - t) / 60_000));
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 100) return `${days}d`;
  return `${Math.floor(days / 30)}mo`;
}

/** How a status reads in the list: open in the default color, resolved green, archived quiet. */
export type StatusLook = 'open' | 'resolved' | 'archived';

export function statusLook(status: string | null | undefined): StatusLook {
  const s = (status ?? '').toLowerCase();
  if (s === 'archived') return 'archived';
  return isEndedIncidentStatus(status) ? 'resolved' : 'open';
}

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** The same words, ignoring case and spacing. */
export function sameText(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return normalize(a) === normalize(b);
}

/** What the row's name is: the title, else the display id. */
export function incidentTitle(incident: Pick<Incident, 'title' | 'displayId'>): string {
  return incident.title ?? incident.displayId ?? 'Untitled incident';
}

/**
 * The entity (service, distribution) to print under the title: only when it
 * says something the title does not. `title` is the tooltip: the kind as a
 * word, except for `unknown`, which names nothing.
 */
export function entityUnderTitle(
  incident: Pick<Incident, 'title' | 'displayId' | 'alertEntity'>,
): { text: string; kind: string | null } | null {
  const entity = incident.alertEntity;
  if (!entity?.id) return null;
  if (sameText(entity.id, incidentTitle(incident))) return null;
  const kind =
    entity.kind && entity.kind.toLowerCase() !== 'unknown' ? entityKindLabel(entity.kind) : null;
  return { text: entity.id, kind: kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : null };
}

/** The alert's own summary, as a hover on the title, only when it is not the title again. */
export function contextBeyondTitle(
  incident: Pick<Incident, 'title' | 'displayId' | 'alertContext'>,
): string | null {
  const context = incident.alertContext;
  if (!context || sameText(context, incidentTitle(incident))) return null;
  return context;
}
