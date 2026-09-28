// remediation-widget.ts — the single dual-track "Remediation" widget (feature 027),
// shared by BOTH the initial diagnosis run and the chat reactor so the widget
// definition + the timeline→tracks derivation live in ONE place (mirrors
// status-widget.ts). Everything here is pure: it reads the incident timeline
// (hypotheses and suggestions — untrusted text used only as DATA) and returns
// the events to append. No model, no writes; each track proposal is an
// ordinary feature-007 `remediation.proposed` carrying a `track` tag.
// Suggest-only: Landfall never approves or runs one (constitution v2.0.0).
//
// 2026-09-29: WHERE A SUGGESTION COMES FROM. A lane carries a fix only when
// Beacon itself suggested one: an `agent.remediation.proposed` the diagnosis
// engine's `propose_remediation` tool produced, resting on the hypothesis
// Beacon raised before it, and only when that hypothesis cites evidence Beacon
// actually got (not a failed query, not a denied one). The fast lane takes a
// suggestion Beacon marked `temporary` (with its blast radius and undo, in its
// own words); the durable lane takes one it did not, and names that
// hypothesis as the root cause it addresses.
//
// It used to be a keyword match over ANY finding's text: a finding containing
// "5xx", "error" or "deploy" produced "Roll the origin back to the last
// known-good release to stop the bleed now." with a fixed blast radius, and
// "latency" or "cpu" produced a fixed scale-out; the durable lane wrapped the
// latest hypothesis in a fixed "add a pipeline guard/regression test" sentence.
// None of that was something Beacon had concluded, and every chat turn
// re-posted it. A suggestion Beacon made without evidence behind it now
// produces nothing, rather than a canned one standing in for it.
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
 * (same id) and the two lanes stay independently recordable (distinct ids, FR-007). */
export const fastRemediationId = (incidentId: string): string => `rem-fast-${incidentId}`;
export const mitigationRemediationId = (incidentId: string): string => `rem-mit-${incidentId}`;

/** Minimal timeline-event view the derivation reads. */
export interface TimelineLike {
  seq?: number;
  type?: string;
  actorType?: string;
  actorId?: string | null;
  occurredAt?: string;
  payload?: Record<string, unknown> | null;
}

/** An event the caller should append (via its own OCC append path). */
export interface Appendable {
  type: string;
  payload: Record<string, unknown>;
}

const AGENT = 'diagnosis-agent';

/** How much of a hypothesis a provenance ref quotes (display only). */
const QUOTE_MAX = 160;

function asRemediationEvents(events: TimelineLike[]): RemediationEvent[] {
  return events.map((e) => ({
    seq: e.seq,
    type: e.type ?? '',
    actorType: e.actorType as 'human' | 'system' | undefined,
    occurredAt: e.occurredAt,
    payload: (e.payload ?? {}) as Record<string, unknown>,
  }));
}

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/**
 * Beacon wrote it: the in-process diagnosis agent appends as the system actor
 * under its own id. `agent.*` event types are not reserved on the public append
 * route, so a person (or a person's agent) could post an
 * `agent.remediation.proposed`; that is not Beacon suggesting anything. A row
 * that carries no actor at all (a projection fixture) is taken as it stands.
 */
function beaconAuthored(e: TimelineLike, agentInstanceId: string): boolean {
  if (e.actorType != null && e.actorType !== 'system') return false;
  if (e.actorId != null && e.actorId !== agentInstanceId) return false;
  return true;
}

/** The hypothesis a Beacon suggestion rests on. */
export interface GroundingHypothesis {
  seq?: number;
  statement: string;
  confidence?: number;
}

/** One fix Beacon suggested, with the hypothesis behind it. */
export interface BeaconSuggestion {
  seq?: number;
  description: string;
  dryRunPreview: string;
  temporary: boolean;
  blastRadius: string;
  undo: string;
  hypothesis: GroundingHypothesis;
}

