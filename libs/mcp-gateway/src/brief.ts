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
  AttentionLike,
  AwaitedCorroborationView,
  AwaitingCorroborationView,
  GovernanceItemLike,
  GovernanceLike,
  BriefCoverage,
  BriefOnCallSchedule,
  BusinessImpactInput,
  BusinessImpactView,
  BusinessStatusConnectorView,
  BusinessStatusInput,
  ClaimLike,
  ClassifiedClaim,
  FlaggedOwnContextView,
  IncidentLifecycle,
  IncidentRef,
  ManagerBriefView,
  OrgMemoryBriefEntry,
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
        appliedExternallyCount: number;
  };
  ownership: OwnershipView;
  pendingDecisions: readonly PendingDecisionView[];
  /**
   * What is waiting on THIS reader — `projectAttention` from `libs/vetting`,
   * computed for the connector session's own subject. Absent is treated as
   * "nothing awaits", never as an error: a brief that failed to load because
   * its notification section could not be computed is a worse outcome than a
   * brief that reports one fewer thing.
   */
  attention?: AttentionLike | null;
  /**
   * Main-Context Governance (T029): the governance projection the war-room
   * widget renders. When present, `awaitingYourCorroboration.claims` is built
   * from ITS waiting items and carries its tally verbatim, so the hosted
   * connector and the widget show one number. `attention` still contributes
   * what only it knows (deadline, staleness, shortfall text), keyed by seq.
   */
  governance?: GovernanceLike | null;
  coverage: BriefCoverage;
  /** Feature 054 (Story 4): relevant org memory, already scoped to `active`
   * entries by the reader. Absent/empty renders a brief byte-identical to
   * before this feature (FR-010). */
  orgHistory?: readonly OrgMemoryBriefEntry[];
  /** Story #212/#213 (epic #193 P0-3): the current/next on-call schedule
   * resolution for this incident, plus a live handoff warning if one applies —
   * a property of the event log (a resolved PagerDuty read), not a claim, so it
   * is wrapped in `recordedFact()` like `severity`/`lifecycle` rather than
   * classified. Absent renders a brief byte-identical to before this feature
   * (FR-010) — no PagerDuty data recorded for this incident. LOCAL union type
   * deliberately: `libs/mcp-gateway` imports nothing from `@landfall/*` and this
   * must not be its first (senior design review finding F5). */
  onCallSchedule?: BriefOnCallSchedule | null;
  /** Business processes the incident touches, from the architecture map. Absent
   * renders a brief byte-identical to before this feature. */
  businessImpact?: BusinessImpactInput | null;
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

/** `1h 47m`, `3d 4h`, `12m` — the same vocabulary as {@link formatElapsed},
 * from a duration rather than two timestamps. `0m` at or past the deadline;
 * never a negative, since `stale` is the field that says "already lapsed". */
export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0m';
  const totalMinutes = Math.floor(ms / 60_000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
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

/** Items rendered per list before the rest becomes a count. A brief read on a
 * phone is a prompt to go and look, not the staging area itself. */
export const AWAITING_MAX = 5;

/** Nothing is waiting — the ordinary case, said in one fixed sentence. */
export const NOTHING_AWAITS = 'Nothing is waiting on your corroboration.';

/**
 * The gate is OFF — the shipped default. `projectClaims` then admits every
 * claim, so `votesAwaited` is EMPTY for a structural reason rather than because
 * everybody voted, and saying "nothing is waiting on you" alone would be true
 * but misleading. This is the same honesty `confidenceNote` already applies to
 * the established half of the brief.
 */
export const GATE_DISABLED_AWAITS =
  'This organization does not require claims to be corroborated, so nothing is waiting on your vote.';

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
    // Feature 081 (FR-006): for an incident that is no longer ongoing, the
    // FIRST thing a manager reads is how it ended — before any investigation
    // detail. Ongoing incidents render byte-identically to before this field.
    ...(input.lifecycle !== 'ongoing'
      ? {
          outcome: {
            lifecycle: input.lifecycle,
            ...(input.resolution
              ? { closedAt: input.resolution.at, how: oneLine(input.resolution.how) }
              : {}),
          },
        }
      : {}),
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
    awaitingYourCorroboration: buildAwaitingCorroboration(
      input.attention,
      input.confidence.gateEnabled,
      input.governance,
    ),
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
      businessAreas: input.businessImpact ? establishedBusinessAreas(input.businessImpact) : [],
      businessRestored: input.businessImpact ? establishedRestoredAreas(input.businessImpact) : [],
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
    ...(input.orgHistory && input.orgHistory.length > 0 ? { orgHistory: [...input.orgHistory] } : {}),
    // Story #212/#213 (epic #193 P0-3, FR-009/FR-010): absent/empty renders a
    // brief with no `onCallSchedule` key at all — byte-identical to before this
    // feature, same idiom as `orgHistory` above.
    ...(input.onCallSchedule ? { onCallSchedule: recordedFact(input.onCallSchedule) } : {}),
    ...(input.businessImpact ? { businessImpact: buildBusinessImpactView(input.businessImpact) } : {}),
  };

  return view;
}

