// proposals.service.ts — the Proposal write surface and its derived verdict
// (Landfall Edge US4, T105/T107/T108/T109/T114/T115; `data-model.md` §6-§8,
// `contracts/control-plane.md` §6, FR-024–FR-031).
//
// ⚠️ IT MIRRORS `vetting/admission.service.ts`'S EVENT-SOURCED WRITE PATTERN AND
// NOT ITS RULE. That service's shape — resolve the acting participant
// server-side, append the attributed event, RE-PROJECT, then append the DERIVED
// transition when the bar is crossed — is what makes a decision auditable
// instead of a side effect. Its quorum is a different rule entirely and is
// deliberately not reused; see `libs/vetting/src/proposals.ts`'s header.
//
// ── THE FOUR THINGS THIS FILE IS RESPONSIBLE FOR ───────────────────────────
//
//   1. FR-026, ENFORCED WHERE IDENTITY IS VERIFIED. A vote calls
//      `ParticipantActorService.assertHumanDecision()` — reused verbatim, never
//      reimplemented. That method's own header records the shipped bug it exists
//      for (#249): an agent holding its human's edge session was voting, and the
//      vote was recorded as its owner's. A client-supplied `kind` must never be
//      trusted, and that is the ONE place it is not.
//   2. FR-025, ENFORCED STRUCTURALLY AND UPSTREAM. An agent's position is a
//      `proposal.signal` — a different event type with a different payload shape
//      — and `tallyHumanVotes` folds `proposal.voted` only. There is no code path
//      that puts an agent position into a tally, so there is no flag to flip.
//   3. THE DENOMINATOR SNAPSHOT (T108). `proposal.decided` carries the numbers
//      that produced it. Required by Principle IV, not optional: FR-030's
//      denominator moves during a vote, so a verdict recorded without it cannot
//      be reproduced later and `buildPostmortem` stops being a pure fold.
//   3b. FR-009's RULESET, ON EVERY PIECE OF FREE TEXT THIS FILE PUTS ON THE
//      TIMELINE. `statement` and `reason` are up to 400 characters somebody
//      typed under pressure, and an append here is broadcast live to the whole
//      room and kept forever. The Edge daemon already redacts them before they
//      touch its spool (`ipc/write-verbs.ts` rule 4); this pass is the one that
//      covers the browser, the chat bridge and any caller that is not Landfall
//      Edge, following `libs/artifacts/src/policy.ts`'s "same policy on both
//      sides, server is the source of truth". `redactDecisionText`'s own header
//      records why it is applied per prose FIELD rather than over the payload.
//   4. FR-031's PROPAGATION, WHICH THIS FILE GETS BY APPENDING AND NOTHING ELSE.
//      Every committed append reaches `RealtimePublisher`, which hands it to
//      `EdgeRoutingService.routeAppended` — so the accepted verdict broadcasts to
//      the room and a rejecting one's derived `line.ruled_out` fires
//      `route.ts`'s `own-line-ruled-out` interrupt rung for exactly the
//      participants holding that line. There is deliberately no second delivery
//      path here: a service that published its own notifications beside the
//      router would be a second answer to "who gets interrupted", and the
//      interrupt budget can only be spent once.
//
// ── AND THE ONE THING IT DELIBERATELY DOES NOT DO ──────────────────────────
//
// ⚠️ NOTHING HERE RESOLVES A PROPOSAL ON A TIMER (T114; `spec.md` FR-030,
// Clarifications 2026-08-31 follow-up). No timeout, no auto-escalation, no
// abstention rule, no participation floor, no incident-commander override, and
// feature 034's freshness/decay machinery is NOT borrowed as a substitute. Five
// joined humans and two votes stays `open` indefinitely, by decision — every
// forcing function writes an incident-state change with no human behind it,
// which is precisely what FR-026 exists to forbid. This class registers no
// scheduler, holds no timer and reads no expiry column, and
// `proposals-no-forcing-function.structural.spec.ts` asserts that as an absence
// rather than trusting this paragraph.
//
// The ONLY exit from `open` other than a majority is `proposal.withdrawn`,
// authorized to the proposal's AUTHOR — matched against the `proposal.opened`
// actor, never a body field.
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { LINE_EVENT_TYPES, heldLines, projectRuledOutLines, type EdgeTimelineEvent } from '@landfall/edge-consolidation';
import {
  PROPOSAL_EVENT_TYPES,
  decideProposal,
  denominatorSnapshotOf,
  humanVoterKeys,
  projectProposals,
  tallyHumanVotes,
  type ActorRef,
  type DenominatorSnapshot,
  type ProposalEntry,
  type ProposalEvent,
  type ProposalVerdict,
} from '@landfall/vetting';

