// proposals.ts — the Proposal / Agent Signal / Human Vote model (Landfall Edge
// US4, T102/T103/T104; `data-model.md` §6-§8, FR-024–FR-031).
//
// ── WHY THIS FILE IS IN `libs/vetting` AND NOT IN A LIB OF ITS OWN ──────────
//
// `libs/vetting/src/index.ts:19-24` records the decision verbatim for feature
// 034: a sibling package was rejected because *"two libs guarantee two quorum
// implementations"*, with promotion/quarantine drift named as the top risk. The
// same reasoning applies here and harder — this is a THIRD counting rule in the
// same product, and the thing that keeps three counting rules honest is that
// they sit beside each other and share `voterKey`, `isAgentActor` and
// `tallyPositions`.
//
// ── WHAT IS REUSED, VERBATIM ───────────────────────────────────────────────
//
//   • `voterKey` (`types.ts:587-592`) — one person voting through the panel and
//     through their bridge is ONE voter. Already regression-tested in
//     `test/bridge-quorum.spec.ts`, which is US8 scenario 2 pre-tested.
//   • `isAgentActor` (`types.ts:595`) — the human/agent classification.
//   • `tallyPositions` (`quorum.ts:60-87`) — its latest-wins `active.set(key, p)`
//     map IS FR-028 ("replace, not accumulate") already implemented and tested.
//   • `policy.ts`'s SHAPE — pure, total, never throws, no I/O. Not its rule.
//
// ── WHAT IS **NOT** REUSED, AND WHY — DO NOT UNDO THIS ─────────────────────
//
// `meetsCorroborationQuorum` (`quorum.ts:113-115`) is
// `supporters >= min && humanSupporters >= 1`. **Agents count toward
// `supporters`** there, and `test/quorum.spec.ts:131-133` asserts that as
// DESIRED behaviour ("one human + one agent concur → quarantine"). FR-025
// excludes agent signals from quorum ENTIRELY. Those are different rules, not
// the same rule with a knob: the function's own docstring says the human
// requirement is *"a fixed conjunct here, not a parameter"*, and
// `test/quorum.spec.ts:110-113` tests for the ABSENCE of an argument that could
// disable it. Adding one would recreate exactly the two-agent-alone-guards drift
// `quorum.ts`'s header says the module was extracted to prevent.
//
// `decideAdmission` is not reused either: it counts agent corroborations into
// `effectiveCorroborators` (`admission.ts:127-139,182`) against fixed per-class
// bars, not a moving majority.
//
// ⚠️ AND A PROPOSAL IS **NOT** A `Claim` VARIANT, FOR A REASON THAT WOULD BE
// SILENT AND CATASTROPHIC: `claims.ts`'s `!gateEnabled` branch admits every
// claim UNCONDITIONALLY, and the EFFECTIVE gate is the product flag AND the
// per-organization mode — so any org running Report-only or Off takes that
// branch. A Proposal modelled as a claim class would therefore auto-accept every
// proposal for those orgs, with nobody having voted — the precise inversion of
// FR-026.
//
// CORRECTED 2026-09-05: this used to justify itself with "`ADMISSION_GATE_ENABLED`
// is `false` in every environment today (`.env.example:85`)". That is no longer
// true — the schema default is `'true'` since PR #2156 and `.env.example` sets it
// to `true`. The conclusion is unchanged and the separation still matters: it now
// rests on the per-org mode rather than on a universally-off flag.
//
// ── THE THREE-VALUED VERDICT ───────────────────────────────────────────────
//
// `meetsCorroborationQuorum` returns a boolean about one direction and
// `decideQuarantine` returns `{quarantine, trigger?}`. Neither can express
// REJECTED, and FR-031 needs rejection as a FIRST-CLASS outcome: a rejecting
// verdict is what emits `line.ruled_out` and interrupts whoever is working the
// contradicted line. Simple majority is genuinely three-valued.
//
// ⚠️ `pending` IS A RESTING STATE, NOT A STALLED ONE (T114; `spec.md` FR-030,
// Clarifications 2026-08-31 follow-up). Five joined humans and two votes stays
// `pending` INDEFINITELY, by decision: no timeout, no auto-escalation, no
// abstention rule, no participation floor, no override role, and feature 034's
// freshness/decay machinery is deliberately NOT borrowed as a substitute. Every
// one of those would write an incident-state change with no human behind it,
// which is the thing FR-026 exists to forbid. Nothing in this file takes a
// clock, and that is not an omission — it is the requirement. The only exit from
// `pending` other than a majority is a withdrawal by the proposal's author.
import { humanOppose, humanSupport, tallyPositions, type ActorPosition, type ActorTally } from './quorum';
import { isAgentActor, voterKey, type ActorRef } from './types';

