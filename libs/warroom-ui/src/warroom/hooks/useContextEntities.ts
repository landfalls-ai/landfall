// useContextEntities — everything a member can attach to the room (feature
// 20260921-101054, FR-022, research R8): the organization's architecture
// components, the repositories and telemetry sources scoped to the incident,
// the artifacts already shared into the room, and the organization's past
// incidents. One hook feeds both the composer's `+` menu and the `@` picker's
// `entities`, so choosing a mention and choosing a menu item attach the same
// thing.
//
// Reads: the architecture map (cached five minutes — it changes when an
// admin edits it, not during an incident), the incident list (cached a
// minute), the roster's own `useRoomSources` read (already polled), and the
// `artifact.shared` rows already in the events in hand (no request).
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { listIncidents, type Incident, type IncidentEvent } from '../../api/incidents';
import { getArchitectureElements, type ArchitectureElementSummary, type ContextAttachInput, type RoomSources } from '../../api/warroom';
import { projectArtifacts } from '../../widgets/projectArtifacts';
import { useRoomSources } from './useRoomSources';

export const ARCHITECTURE_ELEMENTS_STALE_MS = 5 * 60_000;
export const PAST_INCIDENTS_STALE_MS = 60_000;
export const PAST_INCIDENTS_LIMIT = 50;

export type ContextEntityKind = 'component' | 'repo' | 'source' | 'artifact' | 'past_incident';

export interface ContextEntity {
  /** `<kind>:<key>` — unique across kinds; doubles as the mention id. */
  id: string;
  name: string;
  kind: ContextEntityKind;
  /** What attaching this entity sends to `POST …/context/attachments`. */
  attach: ContextAttachInput;
}

export interface ContextEntities {
  components: ContextEntity[];
  repos: ContextEntity[];
  sources: ContextEntity[];
  artifacts: ContextEntity[];
  pastIncidents: ContextEntity[];
  /** What the `@` picker offers: components, repositories, sources (FR-012). */
  mentionable: ContextEntity[];
  /** `occurredAt` of the room's first event — the "since the trigger" preset. */
  triggeredAt?: string;
}

export function architectureElementsKey(slug: string): readonly unknown[] {
  return ['architecture-elements', slug] as const;
}

export function pastIncidentsKey(slug: string): readonly unknown[] {
  return ['past-incidents', slug] as const;
}

/** A past incident's name for the picker: its display id and title. */
export function incidentEntityName(i: Pick<Incident, 'displayId' | 'title' | 'number' | 'id'>): string {
  const head = i.displayId ?? (typeof i.number === 'number' ? `#${i.number}` : i.id.slice(0, 8));
  return i.title ? `${head} · ${i.title}` : head;
}

/** The earliest `occurredAt` in the timeline, or undefined. */
export function triggeredAtOf(events: readonly IncidentEvent[]): string | undefined {
  let best: string | undefined;
  for (const e of events) {
    if (typeof e.occurredAt !== 'string' || !e.occurredAt) continue;
    if (!best || e.occurredAt < best) best = e.occurredAt;
  }
  return best;
}

export interface BuildContextEntitiesInput {
  elements?: readonly ArchitectureElementSummary[];
  sources?: RoomSources;
  incidents?: readonly Incident[];
  artifacts?: ReadonlyArray<{ artifactId: string; filename: string }>;
  /** The room's own incident, excluded from the past-incident list. */
  currentIncident: string;
  triggeredAt?: string;
}

/** Pure: the entity lists from their inputs (tested without React). */
export function buildContextEntities(input: BuildContextEntitiesInput): ContextEntities {
  const components: ContextEntity[] = (input.elements ?? [])
    .filter((e) => e.status !== 'deleted')
    .map((e) => ({
      id: `component:${e.id}`,
      name: e.title,
      kind: 'component',
      attach: { kind: 'component', ref: { elementId: e.id }, label: e.title },
    }));
  const repos: ContextEntity[] = (input.sources?.repos ?? []).map((r) => ({
    id: `repo:${r.owner}/${r.repo}`,
    name: `${r.owner}/${r.repo}`,
    kind: 'repo',
    attach: { kind: 'repo', ref: { owner: r.owner, repo: r.repo }, label: `${r.owner}/${r.repo}` },
  }));
  const sources: ContextEntity[] = (input.sources?.integrations ?? []).map((s) => ({
    id: `source:${s.source}:${s.connection}`,
    name: s.label || s.source,
    kind: 'source',
    attach: {
      kind: 'source',
      ref: s.connection ? { source: s.source, connection: s.connection } : { source: s.source },
      label: s.label || s.source,
    },
  }));
  const artifacts: ContextEntity[] = (input.artifacts ?? []).map((a) => ({
    id: `artifact:${a.artifactId}`,
    name: a.filename,
    kind: 'artifact',
    attach: { kind: 'artifact', ref: { artifactId: a.artifactId }, label: a.filename },
  }));
  const pastIncidents: ContextEntity[] = (input.incidents ?? [])
    .filter((i) => i.id !== input.currentIncident)
    .map((i) => ({
      id: `past_incident:${i.id}`,
      name: incidentEntityName(i),
      kind: 'past_incident',
      attach: { kind: 'past_incident', ref: { incidentId: i.id }, label: incidentEntityName(i) },
    }));
  const dedupe = (list: ContextEntity[]): ContextEntity[] => {
    const seen = new Set<string>();
    return list.filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)));
  };
  const out: ContextEntities = {
    components: dedupe(components),
    repos: dedupe(repos),
    sources: dedupe(sources),
    artifacts: dedupe(artifacts),
    pastIncidents: dedupe(pastIncidents),
    mentionable: [],
  };
  out.mentionable = [...out.components, ...out.repos, ...out.sources];
  if (input.triggeredAt) out.triggeredAt = input.triggeredAt;
  return out;
}

/** Finds an entity by its id across every list. */
export function findContextEntity(entities: ContextEntities, id: string): ContextEntity | undefined {
  for (const list of [entities.components, entities.repos, entities.sources, entities.artifacts, entities.pastIncidents]) {
    const hit = list.find((e) => e.id === id);
    if (hit) return hit;
  }
  return undefined;
}

export function useContextEntities(slug: string, incident: string, events: readonly IncidentEvent[]): ContextEntities {
  const elements = useQuery({
    queryKey: architectureElementsKey(slug),
    queryFn: () => getArchitectureElements(slug),
    staleTime: ARCHITECTURE_ELEMENTS_STALE_MS,
    retry: false,
  });
  const incidents = useQuery({
    queryKey: pastIncidentsKey(slug),
    queryFn: async () => (await listIncidents(slug, { limit: PAST_INCIDENTS_LIMIT })).items,
    staleTime: PAST_INCIDENTS_STALE_MS,
    retry: false,
  });
  const sources = useRoomSources(slug, incident);
  const artifacts = useMemo(() => projectArtifacts(events as IncidentEvent[], slug, incident), [events, slug, incident]);
  const triggeredAt = useMemo(() => triggeredAtOf(events), [events]);
  return useMemo(
    () =>
      buildContextEntities({
        elements: elements.data,
        sources,
        incidents: incidents.data,
        artifacts,
        currentIncident: incident,
        triggeredAt,
      }),
    [elements.data, sources, incidents.data, artifacts, incident, triggeredAt],
  );
}