import { IncidentsService } from '../incidents/incidents.service';
import { ParticipantActorService } from '../vetting/participant-actor.service';
import { redactDecisionText } from './capture-redaction';
import { edgeSpan } from './edge-telemetry';
import { JoinedHumansService } from './joined-humans.service';
import { isSameLine, normalizeLineKey } from './line-claims.service';

/** The system actor on the two DERIVED events. Mirrors `admission.service.ts`'s
 * `ADMISSION_ACTOR`: a derived transition is not somebody's action, and
 * attributing it to the last voter would put a decision the room reached in one
 * person's name. */
const PROPOSALS_ACTOR = 'proposals-service';

/** Retry budget for a contended append. Six, the same number
 * `LineClaimsService` and `AdmissionService` use. */
const MAX_ATTEMPTS = 6;

/** One proposal as the panel and the record read it, with its LIVE tally. */
export interface ProposalView {
  proposalId: string;
  statement: string;
  subject: string;
  openedBy: { displayName: string; kind: string };
  openedAtSeq: number;
  state: ProposalEntry['state'];
  /**
   * ⚠️ THE LIVE STANDING, NOT A VERDICT. The panel renders an unresolved
   * proposal as *visibly open with its current tally and its current
   * denominator* ("n of m humans voted") — never as stalled, failed or expired
   * (T114). An indefinitely open proposal is a TRUE fact about the room, and the
   * UI's job is to say so rather than to imply something went wrong.
   */
  tally: DenominatorSnapshot;
  decidedAtSeq?: number;
  /** The snapshot stamped onto `proposal.decided`. Present once decided, and it
   * is what makes the verdict reproducible after the roster moves (T108). */
  decidedSnapshot?: DenominatorSnapshot;
  /** Agent evidence, kept structurally separate from the votes (FR-024/FR-050). */
  signals: Array<{
    displayName: string;
    position: string;
    confidence: number;
    examinedArtifacts: string[];
    reason?: string;
    seq: number;
  }>;
  /** Human votes. Display names, never raw ids. */
  votes: Array<{ displayName: string; kind: string; position: string; reason?: string; castVia?: string; seq: number }>;
}

/** What a vote write reports back. Deliberately NOT the verdict — the verdict
 * arrives through the ordinary timeline/mirror update, so there is exactly one
 * path by which state becomes true. */
export interface VoteOutcome {
  accepted: boolean;
  /** The proposal's state as of this write. A terminal value here means the
   * vote landed on an already-decided or already-withdrawn proposal (T115). */
  proposalState: ProposalEntry['state'];
  /** Present when this write replaced this voter's own earlier position
   * (FR-028: replace, never accumulate). */
  replacedPosition?: 'support' | 'oppose';
  seq: number;
}

@Injectable()
export class ProposalsService {
  private readonly logger = new Logger(ProposalsService.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly joinedHumans: JoinedHumansService,
    private readonly actors: ParticipantActorService,
  ) {}

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  /** Every proposal on this incident, each with its live tally against the
   * CURRENT denominator. */
  async list(slug: string, incidentId: string): Promise<ProposalView[]> {
    const timeline = await this.timeline(slug, incidentId);
    const denominator = await this.denominatorSize(slug, incidentId);
    return projectProposals(timeline).map((entry) => this.toView(entry, denominator));
  }