/**
 * The `proposal.*` event family. One declaration, so core-api's appends, the
 * Edge mirror's fold and the post-incident record cannot drift by a string
 * literal — the same discipline `LINE_EVENT_TYPES` already applies.
 *
 * ⚠️ `signal` IS ITS OWN TYPE AND IS NEVER `claim.corroborated` (`data-model.md`
 * §7, FR-024). `positionEvent` (`events.ts:200-211`) emits the SAME event type
 * for humans and agents, discriminated only by `actor.kind` — a discriminator is
 * a field, and a field can be set. Separate types are what make FR-050's
 * "separate their votes from agent evidence" a property of the log rather than
 * of a rendering decision taken later.
 */
export const PROPOSAL_EVENT_TYPES = {
  opened: 'proposal.opened',
  withdrawn: 'proposal.withdrawn',
  /** AGENT-attributed evidence. Never reaches the tally — see {@link decideProposal}. */
  signal: 'proposal.signal',
  /** HUMAN-attributed. The only thing that changes incident state (FR-026). */
  voted: 'proposal.voted',
  /** DERIVED, and carries the denominator snapshot that produced it (T108). */
  decided: 'proposal.decided',
} as const;

export type ProposalEventType = (typeof PROPOSAL_EVENT_TYPES)[keyof typeof PROPOSAL_EVENT_TYPES];

/** A support/oppose position. Shared by votes and signals so the record can put
 * them side by side — the only thing they share. */
export type ProposalPosition = 'support' | 'oppose';

/** The three-valued verdict. See this file's header on why `pending` exists and
 * why nothing resolves it on a timer. */
export type ProposalVerdict = 'accepted' | 'rejected' | 'pending';

/** The lifecycle state of a proposal, as projected. */
export type ProposalState = 'open' | 'accepted' | 'rejected' | 'withdrawn';

/** One human vote on a proposal. */
export interface HumanVoteRecord {
  seq: number;
  actor: ActorRef;
  position: ProposalPosition;
  reason?: string;
  at?: string;
  /** Which surface it arrived through. On the RECORD, never on the request —
   * the server knows which one it served and a client could lie about it, and
   * FR-053's one-live-vote-per-human-across-channels rule depends on it being
   * true. */
  castVia?: string;
}

/** One agent signal on a proposal — EVIDENCE, structurally outside the tally. */
export interface AgentSignalRecord {
  seq: number;
  actor: ActorRef;
  position: ProposalPosition;
  confidence: number;
  examinedArtifacts: string[];
  reason?: string;
  at?: string;
}

/** One proposal, folded. */
export interface ProposalEntry {
  proposalId: string;
  statement: string;
  /** The implicated resource, as a `lineKey`. FR-031's targeting matches a
   * contradicted line against this. */
  subject: string;
  openedBy: { humanActorId: string; displayName: string; kind: string };
  openedAtSeq: number;
  state: ProposalState;
  /** HUMAN votes only. An agent's position is in {@link signals}. */
  votes: HumanVoteRecord[];
  /** AGENT signals only. Never counted; see {@link decideProposal}. */
  signals: AgentSignalRecord[];
  decidedAtSeq?: number;
  /** The snapshot materialized with the recorded verdict (T108). Present once
   * `proposal.decided` has landed. */
  decidedSnapshot?: DenominatorSnapshot;
  withdrawnAtSeq?: number;
}

/**
 * The denominator snapshot carried on `proposal.decided`.
 *
 * ⚠️ REQUIRED BY PRINCIPLE IV, NOT OPTIONAL. FR-030's denominator is
 * "currently-joined humans", and it MOVES during a vote: a proposal can go from
 * majority-reached back to `pending` because somebody's heartbeat lease expired,
 * with no vote cast. A verdict recorded without the denominator that produced it
 * cannot be reproduced afterwards, and `buildPostmortem` stops being a pure fold
 * over the timeline the moment it would have to consult a live roster to explain
 * a decision it is rendering.
 *
 * Follows feature 034's `outcomeSnapshot` precedent (`types.ts:464`).
 */