/**
 * A hypothesis that cites evidence Beacon actually got, or null. Evidence is
 * the hypothesis's own `evidence` resources: at least one must remain after
 * denied ones were stripped (`unsupported`, hypothesis-evidence.ts), and none
 * of it may be a query that failed in that run (`toolError`, #1103). A failed
 * or refused read is not evidence, however the model phrased its conclusion.
 */
export function evidenceBackedHypothesis(e: TimelineLike): GroundingHypothesis | null {
  const p = (e.payload ?? {}) as Record<string, unknown>;
  const statement = text(p.statement) || text(p.text);
  if (!statement) return null;
  if (p.toolError === true || p.unsupported === true) return null;
  const evidence = Array.isArray(p.evidence) ? p.evidence.filter((r) => text(r)) : [];
  if (evidence.length === 0) return null;
  return { seq: e.seq, statement, ...(typeof p.confidence === 'number' ? { confidence: p.confidence } : {}) };
}

/**
 * Every fix Beacon suggested that rests on evidence, in timeline order. A
 * suggestion rests on the LATEST hypothesis Beacon raised before it (what the
 * engine had just concluded when it made the suggestion); when that
 * hypothesis is not evidence-backed, or there is none yet, the suggestion is
 * left out entirely. An older, better-supported hypothesis never stands in
 * for the one Beacon was actually working from.
 */
export function beaconSuggestions(events: readonly TimelineLike[], agentInstanceId = AGENT): BeaconSuggestion[] {
  const out: BeaconSuggestion[] = [];
  let lastHypothesis: TimelineLike | null = null;
  for (const e of events) {
    if (!beaconAuthored(e, agentInstanceId)) continue;
    if (e.type === 'agent.hypothesis.raised') {
      lastHypothesis = e;
      continue;
    }
    if (e.type !== 'agent.remediation.proposed') continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const description = text(p.description);
    if (!description) continue;
    const hypothesis = lastHypothesis ? evidenceBackedHypothesis(lastHypothesis) : null;
    if (!hypothesis) continue;
    out.push({
      seq: e.seq,
      description,
      dryRunPreview: text(p.dryRunPreview),
      temporary: p.temporary === true,
      blastRadius: text(p.blastRadius),
      undo: text(p.undo),
      hypothesis,
    });
  }
  return out;
}

function hypothesisRef(h: GroundingHypothesis) {
  return [{ sourceType: 'hypothesis' as const, sourceSeq: h.seq, quote: h.statement.slice(0, QUOTE_MAX) }];
}

/**
 * Map the current incident timeline to the two builder inputs. Each lane is
 * the latest evidence-backed suggestion Beacon made for it, else the honest
 * `none` sentinel (FR-014): no fast fix when Beacon suggested no temporary
 * action, "root cause not yet determined" when it suggested no durable fix.
 * A temporary suggestion missing its blast radius or undo is not presented as
 * a fast fix (FR-003); the engine refuses to record one, so this only guards
 * an old or hand-made row.
 */
export function deriveTrackInputs(
  events: TimelineLike[],
  incidentId: string,
  agentInstanceId = AGENT,
): { fast: TrackProposalInput; mitigation: TrackProposalInput } {
  const fastId = fastRemediationId(incidentId);
  const mitId = mitigationRemediationId(incidentId);
  const suggestions = beaconSuggestions(events, agentInstanceId);
  const latest = (pred: (s: BeaconSuggestion) => boolean): BeaconSuggestion | undefined => [...suggestions].reverse().find(pred);

  // --- mitigation lane (durable, root-cause) ---
  const durable = latest((s) => !s.temporary);
  const mitigation = durable
    ? buildProductionMitigation({
        remediationId: mitId,
        rootCause: durable.hypothesis.statement,
        rootCauseConfidence: durable.hypothesis.confidence,
        stableFix: durable.description,
        description: durable.description,
        ...(durable.dryRunPreview ? { dryRunPreview: durable.dryRunPreview } : {}),
        provenance: hypothesisRef(durable.hypothesis),
        agentInstanceId,
      })
    : buildProductionMitigation({ remediationId: mitId, agentInstanceId });

  // --- fast-stabilization lane (quickest, temporary) ---
  const quick = latest((s) => s.temporary && !!s.blastRadius && !!s.undo);
  const fast = quick
    ? buildFastStabilization({
        remediationId: fastId,
        actionType: 'fast-stabilization',
        description: quick.description,
        ...(quick.dryRunPreview ? { dryRunPreview: quick.dryRunPreview } : {}),
        blastRadius: quick.blastRadius,
        undo: quick.undo,
        mitigationExists: true,
        followUpMitigationId: mitId,
        provenance: hypothesisRef(quick.hypothesis),
        agentInstanceId,
      })
    : buildFastStabilization({ remediationId: fastId, kind: 'none', mitigationExists: true, followUpMitigationId: mitId, agentInstanceId });

  return { fast, mitigation };
}