/**
 * "Awaiting your corroboration" (story #203 / task #252) — the one section of
 * the brief addressed to the reader.
 *
 * ── Why this does not breach invariant 1 ────────────────────────────────────
 *
 * `workingTheories` is "the ONLY place a working theory may appear", and a
 * staged claim is by definition not established. The distinction that keeps
 * both true is that this section makes no assertion ABOUT THE INCIDENT: it is a
 * list of open questions the room has put to this reader. Three things hold it
 * to that, and each is tested rather than asserted here:
 *
 *   1. Nothing here reaches `impact`, `containment`, `unknowns` or
 *      `stakeholderUpdate` — the forwardable paragraph never reads this
 *      function's output, because it is not passed to it.
 *   2. Every item carries `confidence: 'working-theory'` and
 *      `basis: 'staged-claim'` explicitly, on every render, so an item cannot
 *      be lifted out of context and read as a finding.
 *   3. `actionableIn` is always `war-room`. This connector reports a request
 *      for a vote; it has no tool that can cast one.
 *
 * ── What it carries, and what it does not ───────────────────────────────────
 *
 * A staged claim's STATEMENT is included, because you cannot take a position on
 * a claim you cannot read — the same judgement `libs/vetting`'s attention
 * projection already made for the same reason. A FLAGGED item's content is NOT,
 * only the seq, state and flag reason: 029/034 hide flagged material from agent
 * context, and echoing it back to the reader most likely to act on it would
 * reopen exactly that hole.
 */