export interface DenominatorSnapshot {
  joinedHumanCount: number;
  required: number;
  humanFor: number;
  humanAgainst: number;
  /** `voterKey(actor)` outputs — `human:<id>` — never raw subjects assembled
   * here. Sorted, so a replay compares equal. */
  voterKeys: string[];
}

/** What {@link decideProposal} answers. */
export interface ProposalDecision {
  verdict: ProposalVerdict;
  humanFor: number;
  humanAgainst: number;
  /** The strict majority of the denominator this decision was taken against. */
  required: number;
  /** The denominator itself, carried out so a caller materializing
   * `proposal.decided` does not recompute it and get a different number. */
  joinedHumanCount: number;
  /** The voter keys behind the tally, carried through from `opts` so the
   * snapshot is built from the same decision rather than reassembled beside it.
   * Empty when the caller supplied none. */
  voterKeys: string[];
}

export interface DecideProposalOptions {
  /** The voter keys behind the tally. Supplied by the caller because this
   * function is deliberately given a TALLY — already collapsed by `voterKey` —
   * rather than the raw positions, and the snapshot needs the keys back. */
  voterKeys?: readonly string[];
}

/**
 * FR-030's simple majority OF CURRENTLY-JOINED HUMANS, in one place.
 *
 * `Math.floor(n / 2) + 1` — a STRICT majority, so 5 joined humans need 3 and 4
 * joined humans also need 3. There is deliberately no tie, because a tie would
 * need a tiebreak rule and every tiebreak rule is a forcing function (T114).
 *
 * Exported so `JoinedHumansService` delegates to it rather than carrying a
 * second copy: two expressions of "what counts as a majority" is exactly the
 * drift this module's neighbours were extracted to prevent.
 */
export function requiredForMajority(denominatorSize: number): number {
  if (!Number.isFinite(denominatorSize) || denominatorSize <= 0) return 0;
  return Math.floor(denominatorSize / 2) + 1;
}

/**
 * Decide a proposal. PURE, TOTAL, NEVER THROWS — `policy.ts`'s shape.
 *
 * ⚠️ AGENT POSITIONS DO NOT REACH THIS FUNCTION, AND IF ONE DID IT WOULD STILL
 * NOT COUNT. Both halves are deliberate and neither is a flag:
 *
 *   1. STRUCTURAL, UPSTREAM — {@link projectProposals} builds the tally from
 *      `proposal.voted` events ONLY. An agent signal is a different event type
 *      with a different record shape (`AgentSignalRecord` has `confidence` and
 *      `examinedArtifacts` and no path to a tally at all), so there is no code
 *      path that puts one into `tallyPositions`.
 *   2. STRUCTURAL, HERE — the counts read `byKind.member + byKind.guest` and
 *      `byKindOppose.member + byKindOppose.guest`. `byKind.agent` is never
 *      added to anything. A tally that somehow arrived carrying fifty agent
 *      supporters decides exactly as one carrying none.
 *
 * The second is not redundancy for its own sake: FR-025's failure mode is SILENT
 * — a proposal simply reaches quorum sooner than it should, in a room where
 * people are deciding under pressure — so the exclusion is worth being true in
 * two independent places rather than at one seam somebody can refactor through.
 *
 * `joinedHumanCount` is the DENOMINATOR (humans whose presence heartbeat lease
 * is live), not the number who voted. A denominator of zero yields `pending`:
 * with nobody in the room there is no majority to reach, and answering
 * `accepted` because `0 >= 0` would accept every proposal in an empty room.
 */
export function decideProposal(
  tally: ActorTally,
  joinedHumanCount: number,
  opts?: DecideProposalOptions,
): ProposalDecision {
  const humanFor = humanSupport(tally);
  const humanAgainst = humanOppose(tally);
  const denominator = Number.isFinite(joinedHumanCount) && joinedHumanCount > 0 ? Math.floor(joinedHumanCount) : 0;
  const required = requiredForMajority(denominator);

  const verdict: ProposalVerdict =
    required <= 0
      ? 'pending'
      : humanFor >= required
        ? 'accepted'
        : humanAgainst >= required
          ? 'rejected'
          : 'pending';

  return {
    verdict,
    humanFor,
    humanAgainst,
    required,
    joinedHumanCount: denominator,
    voterKeys: [...new Set(opts?.voterKeys ?? [])].sort(),
  };
}

