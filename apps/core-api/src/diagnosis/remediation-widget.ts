// remediation-widget.ts — the single dual-track "Remediation" widget (feature 027),
// shared by BOTH the initial diagnosis run and the chat reactor so the widget
// definition + the timeline→tracks derivation live in ONE place (mirrors
// status-widget.ts). Everything here is pure: it reads the incident timeline
// (findings/hypotheses — untrusted text used only as DATA) and returns the events
// to append. No model, no writes; each track proposal is an ordinary feature-007
// `remediation.proposed` carrying a `track` tag, so approve/execute are reused.
import {
  buildFastStabilization,
  buildProductionMitigation,
  buildRemediationWidget,
  projectTracks,
  trackProposedEvent,
  W_REMEDIATION_ID,
  W_REMEDIATION_TITLE,
  W_REMEDIATION_TYPE,
  type RemediationEvent,
  type TrackProposalInput,
} from '@landfall/dual-track';

export { W_REMEDIATION_ID, W_REMEDIATION_TITLE, W_REMEDIATION_TYPE };

/** Deterministic, stable remediationId per incident + lane so a refresh SUPERSEDES
 * (same id) and the two lanes stay independently approvable (distinct ids, FR-007). */
export const fastRemediationId = (incidentId: string): string => `rem-fast-${incidentId}`;
export const mitigationRemediationId = (incidentId: string): string => `rem-mit-${incidentId}`;

/** Minimal timeline-event view the derivation reads. */
export interface TimelineLike {
  seq?: number;
  type?: string;
  actorType?: string;
  occurredAt?: string;
  payload?: Record<string, unknown> | null;
}

/** An event the caller should append (via its own OCC append path). */
export interface Appendable {
  type: string;
  payload: Record<string, unknown>;
}

const AGENT = 'diagnosis-agent';

function asRemediationEvents(events: TimelineLike[]): RemediationEvent[] {
  return events.map((e) => ({
    seq: e.seq,
    type: e.type ?? '',
    actorType: e.actorType as 'human' | 'system' | undefined,
    occurredAt: e.occurredAt,
    payload: (e.payload ?? {}) as Record<string, unknown>,
  }));
}

interface Signal { text: string; seq?: number; }

/**
 * #1103: a finding whose ONLY basis is a tool-call failure (diagnosis.service.ts
 * / chat-reaction.service.ts flag these `toolError: true` when the finding
 * cites a resource whose most recent query came back `RawResult.partial` /
 * an error) must never feed a remediation proposal — a query that didn't work
 * is not evidence, however alarming its error text reads ("deserialization
 * error", "5xx", ...). Excluded here, at the ONE place both the fast-
 * stabilization and production-mitigation lanes derive their signals from, so
 * neither lane needs its own check (mirrors #1032's `deniedResources`: kept on
 * the timeline for a human to see, just never treated as a signal).
 */
function findingSignals(events: TimelineLike[]): Signal[] {
  return events
    .filter((e) => e.type === 'agent.finding' || e.type === 'edge.finding')
    .filter((e) => (e.payload as Record<string, unknown> | null)?.['toolError'] !== true)
    .map((e) => {
      const p = (e.payload ?? {}) as Record<string, unknown>;
      return { text: String(p.text ?? p.resource ?? p.statement ?? ''), seq: e.seq };
    })
    .filter((s) => s.text);
}

function leadingHypothesis(events: TimelineLike[]): { statement: string; confidence?: number; seq?: number } | null {
  const hyp = [...events].reverse().find((e) => e.type === 'agent.hypothesis.raised');
  if (!hyp) return null;
  const p = (hyp.payload ?? {}) as Record<string, unknown>;
  const statement = String(p.statement ?? p.text ?? '').trim();
  if (!statement) return null;
  return { statement, confidence: typeof p.confidence === 'number' ? p.confidence : undefined, seq: hyp.seq };
}

/**
 * Map the current incident timeline to the two builder inputs. Deterministic and
 * honest: a fast fix is proposed only when a qualifying signal exists (a
 * deploy/5xx/error/latency signature), otherwise the honest `none` sentinel; the
 * mitigation names the leading hypothesis as the root cause, else "undetermined".
 */
