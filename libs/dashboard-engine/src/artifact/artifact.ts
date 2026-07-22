// artifact.ts — the per-incident, versioned dashboard artifact. (Feature 003,
// US5: the domain core of T048-T051.)
//
// The dashboard is event-sourced: every change (widget added, code revised,
// layout reshaped) appends a version event; the current dashboard is a
// projection of those events, and any past version is replayable. A version
// stores the signed module references + layout, NOT frozen data — live data
// resolves at view time. Each widget carries provenance (its signed module).
//
// This is the framework-agnostic domain model + in-memory store. core-api backs
// it with Postgres (RLS) + emits each event to the incident timeline (feature
// 001); the event shapes and projection logic are exactly these.

export interface WidgetDef {
  id: string;
  type: string;
  title: string;
  moduleId: string;
  hash: string;
  dataContractRef: string;
}

export interface LayoutCell {
  widgetId: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export type DashboardEvent =
  | { kind: 'dashboard.created'; artifactId: string; incidentId: string; tenantId: string; by: string; at: string }
  | { kind: 'dashboard.version.created'; version: number; widgets: WidgetDef[]; layout: LayoutCell[]; by: string; at: string };

export interface DashboardVersion {
  version: number;
  widgets: WidgetDef[];
  layout: LayoutCell[];
  createdBy: string;
  createdAt: string;
}

/**
 * Event-sourced dashboard for one incident. Append events; project the current
 * version; replay any past version. The event log is the source of truth.
 */
export class DashboardArtifact {
  private readonly events: DashboardEvent[] = [];

  constructor(
    readonly artifactId: string,
    readonly incidentId: string,
    readonly tenantId: string,
    by: string,
    at: string,
  ) {
    this.events.push({ kind: 'dashboard.created', artifactId, incidentId, tenantId, by, at });
  }

  /** Commit a new version (widget added / code revised / layout reshaped). Returns the new version number. */
  commitVersion(widgets: WidgetDef[], layout: LayoutCell[], by: string, at: string): number {
    const version = this.currentVersionNumber() + 1;
    this.events.push({ kind: 'dashboard.version.created', version, widgets, layout, by, at });
    return version;
  }

  private versionEvents(): Array<Extract<DashboardEvent, { kind: 'dashboard.version.created' }>> {
    return this.events.filter((e): e is Extract<DashboardEvent, { kind: 'dashboard.version.created' }> => e.kind === 'dashboard.version.created');
  }

  currentVersionNumber(): number {
    const vs = this.versionEvents();
    return vs.length ? vs[vs.length - 1].version : 0;
  }

  /** Project a specific version (default: current) from the event log — replay. */
  projectVersion(version?: number): DashboardVersion | undefined {
    const vs = this.versionEvents();
    const target = version ?? this.currentVersionNumber();
    const ev = vs.find((e) => e.version === target);
    if (!ev) return undefined;
    return { version: ev.version, widgets: ev.widgets, layout: ev.layout, createdBy: ev.by, createdAt: ev.at };
  }

  listVersions(): Array<{ version: number; createdBy: string; createdAt: string }> {
    return this.versionEvents().map((e) => ({ version: e.version, createdBy: e.by, createdAt: e.at }));
  }

  /** The full event log — what core-api appends to the incident timeline. */
  timeline(): readonly DashboardEvent[] {
    return this.events;
  }
}
