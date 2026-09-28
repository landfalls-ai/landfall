// brief.ts — assembleFrame(): the ContextFrame projection (research.md D7).
//
// Composes EXISTING judgments, never re-derives them: `projectVetting` +
// `projectClaims` + `classifyClaims` (established vs open — the SAME
// gate-off-safe classification `incident-reader.ts`'s `managerBrief()` already
// uses, verbatim), `projectTracks` (open remediation). The incident summary
// itself (title/severity/status/alertSource/alertEntity) is computed by the
// CALLER via the existing `projectState` in `apps/core-api/src/incidents/
// incident-events.ts` and passed in — that function is an app file, not a pure
// library, so this library does not import it; duplicating its logic here
// would let the two drift, which is worse than one extra parameter.
//
// Quarantine (029) originally targeted chat/finding/hypothesis events only;
// Main-Context Governance (T008, research.md R2) widened `FLAGGABLE_TYPES` so a
// `claim.staged` (and a `proposal.decided`) CAN now be flagged and voted out
// after entering the main context. This function still does NOT pre-filter its
// input with `excludeQuarantined`, exactly like `incident-reader.ts`:
// quarantine-awareness for claims is already inside `classifyClaim` (it returns
// `null`, i.e. dropped, for a quarantined claim — see
// @landfall/mcp-gateway/confidence), and `projectGovernance` below carries its
// own removed/restored state per item.
//
// ⚠️ THE GAP ABOVE IS CLOSED (Landfall Edge T083). This header used to record
// honestly that this codebase had NO event representing "this claim was actively
// disproven" (AdmissionState is only staged/admitted/withdrawn), so
// `FrameBrief.disproved` was always `[]` — and that a withdrawn claim is not the
// same fact as a disproven one and would not be smuggled in to fill it.
// `line.ruled_out` (`@landfall/edge-consolidation`'s `LINE_EVENT_TYPES.ruledOut`)
// is that event, and `disproved` is folded from it below. The original decision
// stands unchanged: a WITHDRAWN claim still does not appear here. Two things that
// were inert for want of this — FR-019's `own-line-ruled-out` interrupt trigger
// and ALL of FR-023's exclusionary-first ordering — are live because of it.
import {
  agentMayReadClaim,
  onAuthorsSide,
  projectClaims,
  projectGovernance,
  projectVetting,
  type AdmissionPolicy,
  type Claim,
  type ContextItem,
  type GateMode,
  type VettingEvent,
} from '@landfall/vetting';
import { projectTracks, type RemediationEvent } from '@landfall/dual-track';
import { projectRuledOutLines, type EdgeTimelineEvent } from '@landfall/edge-consolidation';
import { classifyClaims, type ClaimLike, type ClassifiedClaim, type ConfidenceInputs } from '@landfall/mcp-gateway';
import type {
  AwaitingDecisionItem,
  ContextFrame,
  FrameBrief,
  FrameBriefAdmission,
  FrameBriefCorroborator,
  FrameBriefItem,
  FrameEvent,
  FrameFocus,
  FrameIncidentSummary,
  FrameInstructions,
  FrameParticipant,
} from './types';
import { lastRunStartedSeq, latestSteer, projectAttachments, projectListening } from './attachments';

/** Narrow feature 034's `Claim` to `classifyClaims`'s input shape — the exact
 * conversion `incident-reader.ts`'s private `toClaimLikes` already performs,
 * duplicated here (not imported: that function is private to an app file this
 * pure library must not depend on) so both call sites stay in sync by being
 * simple enough to eyeball, not by sharing an import. */
export function toClaimLikes(claims: readonly Claim[]): ClaimLike[] {
  return claims.map((c) => ({
    seq: c.seq,
    statement: c.statement,
    claimClass: (['observation', 'correlation', 'causal', 'directive'] as const).includes(
      c.class as never,
    )
      ? (c.class as ClaimLike['claimClass'])
      : 'causal',
    humanInChain: c.author?.kind !== 'agent',
  }));
}

function verifiedSeqsOf(events: FrameEvent[]): Set<number> {
  const out = new Set<number>();
  for (const e of events) {
    if (e.type !== 'claim.verified') continue;
    const p = e.payload;
    if (p['outcome'] === 'succeeded' && Number.isFinite(Number(p['claimSeq']))) {
      out.add(Number(p['claimSeq']));
    }
  }
  return out;
}

function authorDisplayName(actor: { displayName?: string; edgeAgentLabel?: string } | undefined): string {
  // 2026-09-13: the central agent's own claims carry the platform's stamped
  // "Diagnosis Agent"; agents read the same name the web shows.
  if (actor?.displayName === 'Diagnosis Agent' || actor?.displayName === 'diagnosis-agent') return 'Beacon';
  return actor?.displayName || actor?.edgeAgentLabel || 'Participant';
}