export function deriveTrackInputs(
  events: TimelineLike[],
  incidentId: string,
  agentInstanceId = AGENT,
): { fast: TrackProposalInput; mitigation: TrackProposalInput } {
  const fastId = fastRemediationId(incidentId);
  const mitId = mitigationRemediationId(incidentId);
  const findings = findingSignals(events);
  const hyp = leadingHypothesis(events);

  // --- mitigation lane (durable, root-cause) ---
  const mitigation = hyp
    ? buildProductionMitigation({
        remediationId: mitId,
        rootCause: hyp.statement,
        rootCauseConfidence: hyp.confidence,
        stableFix: `Durably address the root cause (${hyp.statement}) — add a pipeline guard/regression test so it cannot recur.`,
        provenance: [{ sourceType: 'hypothesis', sourceSeq: hyp.seq, quote: hyp.statement.slice(0, 160) }],
        agentInstanceId,
      })
    : buildProductionMitigation({ remediationId: mitId, agentInstanceId });

  // --- fast-stabilization lane (quickest, temporary) ---
  const rollbackHit = findings.find((s) => /\b(deploy|deployment|release|rollback|5xx|error|regression)\b/i.test(s.text));
  const scaleHit = findings.find((s) => /\b(latency|p99|saturat|cpu|memory|throttl|scale|capacity)\b/i.test(s.text));
  let fast: TrackProposalInput;
  if (rollbackHit) {
    fast = buildFastStabilization({
      remediationId: fastId,
      actionType: 'rollback-origin',
      description: 'Roll the origin back to the last known-good release to stop the bleed now.',
      blastRadius: 'All origin traffic; ~30s of elevated 5xx during the switchover.',
      undo: 'Re-deploy the current release once the durable mitigation is ready.',
      mitigationExists: true,
      followUpMitigationId: mitId,
      provenance: [{ sourceType: 'finding', sourceSeq: rollbackHit.seq, quote: rollbackHit.text.slice(0, 160) }],
      agentInstanceId,
    });
  } else if (scaleHit) {
    fast = buildFastStabilization({
      remediationId: fastId,
      actionType: 'scale-service',
      params: { desiredCount: 6 },
      description: 'Scale the affected service out to absorb load and regain stability.',
      blastRadius: 'Higher spend while scaled; no data-plane risk.',
      undo: 'Scale back to the baseline desired count after recovery.',
      mitigationExists: true,
      followUpMitigationId: mitId,
      provenance: [{ sourceType: 'finding', sourceSeq: scaleHit.seq, quote: scaleHit.text.slice(0, 160) }],
      agentInstanceId,
    });
  } else {
    // FR-014: no safe quick action identified → honest `none`, not a fabrication.
    fast = buildFastStabilization({ remediationId: fastId, kind: 'none', mitigationExists: true, followUpMitigationId: mitId, agentInstanceId });
  }

  return { fast, mitigation };
}

/**
 * Plan the events needed to (re)emit both tracks and refresh the widget from the
 * CURRENT timeline. A track proposal is appended ONLY when its content version
 * changed (idempotent supersession — event-sourced, preserves history, FR-010).
 * The widget is rendered against the projection INCLUDING the just-planned
 * proposals so it always shows the latest. Callers append these via their own
 * OCC path; callers MUST NOT call this once the incident is closed (FR-011).
 */
export function planRemediationRefresh(
  events: TimelineLike[],
  incidentId: string,
  agentInstanceId = AGENT,
): { proposals: Appendable[]; widgetRequested: Appendable | null; widgetExecuted: Appendable } {
  const rem = asRemediationEvents(events);
  const current = projectTracks(rem, true);
  const { fast, mitigation } = deriveTrackInputs(events, incidentId, agentInstanceId);
  const now = new Date().toISOString();
  const baseSeq = events.reduce((m, e) => Math.max(m, e.seq ?? 0), 0) + 1;

  const proposals: Appendable[] = [];
  const fastEvt = trackProposedEvent(fast.remediationId, fast, now);
  if (String(fastEvt.payload.version) !== current.fast.version) proposals.push(fastEvt);
  const mitEvt = trackProposedEvent(mitigation.remediationId, mitigation, now);
  if (String(mitEvt.payload.version) !== current.mitigation.version) proposals.push(mitEvt);

  // render against the projection that includes the just-planned proposals.
  const projected = projectTracks(
    [...rem, ...proposals.map((p, i) => ({ seq: baseSeq + i, type: p.type, actorType: 'system' as const, payload: p.payload }))],
    true,
  );
  const widget = buildRemediationWidget(projected);

  const hasWidget = events.some(
    (e) => e.type === 'agent.widget.requested' && (e.payload as Record<string, unknown> | null)?.['widgetId'] === W_REMEDIATION_ID,
  );

  // #1033: this widget's "Root-cause mitigation" line literally echoes a
  // hypothesis's statement (deriveTrackInputs, above) — if that hypothesis
  // later gets flagged wrong and quarantined, the widget must stop claiming
  // "signed ✓ · live" for text nobody trusts anymore. Carries every provenance
  // seq (finding AND hypothesis) so WidgetCard can cross-reference against
  // quarantinedSeqs client-side.
  const sourceSeqs = [...new Set(
    [...projected.fast.provenance, ...projected.mitigation.provenance]
      .map((p) => p.sourceSeq)
      .filter((seq): seq is number => typeof seq === 'number'),
  )];

  return {
    proposals,
    widgetRequested: hasWidget
      ? null
      : { type: 'agent.widget.requested', payload: { widgetId: W_REMEDIATION_ID, widgetType: W_REMEDIATION_TYPE, title: W_REMEDIATION_TITLE } },
    widgetExecuted: {
      type: 'agent.widget.executed',
      payload: { widgetId: W_REMEDIATION_ID, type: W_REMEDIATION_TYPE, status: 'rendered', data: { lines: widget.lines }, sourceSeqs },
    },
  };
}