  private toView(entry: ProposalEntry, denominator: number): ProposalView {
    const decision = decideProposal(tallyHumanVotes(entry), denominator, {
      voterKeys: humanVoterKeys(entry),
    });
    return {
      proposalId: entry.proposalId,
      statement: entry.statement,
      subject: entry.subject,
      openedBy: { displayName: entry.openedBy.displayName, kind: entry.openedBy.kind },
      openedAtSeq: entry.openedAtSeq,
      state: entry.state,
      tally: denominatorSnapshotOf(decision),
      ...(entry.decidedAtSeq !== undefined ? { decidedAtSeq: entry.decidedAtSeq } : {}),
      ...(entry.decidedSnapshot ? { decidedSnapshot: entry.decidedSnapshot } : {}),
      signals: entry.signals.map((s) => ({
        displayName: s.actor.displayName ?? 'Agent',
        position: s.position,
        confidence: s.confidence,
        examinedArtifacts: s.examinedArtifacts,
        ...(s.reason ? { reason: s.reason } : {}),
        seq: s.seq,
      })),
      votes: entry.votes.map((v) => ({
        displayName: v.actor.displayName ?? 'Participant',
        kind: v.actor.kind ?? 'member',
        position: v.position,
        ...(v.reason ? { reason: v.reason } : {}),
        ...(v.castVia ? { castVia: v.castVia } : {}),
        seq: v.seq,
      })),
    };
  }

  // -------------------------------------------------------------------------
  // Writes
  // -------------------------------------------------------------------------

  /**
   * Open a proposal.
   *
   * ⚠️ AN AGENT MAY OPEN ONE. That is deliberate and is not a hole in FR-026:
   * proposing is not deciding. "I think the origin rollback did this, someone
   * decide" is exactly the contribution an agent should be making, and refusing
   * it would push agents toward asserting conclusions in prose instead — which
   * is the failure this whole model exists to replace. What an agent cannot do
   * is VOTE.
   */
  async open(
    slug: string,
    incidentId: string,
    actor: ActorRef,
    input: { statement: string; subject: string },
  ): Promise<{ proposalId: string; seq: number }> {
    // T218 — the normalized SUBJECT is a bounded identifier and rides along as
    // `lineKey`; `input.statement` is the proposal's prose and does not.
    return edgeSpan(
      'edge.proposal.open',
      {
        incidentId,
        humanActorId: actor.humanActorId,
        lineKey: normalizeLineKey(input.subject),
      },
      () => this.openImpl(slug, incidentId, actor, input),
    );
  }

  private async openImpl(
    slug: string,
    incidentId: string,
    actor: ActorRef,
    input: { statement: string; subject: string },
  ): Promise<{ proposalId: string; seq: number }> {
    const subject = normalizeLineKey(input.subject);
    if (!subject) throw new BadRequestException('a proposal needs a subject naming the implicated resource');

    const proposalId = randomUUID();
    const seq = await this.append(
      slug,
      incidentId,
      PROPOSAL_EVENT_TYPES.opened,
      {
        proposalId,
        // FR-009's ruleset, before the words reach the append-only log. The
        // SUBJECT deliberately does not go through it — see
        // `redactDecisionText`'s header on why an identifier the arbitration
        // matches on is left to its `.strict()` pattern instead.
        statement: redactDecisionText('proposal statement', input.statement),
        // NORMALIZED at write time, for the reason `normalizeLineKey`'s header
        // gives: FR-031's targeting matches this against held `lineKey`s, and a
        // subject stored in a second spelling is a rejection that never reaches
        // the person working the line it contradicts.
        subject,
        ...stamp(actor),
      },
      actor,
    );
    return { proposalId, seq };
  }

