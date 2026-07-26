// incident-reader.ts — the read-only facade the remote MCP gateway dispatches
// through (feature 030). It implements @landfall/mcp-gateway's IncidentReader
// over the platform's EXISTING incident-scoped, tenant-isolated read surfaces —
// IncidentsService.listIncidents / getState / getTimeline and the edge
// "who's-doing-what" activity summary — so mobile sees the SAME authoritative,
// event-sourced state the war room sees (FR-009/FR-018). There is no parallel
// data path and no mutation: every method only reads projections.
//
// Tenant isolation is enforced on two independent layers: (1) dispatchTool
// rejects any incidentId outside scope.authorizedIncidentIds (computed under
// RLS from active membership) before this reader is ever called; (2) every read
// here goes through IncidentsService, which resolves the tenant from the slug
// and runs the query under withTenant('app.tenant_id') RLS. A crafted
// cross-tenant id is denied at layer (1) and would additionally miss under RLS
// at layer (2) — zero cross-tenant leakage (SC-004).
import { Injectable } from '@nestjs/common';
import { projectActivitySummary, type EdgeTimelineEvent } from '@landfall/edge-consolidation';
import type {
  ContextEvent,
  IncidentReader,
  IncidentStatusView,
  IncidentLifecycle,
  InvestigationSummaryView,
  MobileSessionScope,
  OngoingIncidentView,
  ParticipantKind,
  ProposedFixView,
  SharedContextView,
} from '@landfall/mcp-gateway';
import type { TimelineEvent as TimelineEventDto } from '@landfall/contracts';
import { IncidentsService } from '../incidents/incidents.service';

/** Recent-context event window returned by read_shared_context (bounded). */
const CONTEXT_WINDOW = 50;

const FINDING_TYPES = new Set(['agent.finding', 'edge.finding']);
const HYPOTHESIS_TYPE = 'agent.hypothesis.raised';
const PROPOSAL_TYPES = new Set(['agent.remediation.proposed', 'edge.action.proposed']);

@Injectable()
export class McpIncidentReader implements IncidentReader {
  constructor(private readonly incidents: IncidentsService) {}

  /** Ongoing (lifecycle==='open') incidents the caller is authorized to see. */
  async listOngoing(scope: MobileSessionScope): Promise<OngoingIncidentView[]> {
    const authorized = new Set(scope.authorizedIncidentIds);
    const rows = await this.incidents.listIncidents(scope.slug);
    return rows
      .filter((r) => authorized.has(r.id) && lifecycleOf(r.status) === 'open')
      .map((r) => ({
        incidentId: r.id,
        slug: scope.slug,
        title: r.title ?? 'Untitled incident',
        lifecycle: 'open' as const,
        ...(r.severity ? { severity: r.severity } : {}),
        openedAt: r.createdAt,
      }));
  }

  /** One incident's current status/phase projection (honest even if closed). */
  async status(scope: MobileSessionScope, incidentId: string): Promise<IncidentStatusView> {
    const tl = await this.incidents.getTimeline(scope.slug, incidentId);
    const state = await this.incidents.getState(scope.slug, incidentId);
    const s = (state.state ?? {}) as { title?: string | null; status?: string | null; severity?: string | null };
    const derived = deriveInvestigation(tl);
    return {
      incidentId,
      title: s.title ?? 'Untitled incident',
      lifecycle: lifecycleOf(s.status ?? null),
      phase: derived.phase,
      ...(s.severity ? { severity: s.severity } : {}),
      ...(derived.hypothesis ? { leadingHypothesis: derived.hypothesis } : {}),
      pendingApproval: derived.proposals.length > 0,
      updatedAt: latestAt(tl),
    };
  }

  /** The live investigation summary — same content the war room's w-status shows. */
  async summary(scope: MobileSessionScope, incidentId: string): Promise<InvestigationSummaryView> {
    const tl = await this.incidents.getTimeline(scope.slug, incidentId);
    const derived = deriveInvestigation(tl);
    const edgeTl: EdgeTimelineEvent[] = tl.map((e) => ({
      seq: e.seq,
      type: e.type ?? '',
      occurredAt: e.occurredAt ?? undefined,
      payload: (e.payload ?? {}) as Record<string, unknown>,
    }));
    const whosDoingWhat = projectActivitySummary(edgeTl, Date.now()).map((item) => ({
      who: item.displayName || 'Investigator',
      kind: (item.kind ?? 'agent') as ParticipantKind,
      doing: item.doing,
    }));
    const summaryParts = [
      `Phase: ${derived.phase}.`,
      `${derived.findings.length} finding(s) so far.`,
      derived.hypothesis ? `Current hypothesis: ${derived.hypothesis}.` : 'No confirmed hypothesis yet.',
      derived.proposals.length ? `Proposed fix (needs approval): ${derived.proposals[0].description}.` : '',
    ].filter(Boolean);
    return {
      incidentId,
      summary: summaryParts.join(' '),
      findingsCount: derived.findings.length,
      ...(derived.hypothesis ? { leadingHypothesis: derived.hypothesis } : {}),
      whosDoingWhat,
      updatedAt: latestAt(tl),
    };
  }

