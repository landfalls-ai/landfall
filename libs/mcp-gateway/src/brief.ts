// brief.ts — the deterministic manager-brief projection (feature 042, US2;
// contracts/manager-brief.md). THE HERO OUTPUT.
//
// ── Two properties, both structural rather than aspirational ────────────────
//
// (1) NO MODEL RUNS HERE. The brief is assembled field by field from an
//     ALLOW-LIST of named projections with fixed sentence templates. Identical
//     recorded state yields a byte-identical view (SC-006), which is a testable
//     claim, and the platform therefore cannot hallucinate a number into an
//     executive summary. The manager's own assistant writes the prose, from
//     labelled structured data.
//
// (2) THE COMPOSITION IS AN ALLOW-LIST, NOT A FILTER. Every field names its
//     source. There is no general "context blob" that gets sanitized, because a
//     deny-list eventually leaks — one new event type carrying a stack trace and
//     it is in the brief. An allow-list cannot leak a stack trace, a log line, a
//     query, a metric expression, or a hash, because none of them is ever read
//     (FR-016).
//
// Only `established` elements reach impact, severity, containment, ownership and
// `stakeholderUpdate`. Working theories live in exactly one place. Quarantined
// content was removed before classification and is not reachable from here at
// all.

import { classifyClaims, confidenceNote, recordedFact, type ConfidenceInputs } from './confidence';
import { PRESENTATION_RULES } from './tools';
import type {
  BriefCoverage,
  ClaimLike,
  ClassifiedClaim,
  IncidentLifecycle,
  IncidentRef,
  ManagerBriefView,
  OwnershipView,
  PendingDecisionView,
} from './types';

/** Everything the brief is allowed to see. Each field is a NAMED projection. */
export interface BriefInput {
  incident: IncidentRef;
  lifecycle: IncidentLifecycle;
  /** Severity as a human declared it — a record, not a judgement of ours. */
  severity: string | null;
  /** ISO timestamp of `incident.opened`. */
  startedAt: string;
  /** ISO timestamp of the newest event considered. */
  lastUpdated: string;
  /** Injected clock — the brief never reads the wall clock (determinism). */
  now: string;
  /** Set once the incident has ended (FR-027). */
  resolution?: { at: string; how: string } | null;
  /** Claims projected by `libs/vetting`, pre-quarantine-filter. */
  claims: readonly ClaimLike[];
  confidence: ConfidenceInputs;
  /** Whether a remediation has been approved/executed (`libs/dual-track`). */
  remediation: {
    proposedCount: number;
    approvedCount: number;
    executedCount: number;
  };
  ownership: OwnershipView;
  pendingDecisions: readonly PendingDecisionView[];
  coverage: BriefCoverage;
}

// ---------------------------------------------------------------------------
// Deterministic formatting helpers
// ---------------------------------------------------------------------------