  /**
   * Record an AGENT SIGNAL — evidence for or against, never a vote.
   *
   * ⚠️ A VERIFIED `agentInstanceId` IS REQUIRED, AND THE REFUSAL IS THE POINT
   * (T116). `participant-actor.service.ts:36-45` records the standing residual
   * of the whole edge surface: an agent that OMITS its instance id is attributed
   * to its owning human. Edge makes that materially worse than it was, because
   * Edge's premise is that agents produce positions CONTINUOUSLY — so this route
   * refuses a caller who does not resolve to `kind: 'agent'` rather than
   * recording their evidence under a human's name. See the class of what remains
   * open in `research.md` R3's open risks; what is closed here is the
   * amplification, which is the half this feature introduced.
   */
  async signal(
    slug: string,
    incidentId: string,
    actor: ActorRef,
    proposalId: string,
    input: { position: 'support' | 'oppose'; confidence: number; examinedArtifacts: string[]; reason?: string },
  ): Promise<{ ok: true; seq: number }> {
    return edgeSpan(
      'edge.proposal.signal',
      { incidentId, humanActorId: actor.humanActorId, agentInstanceId: actor.agentInstanceId },
      () => this.signalImpl(slug, incidentId, actor, proposalId, input),
    );
  }

  private async signalImpl(
    slug: string,
    incidentId: string,
    actor: ActorRef,
    proposalId: string,
    input: { position: 'support' | 'oppose'; confidence: number; examinedArtifacts: string[]; reason?: string },
  ): Promise<{ ok: true; seq: number }> {
    if (actor.kind !== 'agent') {
      throw new ForbiddenException(
        'a signal is an agent’s evidence — a person takes a position by voting, which is a different thing and is recorded as one',
      );
    }
    await this.requireOpen(slug, incidentId, proposalId);

    const seq = await this.append(
      slug,
      incidentId,
      PROPOSAL_EVENT_TYPES.signal,
      {
        proposalId,
        position: input.position,
        confidence: input.confidence,
        examinedArtifacts: input.examinedArtifacts,
        // An agent's prose is redacted on the same terms a human's is: it is the
        // agent's OWN output, produced from tool results on somebody's laptop,
        // which is precisely where a connection string comes from.
        ...(input.reason ? { reason: redactDecisionText('signal reason', input.reason) } : {}),
        ...stamp(actor),
      },
      actor,
    );
    return { ok: true, seq };
  }

  /**
   * Cast a HUMAN VOTE — the only thing that changes incident state (FR-026).
   *
   * ⚠️ A VOTE ON A TERMINAL PROPOSAL IS ACCEPTED INTO THE LOG AND CHANGES
   * NOTHING (T115, spec.md:224's withdraw race). The log is append-only, so the
   * vote is a fact and is kept as one; but a withdrawn or decided proposal has
   * an outcome, and a late vote does not silently reopen it. The voter is TOLD
   * which state it landed on — `VoteOutcome.proposalState` — because a vote that
   * vanished into a decided proposal with a cheerful 202 is the quiet failure
   * FR-012 exists to prevent.
   */
  async vote(
    slug: string,
    incidentId: string,
    actor: ActorRef,
    proposalId: string,
    input: { position: 'support' | 'oppose'; reason?: string },
    castVia: 'panel' | 'web' | 'chat-bridge' = 'web',
  ): Promise<VoteOutcome> {
    return edgeSpan(
      'edge.proposal.vote',
      { incidentId, humanActorId: actor.humanActorId, classification: castVia },
      () => this.voteImpl(slug, incidentId, actor, proposalId, input, castVia),
    );
  }

