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
// 2026-09-29: the room's ❌ reaction (`chat.reaction` kind `ruled_out`) is the
// same fact from a row in the conversation, and folds into `disproved` too
// (`room-decisions.ts`).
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
import { buildCatchUp } from './catch-up';
import {
  leadTextOf,
  projectReactionRuledOut,
  resolutionOf,
  RULE_OUT_TARGET_TYPES,
  type ReactionRuledOut,
} from './room-decisions';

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

  // 2026-09-29: the rows people hold as ruled out with the ❌ reaction, keyed
  // by the row. Only a lead (a chat row, a finding, a hypothesis, a claim) and
  // never a quarantined one, whose words are hidden from everybody.
  const rowBySeq = new Map<number, FrameEvent>();
  for (const e of events) if (typeof e.seq === 'number') rowBySeq.set(e.seq, e);
  const ruledOutRows = new Map<number, ReactionRuledOut>();
  for (const r of projectReactionRuledOut(events)) {
    const row = rowBySeq.get(r.targetSeq);
    if (!row || !RULE_OUT_TARGET_TYPES.has(row.type) || quarantinedSeqs.has(r.targetSeq)) continue;
    ruledOutRows.set(r.targetSeq, r);
  }
  // A claim IS the ruled-out lead when its own row was ruled out, or the
  // finding/hypothesis row it was staged from was (the row the room reads it
  // on: warroom-ui folds a claim onto its source row, and that row's chip
  // then says "ruled out").
  const ruledOutClaim = (seq: number, source: Claim | undefined): ReactionRuledOut | undefined => {
    const own = ruledOutRows.get(seq);
    if (own) return own;
    for (const ref of source?.provenance ?? []) {
      if ((ref.sourceType !== 'finding' && ref.sourceType !== 'hypothesis') || typeof ref.sourceSeq !== 'number') continue;
      const cited = ruledOutRows.get(ref.sourceSeq);
      if (cited) return cited;
    }
    return undefined;
  };
  const listedRows = new Set<number>();
  const reactionDisproved: FrameBriefItem[] = [];

  const brief: FrameBrief = { established: [], workingTheory: [], disproved: [], open: [], awaitingDecision: [] };
  for (const claim of classified) {
    if (!claimVisible(claim.seq)) continue;
    const source = claimBySeq.get(claim.seq);
    // 2026-09-28: a withdrawn claim is retracted, not open. Its content is
    // already hidden (hide-not-delete), so listing it only showed agents an
    // "Open" line with blank text (observed live in room 160).
    if (source?.state === 'withdrawn') continue;
    // 2026-09-29: a lead a person ruled out is not a working theory any more,
    // and not established either while their ❌ stands: the room reads it as
    // ruled out, and one lead sits in one place. It moves to `disproved`,
    // under the claim's own statement (never the source row's, which this
    // viewer may not be allowed to read), naming who ruled it out.
    const ruled = ruledOutClaim(claim.seq, source);
    if (ruled) {
      listedRows.add(ruled.targetSeq);
      reactionDisproved.push({ seq: claim.seq, statement: claim.statement, by: ruled.by.join(', '), basis: 'ruled-out-reaction' });
      continue;
    }
    const byName = authorDisplayName(source?.author);
    if (claim.confidence === 'established') brief.established.push(briefItemFor(claim, byName, source));
    else brief.workingTheory.push(briefItemFor(claim, byName, source));
  }

  // T083 — what the room has actively DISPROVEN. Folded from `line.ruled_out`
  // and (since 2026-09-29) a person's ❌ below, and from nothing else: a claim
  // that failed to reach admission is merely uncorroborated (it is already a
  // `workingTheory` above), and a WITHDRAWN claim is its author changing their
  // mind. Neither is the room saying "we checked, it is not this", which is the
  // only thing a reader may safely stop re-deriving.
  for (const ruledOut of projectRuledOutLines(events as unknown as EdgeTimelineEvent[])) {
    brief.disproved.push({
      seq: ruledOut.seq,
      statement: ruledOut.statement,
      by: ruledOut.by,
      basis: `ruled-out-${ruledOut.basis}`,
    });
  }

  // 2026-09-29 — and what a person ruled out with ❌ (`chat.reaction` kind
  // `ruled_out`), the same fact reached from a row in the conversation. Humans
  // only (`ruledOutReactionOf`); a ❌ taken back reopens the lead. Claims were
  // placed above; what remains is a ruled-out row no visible claim stands on,
  // listed under its own words when this viewer may read them:
  //   • a claim's own row that was not listed above is hidden, withdrawn or
  //     quarantined for this viewer, so it is not listed here either;
  //   • for an agent read with the gate on, a `gated` edge row (or a row that
  //     follows one through `gatedSourceSeq`) is readable by its own author's
  //     agents and otherwise only through a claim that entered, i.e. only via
  //     the loop above: `admittedOnly`'s rule, failing closed when there is no
  //     such claim;
  //   • every other row is readable, including the source row of a withdrawn
  //     claim. Withdrawing hides the CLAIM (hide-not-delete); the row it cited
  //     stays in the room and in get_updates, and only a gated row's
  //     visibility follows its claim, which the rule above already covers.
  //     (Until 2026-09-29 a withdrawn claim hid every row it cited here, so an
  //     unrelated withdrawal erased a person's ❌ on a Beacon hypothesis from
  //     the brief while get_updates still said it.)
  const gateHidesGated = narrowed && opts.gate.gateEnabled;
  const gatedOwner = (row: FrameEvent): string | undefined => {
    const p = row.payload ?? {};
    const via = p['gatedSourceSeq'];
    const source = typeof via === 'number' ? rowBySeq.get(via)?.payload : undefined;
    const owner = (source?.['gated'] === true ? source : p)['humanActorId'];
    return typeof owner === 'string' && owner ? owner : undefined;
  };
  for (const [targetSeq, ruled] of ruledOutRows) {
    if (listedRows.has(targetSeq)) continue;
    const row = rowBySeq.get(targetSeq)!;
    if (row.type === 'claim.staged') continue;
    const p = row.payload ?? {};
    const gated = p['gated'] === true || typeof p['gatedSourceSeq'] === 'number';
    if (gateHidesGated && gated && (!viewer?.humanActorId || gatedOwner(row) !== viewer.humanActorId)) continue;
    const statement = leadTextOf(row);
    if (!statement) continue;
    reactionDisproved.push({ seq: targetSeq, statement, by: ruled.by.join(', '), basis: 'ruled-out-reaction' });
  }
  brief.disproved.push(...reactionDisproved.sort((a, b) => a.seq - b.seq));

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

  // 2026-09-29: how the incident ended, in the words of the person who
  // resolved it. `projectState` (the caller's summary) carries the status but
  // not the note, so it is folded here from the same timeline; absent unless
  // the latest status change is a resolution.
  const resolution = resolutionOf(events);
  const incident: FrameIncidentSummary = resolution
    ? {
        ...opts.incident,
        ...(resolution.note ? { resolutionNote: resolution.note } : {}),
        ...(resolution.by ? { resolvedBy: resolution.by } : {}),
      }
    : opts.incident;

  // Handoff brief (R8): the late-join catch-up rides the agent's brief,
  // folded from the sections above. Room audience, compact items, no pages
  // (join states are not in the frame) and no label (the frame has no
  // organization name or number). Built last so it never folds itself.
  brief.catchUp = buildCatchUp(brief, {
    audience: 'room',
    compact: true,
    title: opts.incident.title,
    asOf: newestOccurredAt(events) ?? opts.nowIso,
    asOfSeq: opts.asOfSeq,
  });

  return {
    version: opts.version,
    asOfSeq: opts.asOfSeq,
    freshnessMs: opts.freshnessMs,
    incident,
    brief,
    participants: presence,
    attachments: projectAttachments(events),
    listening: projectListening(events),
    ...(opts.instructions ? { instructions: opts.instructions } : {}),
    ...(focus ? { focus } : {}),
  };
}

/** The `occurredAt` of the highest-seq event that carries one: the newest
 * moment the frame reflects, read from the events rather than a clock. */
function newestOccurredAt(events: readonly FrameEvent[]): string | undefined {
  let best: FrameEvent | undefined;
  for (const e of events) {
    if (!e.occurredAt || typeof e.seq !== 'number') continue;
    if (!best || e.seq > (best.seq as number)) best = e;
  }
  return best?.occurredAt;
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
