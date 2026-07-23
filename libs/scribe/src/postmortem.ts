// postmortem.ts — the postmortem draft PROJECTION (feature 008). Pure + total: a
// fold of the incident timeline into a structured, attributed draft. Deterministic
// (same events → same draft), reconstructable (IV), and it never fabricates content
// when data is absent. Reads the vocabularies of 004 (findings/hypotheses), 005
// (agent.widget.*), 006 (edge.*), and 007 (remediation.*).

import {
  SCRIBE_EVENT_TYPES,
  type Hypothesis,
  type ParticipantSection,
  type PostmortemDraft,
  type RemediationLedgerEntry,
  type ScribeEvent,
  type TimelineEntry,
  type WidgetEntry,
} from './types';

function s(v: unknown): string { return v == null ? '' : String(v); }

/** Build the current postmortem draft from an incident's timeline events. */
export function buildPostmortem(incidentId: string, events: ScribeEvent[]): PostmortemDraft {
  const hypotheses: Hypothesis[] = [];
  const timeline: TimelineEntry[] = [];
  const widgets = new Map<string, WidgetEntry>();
  const participants = new Map<string, ParticipantSection>();
  const remediations = new Map<string, RemediationLedgerEntry>();

  for (const e of events) {
    const p = e.payload ?? {};
    const at = e.occurredAt;
    switch (e.type) {
      case 'agent.finding':
        timeline.push({ seq: e.seq, at, kind: 'finding', text: s(p.text), actor: 'diagnosis-agent' });
        break;
      case 'agent.hypothesis.raised': {
        const h: Hypothesis = { statement: s(p.statement), confidence: typeof p.confidence === 'number' ? p.confidence : undefined };
        hypotheses.push(h);
        timeline.push({ seq: e.seq, at, kind: 'hypothesis', text: h.statement, actor: 'diagnosis-agent' });
        break;
      }
      case 'agent.widget.requested': {
        const id = s(p.widgetId); if (!id) break;
        const cur = widgets.get(id) ?? { widgetId: id, title: s(p.title) || id, type: s(p.widgetType) || 'chart', status: 'requested' };
        cur.title = s(p.title) || cur.title; cur.type = s(p.widgetType) || cur.type;
        widgets.set(id, cur);
        break;
      }
      case 'agent.widget.executed': {
        const id = s(p.widgetId); if (!id) break;
        const cur = widgets.get(id) ?? { widgetId: id, title: id, type: s(p.type) || 'chart', status: 'rendered' };
        cur.status = p.status === 'no-data' ? 'no-data' : 'rendered'; cur.type = s(p.type) || cur.type;
        widgets.set(id, cur);
        break;
      }
      case 'agent.widget.failed': {
        const id = s(p.widgetId); if (!id) break;
        const cur = widgets.get(id) ?? { widgetId: id, title: id, type: 'chart', status: 'failed' };
        cur.status = 'failed'; widgets.set(id, cur);
        break;
      }
      case 'edge.finding':
      case 'edge.query':
      case 'edge.hypothesis':
      case 'edge.action.proposed': {
        const human = s(p.humanActorId); if (!human) break;
        const key = `${human}::${s(p.agentInstanceId)}`;
        const sec = participants.get(key) ?? { humanActorId: human, agentInstanceId: s(p.agentInstanceId) || undefined, edgeAgentLabel: (p.edgeAgentLabel as string) || undefined, contributions: 0, items: [] };
        sec.contributions += 1;
        const label = e.type === 'edge.finding' ? `finding: ${s(p.text)}`
          : e.type === 'edge.query' ? `queried ${s(p.source)}/${s(p.operation)} ${s(p.resource)}`
          : e.type === 'edge.hypothesis' ? `hypothesis: ${s(p.statement)}`
          : `proposed: ${s(p.description)}`;
        sec.items.push(label);
        participants.set(key, sec);
        timeline.push({ seq: e.seq, at, kind: e.type.replace('edge.', 'edge-'), text: label, actor: human });
        break;
      }
      case 'remediation.proposed': {
        const id = s(p.remediationId); if (!id) break;
        const cur = remediations.get(id) ?? { remediationId: id, status: 'proposed' };
        cur.description = s(p.description) || cur.description; cur.status = 'proposed';
        remediations.set(id, cur);
        break;
      }
      case 'remediation.approved': {
        const id = s(p.remediationId); if (!id) break;
        const cur = remediations.get(id) ?? { remediationId: id, status: 'approved' };
        cur.status = 'approved'; cur.approvedBy = s(p.approvedBy) || cur.approvedBy;
        remediations.set(id, cur);
        break;
      }
      case 'remediation.executed': {
        const id = s(p.remediationId); if (!id) break;
        const cur = remediations.get(id) ?? { remediationId: id, status: 'executed' };
        cur.status = 'executed'; cur.executor = s(p.executor) || cur.executor; cur.simulated = Boolean(p.simulated);
        remediations.set(id, cur);
        timeline.push({ seq: e.seq, at, kind: 'remediation-executed', text: `${cur.description ?? id}${cur.simulated ? ' (simulated)' : ''}`, actor: cur.executor });
        break;
      }
      case 'remediation.failed': {
        const id = s(p.remediationId); if (!id) break;
        const cur = remediations.get(id) ?? { remediationId: id, status: 'failed' };
        cur.status = 'failed'; cur.executor = s(p.executor) || cur.executor;
        remediations.set(id, cur);
        timeline.push({ seq: e.seq, at, kind: 'remediation-failed', text: `${cur.description ?? id}: ${s(p.reason)}`, actor: cur.executor });
        break;
      }
      default:
        break;
    }
  }

  // root cause = highest-confidence hypothesis; the rest are "considered"
  const ranked = [...hypotheses].sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0));
  const rootCause = ranked[0];
  const considered = ranked.slice(1);

  const widgetList = [...widgets.values()];
  const participantList = [...participants.values()];
  const remediationList = [...remediations.values()];

  const summary = buildSummary(rootCause, widgetList.length, participantList.length, remediationList);

  return {
    incidentId,
    summary,
    rootCause,
    consideredHypotheses: considered,
    timeline,
    widgets: widgetList,
    participants: participantList,
    remediations: remediationList,
  };
}

function buildSummary(rootCause: Hypothesis | undefined, widgets: number, participants: number, remediations: RemediationLedgerEntry[]): string {
  if (!rootCause && !widgets && !participants && remediations.length === 0) {
    return 'No incident activity recorded yet.';
  }
  const executed = remediations.filter((r) => r.status === 'executed').length;
  const failed = remediations.filter((r) => r.status === 'failed').length;
  const parts: string[] = [];
  parts.push(rootCause ? `Likely root cause: ${rootCause.statement}${rootCause.confidence != null ? ` (${Math.round(rootCause.confidence * 100)}% confidence)` : ''}.` : 'Root cause not yet determined.');
  parts.push(`${participants} participant${participants === 1 ? '' : 's'} contributed; ${widgets} widget${widgets === 1 ? '' : 's'} were built.`);
  if (remediations.length) parts.push(`${remediations.length} remediation${remediations.length === 1 ? '' : 's'} (${executed} executed, ${failed} failed).`);
  return parts.join(' ');
}

/** Build the saved-draft snapshot event. */
export function draftedEvent(author: string, at: string, summary: string): { type: string; payload: Record<string, unknown> } {
  return { type: SCRIBE_EVENT_TYPES.drafted, payload: { author, at, summary } };
}