  private async voteImpl(
    slug: string,
    incidentId: string,
    actor: ActorRef,
    proposalId: string,
    input: { position: 'support' | 'oppose'; reason?: string },
    castVia: 'panel' | 'web' | 'chat-bridge',
  ): Promise<VoteOutcome> {
    // FR-026, at the one place `kind` is trustworthy. Reused verbatim; never
    // reimplemented as an inline `actor.kind === 'agent'` check, because the
    // day that rule changes it must change once.
    this.actors.assertHumanDecision(actor, 'voting on a proposal');

    const before = await this.entry(slug, incidentId, proposalId);
    const priorPosition = lastPositionOf(before, actor);

    const seq = await this.append(
      slug,
      incidentId,
      PROPOSAL_EVENT_TYPES.voted,
      {
        proposalId,
        position: input.position,
        // ⚠️ THE ONE FIELD ON A VOTE THAT IS FREE TEXT, AND THE ONE THIS ROUTE
        // EXISTS TO CARRY. "I checked the replica: postgres://svc:…@db/orders"
        // is exactly how a responder explains a position, and without this the
        // password in it publishes live to everybody in the room.
        ...(input.reason ? { reason: redactDecisionText('vote reason', input.reason) } : {}),
        // ⚠️ ON THE RECORD, NEVER FROM THE REQUEST. The server knows which
        // surface it served; a client could lie about it, and FR-053's
        // one-live-vote-per-human-across-channels rule only holds while this is
        // true rather than asserted.
        castVia,
        ...stamp(actor),
      },
      actor,
    );

    // A terminal proposal is not re-decided; the vote is recorded and reported.
    if (before.state !== 'open') {
      return {
        accepted: true,
        proposalState: before.state,
        ...(priorPosition ? { replacedPosition: priorPosition } : {}),
        seq,
      };
    }

    const state = await this.reconcile(slug, incidentId, proposalId);
    return {
      accepted: true,
      proposalState: state,
      ...(priorPosition ? { replacedPosition: priorPosition } : {}),
      seq,
    };
  }

  /**
   * Withdraw — the ONLY exit from `open` other than a majority (T114).
   *
   * ⚠️ AUTHORIZED TO THE AUTHOR, MATCHED AGAINST THE `proposal.opened` ACTOR AND
   * NEVER AGAINST A BODY FIELD. `WithdrawProposalSchema` is `.strict()` and
   * carries only an idempotency key precisely so a request naming an author is a
   * 400 rather than a request whose authorship claim is quietly ignored.
   */
  async withdraw(
    slug: string,
    incidentId: string,
    actor: ActorRef,
    proposalId: string,
  ): Promise<{ ok: true; state: ProposalEntry['state']; seq: number }> {
    return edgeSpan(
      'edge.proposal.withdraw',
      { incidentId, humanActorId: actor.humanActorId },
      () => this.withdrawImpl(slug, incidentId, actor, proposalId),
    );
  }

  private async withdrawImpl(
    slug: string,
    incidentId: string,
    actor: ActorRef,
    proposalId: string,
  ): Promise<{ ok: true; state: ProposalEntry['state']; seq: number }> {
    const entry = await this.entry(slug, incidentId, proposalId);
    // Idempotent, and idempotent QUIETLY — a retried request is what this looks
    // like, and answering it with an error would make a network blip look like
    // a failure to withdraw.
    if (entry.state !== 'open') {
      return { ok: true, state: entry.state, seq: entry.withdrawnAtSeq ?? entry.decidedAtSeq ?? -1 };
    }
    if (entry.openedBy.humanActorId !== actor.humanActorId) {
      throw new ForbiddenException(
        `only ${entry.openedBy.displayName}, who opened this proposal, can withdraw it — vote against it instead`,
      );
    }

    const seq = await this.append(
      slug,
      incidentId,
      PROPOSAL_EVENT_TYPES.withdrawn,
      { proposalId, ...stamp(actor) },
      actor,
    );
    return { ok: true, state: 'withdrawn', seq };
  }

  // -------------------------------------------------------------------------
  // The derived half
  // -------------------------------------------------------------------------