/**
 * The snapshot to materialize onto `proposal.decided`, built from the same
 * decision that produced the verdict rather than recomputed beside it.
 */
export function denominatorSnapshotOf(decision: ProposalDecision): DenominatorSnapshot {
  return {
    joinedHumanCount: decision.joinedHumanCount,
    required: decision.required,
    humanFor: decision.humanFor,
    humanAgainst: decision.humanAgainst,
    voterKeys: [...decision.voterKeys],
  };
}

/**
 * Reproduce a recorded verdict from its own snapshot.
 *
 * This is what makes a decision auditable after the fact (Principle IV): the
 * post-incident record does not ask the live roster what the majority was, it
 * re-runs the same arithmetic against the numbers stamped on the event. If this
 * ever disagrees with `snapshot.verdict`, the record has been rewritten — which
 * is a finding, not a rounding difference.
 */
export function verdictFromSnapshot(snapshot: DenominatorSnapshot): ProposalVerdict {
  const required = snapshot.required > 0 ? snapshot.required : requiredForMajority(snapshot.joinedHumanCount);
  if (required <= 0) return 'pending';
  if (snapshot.humanFor >= required) return 'accepted';
  if (snapshot.humanAgainst >= required) return 'rejected';
  return 'pending';
}

// ---------------------------------------------------------------------------
// The projection
// ---------------------------------------------------------------------------

/** The minimal event shape this fold reads. Structurally compatible with
 * `VettingEvent` and with `EdgeTimelineEvent`, so core-api and the Edge mirror
 * feed the same function without either converting for the other. */