  /** The shared investigation context — timeline / findings / hypothesis / propose-only fixes. */
  async sharedContext(
    scope: MobileSessionScope,
    incidentId: string,
    sinceSeq?: number,
  ): Promise<SharedContextView> {
    const tl = await this.incidents.getTimeline(scope.slug, incidentId);
    const derived = deriveInvestigation(tl);
    const windowed = (typeof sinceSeq === 'number' ? tl.filter((e) => (e.seq ?? -1) > sinceSeq) : tl).slice(-CONTEXT_WINDOW);
    const events = windowed.map(toContextEvent);
    const findings = tl.filter((e) => FINDING_TYPES.has(e.type ?? '')).map(toContextEvent);
    const proposedFixes: ProposedFixView[] = derived.proposals.map((p) => ({
      description: p.description,
      ...(p.dryRunPreview ? { dryRunPreview: p.dryRunPreview } : {}),
      // FR-007: mobile is a read-only lens — a proposed fix is ALWAYS surfaced as
      // not-yet-approved / not-approvable; never `approved`/`executed`.
      status: 'awaiting-approval' as const,
      proposedBy: p.proposedBy,
    }));
    return {
      incidentId,
      events,
      findings,
      ...(derived.hypothesis ? { currentHypothesis: derived.hypothesis } : {}),
      proposedFixes,
    };
  }
}

// --- pure projection helpers (attribution by display name only) ---

interface DerivedInvestigation {
  phase: string;
  hypothesis: string;
  findings: TimelineEventDto[];
  proposals: Array<{ description: string; dryRunPreview?: string; proposedBy: string }>;
}

/** Payload as a plain record (Prisma types it as possibly-null / non-object). */
function payloadOf(e: TimelineEventDto): Record<string, unknown> {
  const p = e.payload;
  return p !== null && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, unknown>) : {};
}

/** Resolve a participant kind from the payload, else the actor type. Never an id. */
function kindOf(e: TimelineEventDto): ParticipantKind {
  const k = payloadOf(e)['kind'];
  if (k === 'member' || k === 'guest' || k === 'agent') return k;
  return e.actorType === 'system' ? 'agent' : 'member';
}

/** Resolve a display name from the payload, else a kind-based fallback. Never an id. */
function whoOf(e: TimelineEventDto): string {
  const name = payloadOf(e)['displayName'];
  if (typeof name === 'string' && name.trim() !== '') return name;
  return e.actorType === 'system' ? 'Diagnosis Agent' : 'Investigator';
}

/** Free-text for a context event — untrusted DATA, passed through as-is (FR-010). */
function textOf(e: TimelineEventDto): string {
  const p = payloadOf(e);
  const v = p['text'] ?? p['description'] ?? p['statement'] ?? p['doing'] ?? p['summary'] ?? '';
  return typeof v === 'string' ? v : '';
}

function toContextEvent(e: TimelineEventDto): ContextEvent {
  return {
    seq: e.seq ?? -1,
    type: e.type ?? '',
    who: whoOf(e),
    kind: kindOf(e),
    text: textOf(e),
    at: e.occurredAt ?? '',
  };
}

/** Derive the current investigation phase/hypothesis/findings/proposals from the timeline. */
function deriveInvestigation(tl: TimelineEventDto[]): DerivedInvestigation {
  const findings = tl.filter((e) => FINDING_TYPES.has(e.type ?? ''));
  const hyp = [...tl].reverse().find((e) => e.type === HYPOTHESIS_TYPE);
  const hypothesis = hyp ? String(payloadOf(hyp)['statement'] ?? '') : '';
  const proposals = tl
    .filter((e) => PROPOSAL_TYPES.has(e.type ?? ''))
    .map((e) => {
      const p = payloadOf(e);
      const dry = p['dryRunPreview'];
      return {
        description: String(p['description'] ?? ''),
        ...(typeof dry === 'string' && dry ? { dryRunPreview: dry } : {}),
        proposedBy: whoOf(e),
      };
    });
  const phase = proposals.length ? 'awaiting approval' : hypothesis ? 'hypothesis formed' : 'investigating';
  return { phase, hypothesis, findings, proposals };
}

/** Latest event timestamp (freshness marker); empty string when no events. */
function latestAt(tl: TimelineEventDto[]): string {
  let at = '';
  for (const e of tl) if ((e.occurredAt ?? '') > at) at = e.occurredAt ?? '';
  return at;
}

/**
 * Map an incident's free-text status to a coarse lifecycle. Honest: a status
 * mentioning resolved/closed is reported as such; everything else (incl. the
 * default `open`) is `open` / ongoing (FR-008).
 */
function lifecycleOf(status: string | null): IncidentLifecycle {
  const s = (status ?? 'open').toLowerCase();
  if (s.includes('closed')) return 'closed';
  if (s.includes('resolved')) return 'resolved';
  return 'open';
}