  /**
   * Re-project after a vote and append the DERIVED `proposal.decided` if the
   * majority has been reached — plus, on a rejection, the derived
   * `line.ruled_out` (T109).
   *
   * ⚠️ RUN ONLY AFTER A VOTE, AND THAT IS WHY IT IS NOT A FORCING FUNCTION. The
   * denominator moves on its own (somebody joins, a heartbeat lease expires), so
   * a proposal can cross the majority line with no vote cast — and this method
   * is deliberately not reachable from that direction. A background sweep that
   * decided proposals when the ROSTER changed would write an incident-state
   * change with nobody having acted, which FR-026 forbids and T114 names
   * explicitly. The consequence, stated so it is not mistaken for a bug: a
   * proposal can be *displayed* as having reached its majority (the live tally
   * in `ProposalView`) and still be `open` until the next vote lands. That is
   * correct — a decision is something people took, not something a denominator
   * did.
   *
   * ⚠️ THE `open` CHECK IS RE-DONE ON EVERY ATTEMPT, AGAINST THE SAME TIMELINE
   * READ THAT PRODUCES `expectedSeq` — `LineClaimsService.ruleOutImpl`'s shape,
   * and for the reason `ProvisionalSweepService.archiveIfUncorroborated` states
   * in its own header: a precondition carried over from a read taken before the
   * loop is a precondition nobody re-checked. Two votes that cross the majority
   * at once put two `reconcile` calls here, and BOTH see `open` if each looks
   * only once. Then the loser of the seq race re-reads, computes a fresh
   * `MAX(seq)+1` past the winner's `proposal.decided`, and appends a SECOND one
   * — a permanent duplicate in an append-only timeline, broadcast twice through
   * `EdgeRoutingService.routeAppended`, which has no dedup of its own. Checking
   * inside the loop closes it completely: a racing writer either takes the seq
   * this attempt wanted (409, re-read, guard bails) or committed before this
   * read (guard bails immediately) — there is no third ordering, because every
   * writer computes its seq as MAX+1 of a COMMITTED timeline.
   *
   * The decision is re-derived from that same fresh read rather than carried
   * forward, so the snapshot on the event T108 requires is the tally that
   * actually produced it, not one a third vote has since moved.
   */
  private async reconcile(slug: string, incidentId: string, proposalId: string): Promise<ProposalEntry['state']> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const timeline = await this.timeline(slug, incidentId);
      const entry = projectProposals(timeline).find((p) => p.proposalId === proposalId);
      // Somebody else's vote already decided it, or the author withdrew it while
      // this was in flight. Report the state that IS on the record — never this
      // call's own recomputed verdict, which is a verdict nothing durable holds.
      if (!entry || entry.state !== 'open') return entry?.state ?? 'open';

      const denominator = await this.denominatorSize(slug, incidentId);
      const decision = decideProposal(tallyHumanVotes(entry), denominator, {
        voterKeys: humanVoterKeys(entry),
      });
      if (decision.verdict === 'pending') return 'open';

      const snapshot = denominatorSnapshotOf(decision);
      try {
        await this.incidents.appendSystemEvent(
          slug,
          incidentId,
          {
            type: PROPOSAL_EVENT_TYPES.decided,
            // From the SAME read the guard above ran against. Computing it from
            // a fresher read would step over a decision that landed in between.
            expectedSeq: nextSeq(timeline),
            payload: {
              proposalId,
              verdict: decision.verdict,
              subject: entry.subject,
              statement: entry.statement,
              // ⚠️ REQUIRED BY PRINCIPLE IV, NOT OPTIONAL (T108). Without it, a
              // record generated later cannot reproduce a verdict whose
              // denominator has since moved, and `buildPostmortem` stops being a
              // pure fold over the timeline.
              snapshot,
              at: new Date().toISOString(),
            },
          },
          PROPOSALS_ACTOR,
        );
      } catch (error) {
        // A concurrent writer took the seq. Re-read: either they decided this
        // same proposal — in which case the guard at the top returns their
        // verdict — or they wrote something unrelated and this retries cleanly.
        if (error instanceof ConflictException) continue;
        throw error;
      }

      if (decision.verdict === 'rejected') {
        await this.ruleOutFromRejection(slug, incidentId, entry, snapshot);
      }