export function buildAwaitingCorroboration(
  attention: AttentionLike | null | undefined,
  gateEnabled: boolean,
  governance?: GovernanceLike | null,
): AwaitingCorroborationView {
  type FlaggedItem = AttentionLike['flaggedOwnContext'][number];
  // Main-Context Governance (T029): when the governance projection is in hand,
  // the waiting list — and every tally on it — comes from THAT fold, the same
  // one the war-room widget renders, so the two can never disagree. The
  // attention projection still supplies what only it knows (deadline,
  // staleness, 034's shortfall sentence), joined by claim seq. Without it, the
  // pre-existing attention-only path is byte-identical to before.
  const votes: readonly AwaitedVote[] = governance ? awaitedFromGovernance(governance, attention) : (attention?.votesAwaited ?? []);
  // A `restored` item is a settled outcome and awaits nothing — the projection
  // already excludes it; narrowing here is what makes that a type guarantee.
  const flagged = (attention?.flaggedOwnContext ?? []).filter(
    (f): f is FlaggedItem & { state: 'flagged' | 'quarantined' } =>
      f.state === 'flagged' || f.state === 'quarantined',
  );

  // Both lists arrive in the projection's own deterministic order — votes by
  // soonest deadline, flags by seq — so taking the head keeps the most urgent
  // and stays replay-stable.
  const claims: AwaitedCorroborationView[] = votes.slice(0, AWAITING_MAX).map((v) => ({
    claimSeq: v.claimSeq,
    statement: oneLine(v.statement, 160),
    claimClass: v.class,
    authoredBy: v.authoredBy,
    authorIsAgent: v.authorIsAgent,
    confidence: 'working-theory',
    basis: 'staged-claim',
    ...(v.shortfall?.text ? { shortfall: oneLine(v.shortfall.text, 160) } : {}),
    positionsSoFar: v.positionsSoFar,
    ...(v.tally ? { tally: v.tally } : {}),
    ...(v.bar ? { bar: v.bar } : {}),
    ...(typeof v.expiresInMs === 'number' ? { expiresIn: formatDurationMs(v.expiresInMs) } : {}),
    stale: v.stale === true,
  }));

  const flaggedYourContext: FlaggedOwnContextView[] = flagged.slice(0, AWAITING_MAX).map((f) => ({
    targetSeq: f.targetSeq,
    targetKind: f.targetKind,
    state: f.state,
    relation: f.relation,
    reason: oneLine(f.reason, 160),
    concur: f.concur,
    dissent: f.dissent,
  }));

  const omitted =
    Math.max(0, votes.length - claims.length) + Math.max(0, flagged.length - flaggedYourContext.length);

  // The empty case is where the note earns its place: "nothing is waiting on
  // you" and "this organization never asks anyone to vote" are different facts
  // and a manager acts differently on each.
  const note =
    claims.length || flaggedYourContext.length
      ? null
      : gateEnabled
        ? NOTHING_AWAITS
        : GATE_DISABLED_AWAITS;

  return { claims, flaggedYourContext, omitted, note, actionableIn: 'war-room' };
}

type AwaitedVote = AttentionLike['votesAwaited'][number] & {
  tally?: { for: number; against: number; required: number };
  bar?: string;
};

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** The widget's own words for the bar (mirrors `@landfall/context-frame`'s
 * `barText`, kept in step by being simple enough to eyeball). */
function governanceBarText(item: GovernanceItemLike): string {
  if (item.bar.kind === 'corroboration') {
    // 2026-09-28: the author's post is already one vote "for"; the bar counts
    // the voices besides it, and says so, so "1 for · 2 needed" adds up.
    const parts = [`needs ${plural(item.bar.corroborators, 'vote')} besides the author's`];
    if (item.bar.requireMember) parts.push('incl. a member');
    if (item.bar.contradictions > 0) parts.push(`${plural(item.bar.contradictions, 'contradiction')} recorded`);
    return parts.join(', ');
  }
  return `needs a majority of ${plural(item.bar.joinedHumans, 'joined human')} (${item.bar.required} needed)`;
}

/**
 * The reader's queue, from the governance projection: every WAITING finding
 * this reader did not author and has not yet taken a position on — the same
 * membership rule `projectAttention`'s `votesAwaited` applies — carrying the
 * widget's tally verbatim. Order is the projection's own (closest to a
 * decision first, then oldest, FR-009), so the head of the list is what a
 * single vote would settle.
 */
function awaitedFromGovernance(governance: GovernanceLike, attention: AttentionLike | null | undefined): AwaitedVote[] {
  const byClaimSeq = new Map((attention?.votesAwaited ?? []).map((v) => [v.claimSeq, v] as const));
  const reader = governance.readerHumanActorId;
  const out: AwaitedVote[] = [];
  for (const item of governance.items) {
    if (item.kind !== 'finding' || item.ref.kind !== 'finding' || item.state !== 'waiting') continue;
    if (item.proposer.humanActorId === reader) continue;
    if (item.positions.some((p) => p.by.humanActorId === reader)) continue;
    const known = byClaimSeq.get(item.ref.seq);
    out.push({
      claimSeq: item.ref.seq,
      class: item.claimClass ?? known?.class ?? 'causal',
      statement: item.statement,
      authoredBy: item.proposer.displayName || known?.authoredBy || 'Participant',
      authorIsAgent: item.proposer.kind === 'agent',
      // The author's implied vote (posting counts as a vote for) is not a position someone took.
      positionsSoFar: item.tally.for + item.tally.against - (item.positions.some((p) => (p as { byPosting?: true }).byPosting) ? 1 : 0),
      tally: { for: item.tally.for, against: item.tally.against, required: item.tally.required },
      bar: governanceBarText(item),
      stale: known?.stale === true,
      ...(typeof known?.expiresInMs === 'number' ? { expiresInMs: known.expiresInMs } : {}),
      ...(known?.shortfall ? { shortfall: known.shortfall } : {}),
    });
  }
  return out;
}