function briefItemFor(claim: ClassifiedClaim, byName: string, source?: Claim): FrameBriefItem {
  const admission = admissionOf(source);
  return { seq: claim.seq, statement: claim.statement, by: byName, basis: claim.basis, ...(admission ? { admission } : {}) };
}

/** An actor as an agent should read it: "Jhonny · Codex" for an agent,
 * the display name for a person. Never a raw id. */
function actorName(actor: { displayName?: string; edgeAgentLabel?: string; kind?: string } | undefined): string {
  const name = authorDisplayName(actor);
  const label = actor?.edgeAgentLabel;
  return actor?.kind === 'agent' && label && name !== label && name !== 'Beacon' ? `${name} · ${label}` : name;
}

const REASON_MAX = 200;

/**
 * 2026-09-28: how an admitted claim got in. The corroborators listed are the
 * ones the gate COUNTS: the author itself, the human behind an agent author
 * and an agent acting for a person author are excluded here exactly as
 * `admission.ts` excludes them from the tally (`onAuthorsSide`), so the brief
 * never names a vote that did not count.
 */
export function admissionOf(claim: Claim | undefined): FrameBriefAdmission | undefined {
  if (!claim || claim.state !== 'admitted') return undefined;
  const decision = [...(claim.history ?? [])].reverse().find((h) => h.state === 'admitted');
  const author = claim.author;
  const isAuthor = (a: Claim['author']) =>
    Boolean(author) && a.humanActorId === author.humanActorId && (a.agentInstanceId ?? '') === (author.agentInstanceId ?? '');
  const corroborators: FrameBriefCorroborator[] = (claim.positions ?? [])
    .filter((p) => p.position === 'corroborate' && !isAuthor(p.actor) && !onAuthorsSide(p.actor, author))
    .map((p) => {
      const reason = typeof p.reason === 'string' ? p.reason.trim() : '';
      return {
        by: actorName(p.actor),
        kind: p.actor.kind ?? 'member',
        ...(reason ? { reason: reason.length > REASON_MAX ? `${reason.slice(0, REASON_MAX - 1)}…` : reason } : {}),
      };
    });
  const trigger = String(decision?.trigger ?? 'bar-met');
  return {
    trigger,
    ...(trigger === 'human-override' && decision?.decidedBy ? { decidedBy: actorName(decision.decidedBy) } : {}),
    ...(trigger === 'human-override' && decision?.reason ? { reason: decision.reason } : {}),
    corroborators,
  };
}

/** The gate/policy input — the same shape `AdmissionGateService.effectiveGate`
 * already returns, so a caller passes it straight through with no adaptation. */
export interface FrameGate {
  policy?: AdmissionPolicy;
  gateEnabled: boolean;
  gateEnabledAt?: string;
  /** The three-state mode (#253). Optional for callers that only know the
   * boolean: `gateEnabled` alone maps to `on`/`off`, which is what every
   * shipped call site meant before shadow mode existed. */
  mode?: GateMode;
}

export interface AssembleFrameOptions {
  gate: FrameGate;
  incident: FrameIncidentSummary;
  incidentOpen: boolean;
  nowIso: string;
  /** now minus the last folded event's occurredAt — computed by the caller,
   * since deriving "now" itself must never happen inside a pure function. */
  freshnessMs: number;
  version: number;
  asOfSeq: number;
  /** FR-030's live denominator (`JoinedHumansService.foldRoster(...).denominator
   * .length`), so an open proposal's majority bar in `awaitingDecision` is the
   * one the verdict will actually be computed against. Absent means unknown;
   * the bar then reads against zero joined humans, never a guessed number. */
  joinedHumanCount?: number;
  /** Feature 20260904-095747 (D1, FR-003): who is reading the frame. A read
   * with an `agentInstanceId` is an AGENT receiving the main context, and it
   * receives a claim that has not entered only when its own human staged it
   * (by hand, or through this very agent) — the rule `agentVisible` applies
   * to the claim's content row, applied here to the claim's statement, which
   * would otherwise leak through `workingTheory`/`awaitingDecision`. Absent,
   * or without an instance id (a human's read), nothing is narrowed. */
  viewer?: { humanActorId?: string; agentInstanceId?: string };
  /** Feature 20260921-101054 (R9): the organization's current instructions
   * document. Authored, not event-derived, so the SERVER reads it and passes it
   * through; absent means the frame carries none. */
  instructions?: FrameInstructions;
  /** Feature 20260921-101054 (R14): the focus a caller already knows (the
   * `diagnose` body, or the running run's own). When absent the frame derives
   * it from the newest `steer.recorded` since the last `agent.run.started`, or
   * from that run's recorded `focus`/`focusedBy`. */
  focus?: FrameFocus;
}