      return decision.verdict as ProposalVerdict as ProposalEntry['state'];
    }

    // Logged, never thrown: the VOTE already landed durably, and failing the
    // caller's request now would tell a human their vote did not count when it
    // did. `open` is the truth — no transition was recorded — and the next vote
    // re-runs this and appends it then.
    this.logger.warn(`could not append the derived verdict on ${incidentId} after retries`);
    return 'open';
  }

  /**
   * A rejected proposal rules its subject line OUT (T109, completing the emitter
   * `line.ruled_out` was introduced for in T083).
   *
   * ⚠️ AND THAT APPEND IS THE WHOLE OF FR-031'S PROPAGATION. `route.ts`'s
   * `own-line-ruled-out` rung fires for exactly the participants whose
   * `heldLineKeys` contains this line, through the router the publisher already
   * calls on every committed append. Nothing here addresses anybody directly —
   * a second delivery path would be a second answer to "who gets interrupted",
   * and FR-020's budget can only be spent once.
   *
   * ⚠️ THE `claimId` IS OPTIONAL HERE AND IS NOT SYNTHESIZED. A rejected
   * proposal can name a line nobody ever claimed, which `RuledOutLine.claimId`
   * already anticipates; inventing a claim so the rule-out has one to point at
   * would put a claim on the permanent record that nobody made.
   *
   * ⚠️ IT DOES NOT RELEASE THE CLAIM. Ruling a line out is a statement about the
   * INVESTIGATION; releasing is a statement about OWNERSHIP. `LineClaimsService`'s
   * header is explicit that a second thing terminating a claim is a stuck-claim
   * bug and a quorum bug at once — the holder is interrupted and decides.
   *
   * ⚠️ AND FIRST-WINS IS RE-CHECKED ON EVERY ATTEMPT, for the reason `reconcile`
   * above records at length. This is the loudest event in the product — it fires
   * `route.ts`'s `own-line-ruled-out` rung — so a duplicate is not a cosmetic
   * blemish on the log: it spends FR-020's interrupt budget twice on the same
   * conclusion. `ruleOutImpl`'s `already` check has always been inside its retry
   * loop; this is the same check in the same place.
   */
  private async ruleOutFromRejection(
    slug: string,
    incidentId: string,
    entry: ProposalEntry,
    snapshot: DenominatorSnapshot,
  ): Promise<void> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const timeline = (await this.timeline(slug, incidentId)) as EdgeTimelineEvent[];
      // First-wins: the room already concluded this line, and a second rule-out
      // would rewrite when it learned that.
      if (projectRuledOutLines(timeline).some((r) => isSameLine(r.lineKey, entry.subject))) {
        return;
      }
      const holder = [...heldLines(timeline).values()].find((c) => isSameLine(c.lineKey, entry.subject));

      try {
        await this.incidents.appendSystemEvent(
          slug,
          incidentId,
          {
            type: LINE_EVENT_TYPES.ruledOut,
            expectedSeq: nextSeq(timeline),
            payload: {
              lineKey: entry.subject,
              ...(holder ? { claimId: holder.claimId } : {}),
              // The WORDS, not the key. `FrameBrief.disproved` exists so a
              // teammate can stop re-deriving what the room settled, and a bare
              // key settles nothing they can check.
              //
              // ⚠️ NOT RE-REDACTED, AND THAT IS THE CORRECT SCOPE RATHER THAN A
              // GAP. `entry.statement` is folded back out of the
              // `proposal.opened` event THIS service wrote, where
              // `redactDecisionText` already ran and refused anything that
              // survived it. Running the ruleset a second time over an already-
              // redacted string would be a second enforcement point on one
              // value, which is exactly the two-implementations-that-agree-today
              // shape `capture-redaction.ts`'s header exists to rule out.
              statement: `The room voted against this: ${entry.statement}`,
              // Distinguishes a vote's conclusion from a person's, which is most
              // of what the post-incident record is for.
              basis: 'proposal-rejected',
              // A display NAME for the room, never a raw id. The "who" here is
              // the vote itself: `humanFor`/`humanAgainst` of the humans who cast
              // it are on the snapshot, and naming one of them would credit a
              // room decision to a person.
              displayName: `${snapshot.humanAgainst} of ${snapshot.joinedHumanCount} investigators`,
              kind: 'system',
              proposalId: entry.proposalId,
              at: new Date().toISOString(),
            },
          },
          PROPOSALS_ACTOR,
        );
        return;
      } catch (error) {
        if (error instanceof ConflictException) continue;
        throw error;
      }
    }

    // Logged, never thrown, for the same reason the verdict's append is: the
    // votes that produced the rejection are durable, and the rejection itself is
    // already on the record. A missing rule-out costs an interrupt, not a fact.
    this.logger.warn(`could not append the derived rule-out on ${incidentId} after retries`);
  }

  // -------------------------------------------------------------------------
  // Plumbing
  // -------------------------------------------------------------------------

  /** FR-030's denominator: humans in the room whose heartbeat lease is LIVE.
   * Read through `JoinedHumansService`, which is the feature's single liveness
   * signal — this service deliberately owns no presence rule of its own. */
  private async denominatorSize(slug: string, incidentId: string): Promise<number> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const roster = await this.joinedHumans.roster(tenantId, incidentId);
    return roster.denominator.length;
  }

  private async entry(slug: string, incidentId: string, proposalId: string): Promise<ProposalEntry> {
    const found = projectProposals(await this.timeline(slug, incidentId)).find((p) => p.proposalId === proposalId);
    if (!found) throw new NotFoundException(`no such proposal on this incident: ${proposalId}`);
    return found;
  }

  private async requireOpen(slug: string, incidentId: string, proposalId: string): Promise<ProposalEntry> {
    const found = await this.entry(slug, incidentId, proposalId);
    if (found.state !== 'open') {
      throw new ConflictException(`that proposal is already ${found.state}`);
    }
    return found;
  }

  private async timeline(slug: string, incidentId: string): Promise<ProposalEvent[]> {
    const events = await this.incidents.getTimeline(slug, incidentId);
    return events.map((e) => ({
      seq: e.seq,
      type: e.type ?? '',
      occurredAt: e.occurredAt,
      payload: (e.payload ?? {}) as Record<string, unknown>,
    }));
  }

  /** Append a participant-attributed event with optimistic-concurrency retry —
   * `AdmissionService.append`'s shape, and `LineClaimsService`'s. */
  private async append(
    slug: string,
    incidentId: string,
    type: string,
    payload: Record<string, unknown>,
    actor: ActorRef,
  ): Promise<number> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const timeline = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = nextSeq(timeline);
      try {
        const event = await this.incidents.appendEvent(
          slug,
          incidentId,
          { type, expectedSeq, payload },
          actor.humanActorId,
        );
        return event.seq ?? expectedSeq;
      } catch (error) {
        if (error instanceof ConflictException) continue;
        throw error;
      }
    }
    throw new ConflictException('could not record the proposal event after retries');
  }

  // ⚠️ THERE IS DELIBERATELY NO SHARED `appendSystem(type, payload)` HELPER.
  // There was one, and it is what made the duplicate-verdict race possible: a
  // helper that only knows a type and a payload cannot re-check the caller's
  // precondition, so its retry re-appended a derived event whose reason for
  // existing had expired one attempt ago. The guard and the append have to see
  // the same timeline read, which means they have to live in the same loop —
  // which is why every retry loop in `LineClaimsService` is written out in full
  // rather than factored behind one.
}