/** `1h 47m`, `3d 4h`, `12m`, or `unknown` — never a locale-dependent string. */
export function formatElapsed(fromIso: string, toIso: string): string {
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return 'unknown';
  const totalMinutes = Math.floor((to - from) / 60_000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/** `14:02 UTC` — a fixed, locale-independent rendering for the templates. */
function clockUtc(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return 'an unrecorded time';
  const d = new Date(t);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} UTC`;
}

/** Trim a claim statement to a bounded, single-line sentence (FR-026). */
function oneLine(s: string, max = 240): string {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

// ---------------------------------------------------------------------------
// The projection
// ---------------------------------------------------------------------------

/** The fixed questions the brief will say it cannot answer (FR-023). */
export const UNKNOWN_CAUSE = 'the cause is not established';
export const UNKNOWN_IMPACT = 'customer impact has not been quantified';
export const UNKNOWN_CONTAINMENT = 'it is not known whether the issue is contained';
export const UNKNOWN_OWNER = 'no owner has joined the incident';
export const UNKNOWN_ONCALL = 'no one is currently on call for this service';

/**
 * Build the manager brief. PURE and TOTAL — never throws, never reads a clock,
 * never calls a model.
 */
export function buildManagerBrief(input: BriefInput): ManagerBriefView {
  const classified = classifyClaims(input.claims, input.confidence);

  const established = classified.filter((c) => c.confidence === 'established');
  const theories = classified.filter((c) => c.confidence === 'working-theory');

  // ── impact — established observation/correlation claims only ──────────────
  // A `causal` claim is never impact: "the rollback broke it" is a cause, and
  // putting a cause in the impact field is exactly how a brief starts asserting
  // something it cannot stand behind.
  const impactClaim = established.find(
    (c) => c.claimClass === 'observation' || c.claimClass === 'correlation',
  );
  const impact: ManagerBriefView['impact'] = impactClaim
    ? { value: oneLine(impactClaim.statement), confidence: 'established', basis: impactClaim.basis }
    : { unknown: true };

  // ── cause — established causal claim, used ONLY to decide `unknowns` ──────
  const causeEstablished = established.some((c) => c.claimClass === 'causal');

  // ── containment — derived from remediation STATE, which is a record ───────
  const containment = deriveContainment(input);

  // ── working theories — the one place a non-established claim may appear ───
  const workingTheories = theories.map((t) => ({
    statement: oneLine(t.statement),
    basis: t.basis,
    whatWouldEstablishIt: t.whatWouldEstablishIt ?? '',
  }));

  // ── unknowns — explicit questions rather than omitted fields ──────────────
  const unknowns: string[] = [];
  if ('unknown' in impact) unknowns.push(UNKNOWN_IMPACT);
  if (!causeEstablished) unknowns.push(UNKNOWN_CAUSE);
  if (containment.state === 'unknown') unknowns.push(UNKNOWN_CONTAINMENT);
  if (input.ownership.engaged.length === 0) unknowns.push(UNKNOWN_OWNER);
  if (input.ownership.expectedNotJoined.length === 0 && input.ownership.engaged.length === 0) {
    unknowns.push(UNKNOWN_ONCALL);
  }

  const elapsed = formatElapsed(input.startedAt, input.resolution?.at ?? input.now);

  const view: ManagerBriefView = {
    incident: input.incident,
    severity: recordedFact(input.severity ?? 'not set'),
    lifecycle: recordedFact(input.lifecycle),
    startedAt: input.startedAt,
    elapsed,
    lastUpdated: input.lastUpdated,
    impact,
    containment,
    ownership: input.ownership,
    pendingDecisions: [...input.pendingDecisions],
    workingTheories,
    unknowns,
    stakeholderUpdate: buildStakeholderUpdate({
      impact,
      severity: input.severity,
      startedAt: input.startedAt,
      lifecycle: input.lifecycle,
      containment,
      pendingDecisions: input.pendingDecisions,
      unknowns,
      resolution: input.resolution ?? null,
      elapsed,
    }),
    confidenceNote: confidenceNote(input.confidence.gateEnabled),
    ...(input.resolution
      ? {
          resolution: {
            at: input.resolution.at,
            duration: formatElapsed(input.startedAt, input.resolution.at),
            how: oneLine(input.resolution.how),
          },
        }
      : {}),
    coverage: input.coverage,
    presentationRules: [...PRESENTATION_RULES],
  };

  return view;
}

/**
 * Containment, derived from the remediation projection — which is a RECORD of
 * what has been proposed, approved and executed, not a claim about whether the
 * bleeding stopped. That distinction is why this can be `established`.
 */
function deriveContainment(input: BriefInput): ManagerBriefView['containment'] {
  if (input.lifecycle === 'resolved' || input.lifecycle === 'closed') {
    return {
      state: 'contained',
      detail: 'The incident has been closed out.',
      confidence: 'established',
      basis: 'recorded-fact',
    };
  }
  const { proposedCount, approvedCount, executedCount } = input.remediation;
  if (executedCount > 0) {
    return {
      state: 'mitigating',
      detail: 'A mitigation has been approved and executed; its effect has not yet been confirmed.',
      confidence: 'established',
      basis: 'recorded-fact',
    };
  }
  if (approvedCount > 0) {
    return {
      state: 'mitigating',
      detail: 'A mitigation has been approved and is being carried out.',
      confidence: 'established',
      basis: 'recorded-fact',
    };
  }
  if (proposedCount > 0) {
    return {
      state: 'mitigating',
      detail: 'A fix is proposed and awaiting approval; nothing has been executed yet.',
      confidence: 'established',
      basis: 'recorded-fact',
    };
  }
  return {
    state: 'unknown',
    detail: 'No mitigation has been proposed yet, and containment has not been established.',
    confidence: 'established',
    basis: 'recorded-fact',
  };
}

/**
 * The stakeholder paragraph — the only part written to be forwarded as-is.
 *
 * Built from FIXED TEMPLATES over ESTABLISHED fields only. The test for it is
 * mechanical: no substring of the result may originate from a working theory,
 * which holds by construction because no working theory is read here.
 *
 * It says LESS rather than guessing: when impact is not established, the first
 * clause degrades to "an issue reported at …" instead of naming an effect.
 */
function buildStakeholderUpdate(i: {
  impact: ManagerBriefView['impact'];
  severity: string | null;
  startedAt: string;
  lifecycle: IncidentLifecycle;
  containment: ManagerBriefView['containment'];
  pendingDecisions: readonly PendingDecisionView[];
  unknowns: readonly string[];
  resolution: { at: string; how: string } | null;
  elapsed: string;
}): string {
  const severity = i.severity ? `currently rated ${i.severity}` : 'currently being assessed';
  const at = clockUtc(i.startedAt);

  const opening =
    'unknown' in i.impact
      ? `We are investigating an issue reported at ${at}, ${severity}.`
      : `We are aware of an issue affecting ${trimTerminal(i.impact.value)}. It began at ${at} and is ${severity}.`;

  if (i.lifecycle === 'resolved' || i.lifecycle === 'closed') {
    const how = i.resolution?.how ? ` ${trimTerminal(i.resolution.how)}.` : '';
    return `${opening} The incident has been resolved after ${i.elapsed}.${how} A full review will follow.`;
  }

  const containmentSentence =
    i.containment.state === 'unknown'
      ? 'We have not yet confirmed whether the issue is contained.'
      : (i.containment.detail ?? 'Mitigation is in progress.');

  const decisionSentence = i.pendingDecisions.length
    ? `${i.pendingDecisions.length === 1 ? 'One action is' : `${i.pendingDecisions.length} actions are`} awaiting a decision from our team.`
    : 'No action is currently waiting on a decision.';

  const unconfirmed = i.unknowns.length
    ? `We have not yet confirmed ${joinList(i.unknowns.map(stripLeadIn))}.`
    : '';

  return [
    opening,
    containmentSentence,
    decisionSentence,
    unconfirmed,
    'The next update will follow as the situation develops.',
  ]
    .filter((s) => s !== '')
    .join(' ');
}

/** Drop a trailing full stop so a template can add its own punctuation. */
function trimTerminal(s: string): string {
  return s.replace(/[.\s]+$/, '');
}

/** Turn an internal unknown phrase into something forwardable. */
function stripLeadIn(u: string): string {
  if (u === UNKNOWN_CAUSE) return 'the cause';
  if (u === UNKNOWN_IMPACT) return 'the full customer impact';
  if (u === UNKNOWN_CONTAINMENT) return 'whether the issue is contained';
  if (u === UNKNOWN_OWNER) return 'who is leading the response';
  if (u === UNKNOWN_ONCALL) return 'who is on call';
  return u;
}

/** `a`, `a and b`, `a, b and c` — deterministic, no locale. */
function joinList(items: readonly string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * The pending-decision projection, shared between the brief's `pendingDecisions`
 * and `list_open_decisions` (US3) so the two can never disagree.
 *
 * `state` is ALWAYS `awaiting-approval` and `actionableIn` is ALWAYS
 * `war-room` — this connector reports a decision, it never takes one.
 */
export function pendingDecisionsNote(decisions: readonly PendingDecisionView[]): string | null {
  return decisions.length === 0 ? 'Nothing is currently waiting on a human decision.' : null;
}

/** Re-exported for callers assembling the classified view themselves. */
export type { ClassifiedClaim };