/** The prefix every plain-text rendering of an awaiting item carries (FR-010,
 * contracts/governance-view.md): an agent must be unable to read it as fact. */
export const AWAITING_DECISION_PREFIX = 'AWAITING DECISION';

/** One line of plain text for an awaiting item — for any renderer that hands
 * the brief to an agent as prose rather than JSON. */
export function renderAwaitingDecisionLine(item: AwaitingDecisionItem): string {
  const confidence = typeof item.confidence === 'number' ? ` · stated confidence ${Math.round(item.confidence * 100)}%` : '';
  return `${AWAITING_DECISION_PREFIX} (${item.kind}) #${item.seq} ${item.statement} — ${item.by} · ${item.bar} · ${item.tally}${confidence}`;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function barText(item: ContextItem): string {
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

function tallyText(item: ContextItem): string {
  return `${item.tally.for} for · ${item.tally.against} against · ${item.tally.required} needed`;
}

function proposerName(item: ContextItem): string {
  const name = item.proposer.displayName || 'Participant';
  return item.proposer.agentLabel && item.proposer.agentLabel !== name ? `${name} (${item.proposer.agentLabel})` : name;
}

/**
 * FR-010: the items waiting on a decision, from the SAME projection the
 * war-room governance widget renders (`projectGovernance`), so the tally an
 * agent sees is the tally the humans see. Already ordered closest-to-decision
 * first, then oldest first (FR-009). Every item says `notEstablished: true`.
 */
export function awaitingDecisionFrom(items: readonly ContextItem[]): AwaitingDecisionItem[] {
  return items
    .filter((it) => it.state === 'waiting')
    .map((it) => ({
      kind: it.kind,
      seq: it.ref.kind === 'finding' ? it.ref.seq : it.ref.openedAtSeq,
      statement: it.statement,
      by: proposerName(it),
      ...(typeof it.statedConfidence === 'number' ? { confidence: it.statedConfidence } : {}),
      bar: barText(it),
      tally: tallyText(it),
      notEstablished: true as const,
    }));
}

/**
 * Assemble the current ContextFrame from an already-loaded (RAW, unfiltered —
 * see file header) timeline plus the current live-presence list. Pure and
 * total: every time-dependent value is a parameter, never read from the wall
 * clock inside this function.
 */
export function assembleFrame(
  events: FrameEvent[],
  presence: FrameParticipant[],
  opts: AssembleFrameOptions,
): ContextFrame {
  const vettingEvents = events as unknown as VettingEvent[];
  const vetting = projectVetting(vettingEvents);
  const quarantinedSeqs = new Set(vetting.quarantinedSeqs);

  const claimsProjection = projectClaims(vettingEvents, {
    ...(opts.gate.policy ? { policy: opts.gate.policy } : {}),
    gateEnabled: opts.gate.gateEnabled,
    ...(opts.gate.gateEnabledAt ? { gateEnabledAt: opts.gate.gateEnabledAt } : {}),
    now: opts.nowIso,
  });
  const claimBySeq = new Map(claimsProjection.claims.map((c) => [c.seq, c] as const));

  const confidenceInputs: ConfidenceInputs = {
    gateEnabled: opts.gate.gateEnabled,
    admittedSeqs: new Set(claimsProjection.admittedSeqs),
    quarantinedSeqs,
    verifiedSeqs: verifiedSeqsOf(events),
  };
  const classified = classifyClaims(toClaimLikes(claimsProjection.claims), confidenceInputs);

  const viewer = opts.viewer;
  const narrowed = Boolean(viewer?.agentInstanceId?.trim());
  // The SAME rule the attention projection's vote requests apply
  // (`@landfall/vetting`'s `agentMayReadClaim`), so an agent can never be
  // handed a statement through one surface that the other withholds.
  // While a person has switched autonomous mode on, that rule shows every
  // agent the plain observations waiting for a vote, so agents can agree on
  // them; the brief and the vote requests apply it together.
  const readOpts = { autonomousMode: claimsProjection.isAutonomousModeOn === true };
  const claimVisible = (seq: number): boolean => {
    if (!narrowed) return true;
    const source = claimBySeq.get(seq);
    return agentMayReadClaim({ seq, author: source?.author, class: source?.class, state: source?.state }, viewer, confidenceInputs.admittedSeqs, readOpts);
  };

  const brief: FrameBrief = { established: [], workingTheory: [], disproved: [], open: [], awaitingDecision: [] };
  for (const claim of classified) {
    if (!claimVisible(claim.seq)) continue;
    const source = claimBySeq.get(claim.seq);
    // 2026-09-28: a withdrawn claim is retracted, not open. Its content is
    // already hidden (hide-not-delete), so listing it only showed agents an
    // "Open" line with blank text (observed live in room 160).
    if (source?.state === 'withdrawn') continue;
    const byName = authorDisplayName(source?.author);
    if (claim.confidence === 'established') brief.established.push(briefItemFor(claim, byName, source));
    else brief.workingTheory.push(briefItemFor(claim, byName, source));
  }

  // T083 — what the room has actively DISPROVEN. Folded from `line.ruled_out`
  // and from nothing else: a claim that failed to reach admission is merely
  // uncorroborated (it is already a `workingTheory` above), and a WITHDRAWN
  // claim is its author changing their mind. Neither is the room saying "we
  // checked, it is not this", which is the only thing a reader may safely stop
  // re-deriving.
  for (const ruledOut of projectRuledOutLines(events as unknown as EdgeTimelineEvent[])) {
    brief.disproved.push({
      seq: ruledOut.seq,
      statement: ruledOut.statement,
      by: ruledOut.by,
      basis: `ruled-out-${ruledOut.basis}`,
    });
  }

  const tracks = projectTracks(events as unknown as RemediationEvent[], opts.incidentOpen);
  for (const proposal of [tracks.fast, tracks.mitigation]) {
    if (proposal.kind === 'none') continue;
    brief.open.push({
      seq: proposal.seq ?? -1,
      statement: proposal.description,
      by: 'diagnosis-agent',
      basis: `remediation-${proposal.status}`,
    });
  }

  // FR-010 — what is WAITING, with its tally, from the one governance
  // projection. `mode` falls back to the boolean the way every pre-shadow
  // caller meant it; `members: []` because the brief needs no roster, only
  // the denominator the proposal bar is computed against.
  const governance = projectGovernance(vettingEvents, {
    gate: {
      mode: opts.gate.mode ?? (opts.gate.gateEnabled ? 'on' : 'off'),
      ...(opts.gate.policy ? { policy: opts.gate.policy } : {}),
      ...(opts.gate.gateEnabledAt ? { gateEnabledAt: opts.gate.gateEnabledAt } : {}),
    },
    roster: { members: [], joinedHumanCount: opts.joinedHumanCount ?? 0 },
    now: opts.nowIso,
    incidentOpen: opts.incidentOpen,
  });
  brief.awaitingDecision = awaitingDecisionFrom(governance.items.filter((it) => it.ref.kind !== 'finding' || claimVisible(it.ref.seq)));

  // Feature 20260921-101054 — the room's scope, from the same timeline, so
  // every agent reads the attachments the humans pinned (R8) and whether
  // Beacon is listening; the focus is the caller's, else derived (R14).
  const focus = opts.focus ?? deriveFocus(events);

  return {
    version: opts.version,
    asOfSeq: opts.asOfSeq,
    freshnessMs: opts.freshnessMs,
    incident: opts.incident,
    brief,
    participants: presence,
    attachments: projectAttachments(events),
    listening: projectListening(events),
    ...(opts.instructions ? { instructions: opts.instructions } : {}),
    ...(focus ? { focus } : {}),
  };
}

/**
 * The focus Beacon is working under when the caller passed none: a steer
 * recorded AFTER the last run started (it will apply to the next run), else
 * the last run's own recorded `focus`/`focusedBy` (`agent.run.started`,
 * contracts/events.md). Exported so the server's `startRun` and the frame
 * cannot disagree about which steer is current.
 */
export function deriveFocus(events: readonly FrameEvent[]): FrameFocus | undefined {
  const runSeq = lastRunStartedSeq(events);
  const steer = latestSteer(events, runSeq);
  if (steer) return { focus: steer.focus, by: steer.by };
  if (runSeq < 0) return undefined;
  const run = events.find((e) => e.type === 'agent.run.started' && e.seq === runSeq);
  const p = run?.payload ?? {};
  const focus = p['focus'];
  if (typeof focus !== 'string' || !focus.trim()) return undefined;
  const focusedBy = p['focusedBy'];
  const humanActorId =
    focusedBy && typeof focusedBy === 'object' && typeof (focusedBy as Record<string, unknown>)['humanActorId'] === 'string'
      ? ((focusedBy as Record<string, unknown>)['humanActorId'] as string)
      : undefined;
  if (!humanActorId) return undefined;
  const displayName = (focusedBy as Record<string, unknown>)['displayName'];
  return {
    focus: focus.trim(),
    by: typeof displayName === 'string' && displayName ? { humanActorId, displayName } : { humanActorId },
  };
}