export interface ProposalEvent {
  seq?: number;
  type: string;
  occurredAt?: string;
  payload?: Record<string, unknown>;
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value ? value : fallback;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Rebuild the `ActorRef` a payload was stamped with at write time. `kind` and
 * `displayName` are resolved SERVER-SIDE on the write path and stamped onto the
 * payload precisely so no reader has to look one up, and so no reader has to
 * trust a client's claim about itself. */
function actorOf(payload: Record<string, unknown>): ActorRef {
  return {
    humanActorId: str(payload.humanActorId),
    agentInstanceId: str(payload.agentInstanceId),
    displayName: str(payload.displayName, 'Participant'),
    kind: (payload.kind as ActorRef['kind']) ?? 'member',
  };
}

function positionOf(payload: Record<string, unknown>): ProposalPosition {
  return payload.position === 'oppose' ? 'oppose' : 'support';
}

/**
 * Fold a timeline into every proposal it contains.
 *
 * ⚠️ ORDERED BY `seq`, NEVER BY `occurredAt` (Appendix A7). A vote and a
 * withdrawal in the same second is exactly the race `spec.md`:224 names, and
 * wall clocks on six laptops and one control plane do not agree.
 *
 * ⚠️ A VOTE ON A TERMINAL PROPOSAL IS RECORDED AND DOES NOT MOVE IT (T115). The
 * log is append-only, so the vote is a fact and is kept as one; but a
 * `withdrawn`/`accepted`/`rejected` proposal has a decided outcome and a late
 * vote does not silently re-open it. The voter is told which state their vote
 * landed on — that is what `VoteOutcome.proposalState` on the write path is for.
 *
 * ⚠️ AN EVENT FOR A PROPOSAL THIS FOLD HAS NOT SEEN IS IGNORED, never
 * synthesized. Inventing an `open` proposal so a stray vote has something to
 * attach to would put a decision on the permanent record that nobody opened.
 */
export function projectProposals(events: readonly ProposalEvent[]): ProposalEntry[] {
  const byId = new Map<string, ProposalEntry>();

  const ordered = [...(events ?? [])]
    .filter((e) => typeof e?.type === 'string' && e.type.startsWith('proposal.'))
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));

  for (const event of ordered) {
    const p = event.payload ?? {};
    const proposalId = str(p.proposalId);
    if (!proposalId) continue;
    const seq = typeof event.seq === 'number' ? event.seq : -1;

    if (event.type === PROPOSAL_EVENT_TYPES.opened) {
      // First open wins. A duplicate `proposal.opened` for one id is a retry the
      // idempotency key should already have collapsed; taking the first keeps
      // the fold deterministic if one ever gets through.
      if (byId.has(proposalId)) continue;
      const actor = actorOf(p);
      byId.set(proposalId, {
        proposalId,
        statement: str(p.statement),
        subject: str(p.subject),
        openedBy: {
          humanActorId: actor.humanActorId,
          displayName: actor.displayName ?? 'Participant',
          kind: actor.kind ?? 'member',
        },
        openedAtSeq: seq,
        state: 'open',
        votes: [],
        signals: [],
      });
      continue;
    }

    const entry = byId.get(proposalId);
    if (!entry) continue;

    switch (event.type) {
      case PROPOSAL_EVENT_TYPES.voted: {
        entry.votes.push({
          seq,
          actor: actorOf(p),
          position: positionOf(p),
          ...(str(p.reason) ? { reason: str(p.reason) } : {}),
          ...(str(p.at) ? { at: str(p.at) } : {}),
          ...(str(p.castVia) ? { castVia: str(p.castVia) } : {}),
        });
        break;
      }
      case PROPOSAL_EVENT_TYPES.signal: {
        entry.signals.push({
          seq,
          actor: actorOf(p),
          position: positionOf(p),
          confidence: num(p.confidence),
          examinedArtifacts: Array.isArray(p.examinedArtifacts)
            ? (p.examinedArtifacts as unknown[]).filter((a): a is string => typeof a === 'string')
            : [],
          ...(str(p.reason) ? { reason: str(p.reason) } : {}),
          ...(str(p.at) ? { at: str(p.at) } : {}),
        });
        break;
      }
      case PROPOSAL_EVENT_TYPES.withdrawn: {
        // Terminal states do not re-enter. A withdrawal after a decision is a
        // late duplicate, not a reversal.
        if (entry.state !== 'open') break;
        entry.state = 'withdrawn';
        entry.withdrawnAtSeq = seq;
        break;
      }
      case PROPOSAL_EVENT_TYPES.decided: {
        if (entry.state !== 'open') break;
        const verdict = str(p.verdict);
        if (verdict !== 'accepted' && verdict !== 'rejected') break;
        entry.state = verdict;
        entry.decidedAtSeq = seq;
        const snapshot = p.snapshot as Record<string, unknown> | undefined;
        if (snapshot && typeof snapshot === 'object') {
          entry.decidedSnapshot = {
            joinedHumanCount: num(snapshot.joinedHumanCount),
            required: num(snapshot.required),
            humanFor: num(snapshot.humanFor),
            humanAgainst: num(snapshot.humanAgainst),
            voterKeys: Array.isArray(snapshot.voterKeys)
              ? (snapshot.voterKeys as unknown[]).filter((k): k is string => typeof k === 'string')
              : [],
          };
        }
        break;
      }
      default:
        break;
    }
  }

  return [...byId.values()].sort((a, b) => a.openedAtSeq - b.openedAtSeq);
}

/**
 * The tally for one proposal, built from HUMAN VOTES ONLY.
 *
 * ⚠️ THIS IS WHERE FR-025 IS ENFORCED STRUCTURALLY. `entry.signals` is not read
 * here and there is no argument that would make it read. An agent that wanted
 * its position counted would have to get a `proposal.voted` event written under
 * an actor whose `kind` is not `agent` — which is the one thing
 * `ParticipantActorService.assertHumanDecision` refuses on the write path, and
 * the reason FR-026's enforcement lives there rather than in a check here.
 *
 * A defensive filter is applied anyway (`isAgentActor`), for the same reason
 * {@link decideProposal} ignores `byKind.agent`: the failure is silent, so it is
 * worth being wrong-proof in two places rather than one.
 */
export function tallyHumanVotes(entry: ProposalEntry): ActorTally {
  return tallyPositions(humanVotePositions(entry));
}

/** The voter keys behind {@link tallyHumanVotes}, for the snapshot. */
export function humanVoterKeys(entry: ProposalEntry): string[] {
  return [...new Set(humanVotePositions(entry).map((p) => voterKey(p.actor)))].sort();
}

function humanVotePositions(entry: ProposalEntry): ActorPosition[] {
  return entry.votes
    .filter((v) => !isAgentActor(v.actor))
    .map((v) => ({ actor: v.actor, support: v.position === 'support' }));
}