/** What a refresh would append. `widgetExecuted` is null only for a
 * `suggestionsOnly` refresh with nothing new to suggest. */
export interface RemediationRefreshPlan {
  proposals: Appendable[];
  widgetRequested: Appendable | null;
  widgetExecuted: Appendable | null;
}

/**
 * Plan the events needed to (re)emit both tracks and refresh the widget from the
 * CURRENT timeline. A track proposal is appended ONLY when its content version
 * changed (idempotent supersession — event-sourced, preserves history, FR-010).
 * The widget is rendered against the projection INCLUDING the just-planned
 * proposals so it always shows the latest. Callers append these via their own
 * OCC path; callers MUST NOT call this once the incident is closed (FR-011).
 *
 * `suggestionsOnly` (the chat reactor): plan only NEW suggestions, i.e. lanes
 * that now carry a fix Beacon suggested on evidence. A lane that would only
 * restate "nothing to suggest yet" is left alone, and when nothing new is
 * suggested the plan is empty: no proposal, no widget refresh. A chat turn
 * that produced no evidence-backed suggestion posts nothing.
 */
export function planRemediationRefresh(
  events: TimelineLike[],
  incidentId: string,
  agentInstanceId = AGENT,
  opts: { suggestionsOnly?: boolean } = {},
): RemediationRefreshPlan {
  const rem = asRemediationEvents(events);
  const current = projectTracks(rem, true);
  const { fast, mitigation } = deriveTrackInputs(events, incidentId, agentInstanceId);
  const now = new Date().toISOString();
  const baseSeq = events.reduce((m, e) => Math.max(m, e.seq ?? 0), 0) + 1;

  let proposals: Appendable[] = [];
  const fastEvt = trackProposedEvent(fast.remediationId, fast, now);
  if (String(fastEvt.payload.version) !== current.fast.version) proposals.push(fastEvt);
  const mitEvt = trackProposedEvent(mitigation.remediationId, mitigation, now);
  if (String(mitEvt.payload.version) !== current.mitigation.version) proposals.push(mitEvt);

  if (opts.suggestionsOnly) {
    proposals = proposals.filter((p) => p.payload.kind === 'action');
    if (proposals.length === 0) return { proposals, widgetRequested: null, widgetExecuted: null };
  }

  // render against the projection that includes the just-planned proposals.
  const projected = projectTracks(
    [...rem, ...proposals.map((p, i) => ({ seq: baseSeq + i, type: p.type, actorType: 'system' as const, payload: p.payload }))],
    true,
  );
  const widget = buildRemediationWidget(projected);

  const hasWidget = events.some(
    (e) => e.type === 'agent.widget.requested' && (e.payload as Record<string, unknown> | null)?.['widgetId'] === W_REMEDIATION_ID,
  );

  // #1033: both lanes now name the hypothesis they rest on — if that
  // hypothesis later gets flagged wrong and quarantined, the widget must stop
  // claiming "signed ✓ · live" for text nobody trusts anymore. Carries every
  // provenance seq so WidgetCard can cross-reference against quarantinedSeqs
  // client-side.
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