/** The actor fields stamped onto every payload at write time (feature 024), so
 * every downstream reader renders a name without a second lookup and without
 * ever seeing a raw id. */
function stamp(actor: ActorRef): Record<string, unknown> {
  return {
    humanActorId: actor.humanActorId,
    ...(actor.agentInstanceId ? { agentInstanceId: actor.agentInstanceId } : {}),
    displayName: actor.displayName ?? 'Participant',
    kind: actor.kind ?? 'member',
  };
}

/** This voter's most recent position on the proposal, if they had one. Used only
 * to TELL them their vote replaced an earlier one (FR-028) — the replacement
 * itself falls out of `tallyPositions`'s latest-wins map and is not implemented
 * here. */
function lastPositionOf(entry: ProposalEntry, actor: ActorRef): 'support' | 'oppose' | undefined {
  const mine = entry.votes.filter((v) => v.actor.humanActorId === actor.humanActorId);
  return mine.length ? mine[mine.length - 1]!.position : undefined;
}

/** MAX + 1, not `length` — `LineClaimsService`'s `nextSeq`, for the same reason:
 * a `length`-based guess on a filtered read appends into the middle of the
 * stream. */
function nextSeq(timeline: ReadonlyArray<{ seq?: number }>): number {
  return timeline.length ? Math.max(...timeline.map((e) => e.seq ?? 0)) + 1 : 0;
}