/**
 * Containment, derived from the remediation projection — which is a RECORD of
 * what has been proposed, approved and executed, not a claim about whether the
 * bleeding stopped. That distinction is why this can be `established`.
 */
function deriveContainment(input: BriefInput): ManagerBriefView['containment'] {
  if (input.lifecycle !== 'ongoing') {
    return {
      state: 'contained',
      detail: 'The incident has been closed out.',
      confidence: 'established',
      basis: 'recorded-fact',
    };
  }
  const { proposedCount, appliedExternallyCount } = input.remediation;
  if (appliedExternallyCount > 0) {
    return {
      state: 'mitigating',
      detail: 'A human recorded that a suggested fix was applied outside Landfall; its effect has not yet been confirmed.',
      confidence: 'established',
      basis: 'recorded-fact',
    };
  }
  if (proposedCount > 0) {
    return {
      state: 'mitigating',
      detail: 'A fix is suggested; a human applies it outside Landfall and records that in the war room.',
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
  businessAreas: readonly string[];
  businessRestored?: readonly string[];
}): string {
  const severity = i.severity ? `currently rated ${i.severity}` : 'currently being assessed';
  const at = clockUtc(i.startedAt);

  const openingSentence =
    'unknown' in i.impact
      ? `We are investigating an issue reported at ${at}, ${severity}.`
      : `We are aware of an issue affecting ${trimTerminal(i.impact.value)}. It began at ${at} and is ${severity}.`;
  // Only business areas that are established AND observed are ever named here.
  const affected = i.businessAreas.length ? ` Business areas affected: ${joinList(i.businessAreas)}.` : '';
  const restored = i.businessRestored?.length ? ` Working again: ${joinList(i.businessRestored)}.` : '';
  const opening = `${openingSentence}${affected}${restored}`;

  if (i.lifecycle !== 'ongoing') {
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
 * `state` is ALWAYS `suggested` and `actionableIn` is ALWAYS
 * `outside-landfall` — this connector reports a suggestion, it never takes a decision.
 */
export function pendingDecisionsNote(decisions: readonly PendingDecisionView[]): string | null {
  return decisions.length === 0 ? 'Nothing is currently waiting on a human decision.' : null;
}

/** Re-exported for callers assembling the classified view themselves. */
export type { ClassifiedClaim };


// ---------------------------------------------------------------------------
// Business impact (specs/20261017-business-process-impact)
// ---------------------------------------------------------------------------

export const BUSINESS_NOTE_IMPACTED =
  'These business areas depend on what this incident touches. Entries marked working-theory are inferred from dependencies or unconfirmed records and are not established.';
export const BUSINESS_NOTE_NONE_MAPPED =
  'No mapped business process depends on what this incident touches. That does not mean none is affected.';
export const BUSINESS_NOTE_NOT_KNOWN = 'Business impact has not been mapped for this organization.';

/**
 * The names the forwardable paragraph may carry: established AND observed,
 * nothing else. `established` already requires observed (see the traversal),
 * and the label check is repeated here so this stays safe if that ever changes.
 */
function establishedBusinessAreas(b: BusinessImpactInput): string[] {
  return b.entries
    .filter((e) => e.label === 'observed' && e.established && e.level !== 'restored')
    .map((e) => (e.level ? `${oneLine(e.title)} (${LEVEL_WORDS[e.level]})` : oneLine(e.title)));
}

/** Established, observed processes every reporter now says work again (specs/20261017-business-impact-v2). */
function establishedRestoredAreas(b: BusinessImpactInput): string[] {
  return b.entries.filter((e) => e.label === 'observed' && e.established && e.level === 'restored').map((e) => oneLine(e.title));
}

const LEVEL_WORDS: Record<'degraded' | 'partial' | 'full' | 'restored', string> = {
  degraded: 'degraded',
  partial: 'partial outage',
  full: 'full outage',
  restored: 'restored',
};

function evidenceText(e: BusinessImpactInput['entries'][number]['evidence'][number]): string {
  if (e.kind === 'member-report') return `reported by ${oneLine(e.by)}`;
  if (e.kind === 'slo-burn') return `error budget of ${oneLine(e.slo)} burning ${e.burnMultiple}x faster than allowed (${e.window === 'fast' ? 'last hour' : 'last six hours'})`;
  return 'noted in a finding recorded in the room';
}

function buildBusinessImpactView(b: BusinessImpactInput): BusinessImpactView {
  const note = b.state === 'impacted' ? BUSINESS_NOTE_IMPACTED : b.state === 'none-mapped' ? BUSINESS_NOTE_NONE_MAPPED : BUSINESS_NOTE_NOT_KNOWN;
  return {
    state: b.state,
    entries: b.entries.map((e) => ({
      title: oneLine(e.title),
      label: e.label,
      confidence: e.label === 'observed' && e.established ? 'established' : 'working-theory',
      path: e.path.map((step) => oneLine(step)),
      ...(e.evidence.length ? { evidence: e.evidence.map(evidenceText) } : {}),
      ...(typeof e.tier === 'number' ? { tier: e.tier } : {}),
      ...(typeof e.rtoMinutes === 'number' ? { rtoMinutes: e.rtoMinutes } : {}),
      ...(e.owner ? { owner: oneLine(e.owner) } : {}),
      ...(e.level ? { level: LEVEL_WORDS[e.level] } : {}),
      ...(e.impactWindow ? { impactStartedAt: e.impactWindow.startedAt } : {}),
      ...(e.impactWindow?.endedAt ? { impactEndedAt: e.impactWindow.endedAt } : {}),
      ...(e.recovery ? { recoveryTargetAt: e.recovery.targetAt } : {}),
      ...(e.recovery && e.recovery.state !== 'running' ? { recoveryOutcome: e.recovery.state } : {}),
      ...(e.mapped === false ? { unmapped: true as const } : {}),
    })),
    ...(b.truncated ? { truncated: { omitted: b.omittedCount } } : {}),
    note,
  };
}

// ---------------------------------------------------------------------------
// Business status across the open incidents (specs/20261017-business-impact-v2)
// ---------------------------------------------------------------------------

export const BUSINESS_STATUS_NOTE =
  'Processes marked working-theory depend on what an open incident touches, or were reported without confirmation; they are not established. Only the newest open incidents are included.';
export const BUSINESS_STATUS_NOTE_NONE = 'No open incident reaches a mapped business process right now. That does not mean none is affected.';

/** Pure, fixed templates, no model: the same input gives byte-identical output. */
export function buildBusinessStatusView(input: BusinessStatusInput): BusinessStatusConnectorView {
  return {
    openIncidents: input.openIncidents,
    processes: input.processes.map((p) => ({
      title: oneLine(p.title),
      state: p.state,
      ...(p.state === 'affected' && p.level && p.level !== 'restored' ? { level: LEVEL_WORDS[p.level] } : {}),
      confidence: p.state === 'affected' && p.established ? 'established' : 'working-theory',
      ...(typeof p.tier === 'number' ? { tier: p.tier } : {}),
      ...(p.owner ? { owner: oneLine(p.owner) } : {}),
      incidents: p.incidents.map((i) => oneLine(i.displayId)),
    })),
    note: input.processes.length ? BUSINESS_STATUS_NOTE : BUSINESS_STATUS_NOTE_NONE,
  };
}
