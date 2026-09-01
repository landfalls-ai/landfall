// decisions.ts — the post-incident record's `decisions` section (Landfall Edge
// T181; US7 AS1/AS2, FR-050).
//
// FR-050 in one sentence: *"the record MUST name the humans responsible for each
// decision and separate their votes from agent evidence."* Both halves are
// STRUCTURAL here, not presentational — `humanVotes` and `agentSignals` are two
// fields with two different record shapes, so a renderer cannot accidentally
// merge them and a reader cannot mistake one for the other.
//
// ⚠️ WHY THE BUILDER IS IN `libs/vetting` AND ONLY FOLDED BY `postmortem.ts`.
// `appendix.ts` is the canonical example and `postmortem.ts:244-248` states the
// rule: the domain projection AND its section builder live in the lib that owns
// the domain; the record imports the builder and folds one optional section.
// `proposals.ts` — the Proposal/Vote/Signal model — is in this package, so this
// is where its close-out view belongs. A second fold inside scribe would be a
// second answer to "what did the room decide", and `quorum.ts`'s header records
// what happened last time this codebase had two answers to a counting question.
//
// ⚠️ THIS BUILDER COUNTS NOTHING. It reports what `decideProposal` already
// decided, replayed from the snapshot stamped on `proposal.decided`
// (`verdictFromSnapshot`). That is deliberate: a record that recomputed a
// verdict at render time would consult a DIFFERENT denominator from the one the
// room acted on — FR-030's denominator moves with presence — and would print a
// verdict nobody reached, deterministically, with the determinism test still
// passing because both runs would agree with each other and disagree with
// history (T108's hazard, stated there in those terms).
//
// ⚠️ A VOTE CAST BY AN AGENT ACTOR IS EXCLUDED AND *COUNTED*, NEVER SILENTLY
// DROPPED. `tallyHumanVotes` already filters it defensively out of the tally;
// dropping it from the RECORD too would make an FR-025 violation invisible in
// exactly the artifact somebody reads to find one. It appears as
// `excludedNonHumanVotes`, which is 0 on every healthy incident and is a finding
// when it is not.
//
// ⚠️ DISPLAY NAMES, NEVER RAW IDS — `appendix.ts:28`'s rule, asserted for that
// section by `decay-appendix.spec.ts`'s "never surfaces a raw id" scan. The same
// scan is applied to this section, which is why `voterKey` outputs (`human:<id>`)
// stay in the snapshot the server stamped and are not re-emitted per voter here.

import {
  verdictFromSnapshot,
  type DenominatorSnapshot,
  type ProposalEntry,
  type ProposalPosition,
  type ProposalVerdict,
} from './proposals';
import { isAgentActor, type ActorRef, type ParticipantKind } from './types';

/** One HUMAN vote on the permanent record. Names the person (FR-050). */
export interface DecisionVoteRecord {
  seq: number;
  /** DISPLAY NAME. Never a raw actor id. */
  voter: string;
  /** `member` or `guest` — an agent can never appear here (see the header). */
  voterKind: ParticipantKind;
  position: ProposalPosition;
  reason?: string;
  at?: string;
  /** Which surface the vote arrived through (panel, bridge, chat). Recorded
   * because FR-053's one-live-vote-per-human-across-channels rule is only
   * auditable if the record says where each vote came from. */
  castVia?: string;
}

/** One AGENT signal on the permanent record — EVIDENCE, never a vote. */
export interface DecisionSignalRecord {
  seq: number;
  /** DISPLAY NAME of the agent (its label), never a raw instance id. */
  agent: string;
  position: ProposalPosition;
  confidence: number;
  /** What the agent actually looked at. This is the "links to the evidence
   * available at the time" half of US7's Independent Test. */
  examinedArtifacts: string[];
  reason?: string;
  at?: string;
}

/** One proposal and how the room decided it. */
export interface DecisionEntry {
  proposalId: string;
  statement: string;
  /** The implicated resource, as a `lineKey`. */
  subject: string;
  /** DISPLAY NAME of whoever opened it. */
  openedBy: string;
  openedByKind: string;
  openedAtSeq: number;
  /** `open` | `accepted` | `rejected` | `withdrawn`, as projected. */
  state: ProposalEntry['state'];
  /** The three-valued verdict. `pending` for an open proposal — a resting state,
   * not a stalled one (`proposals.ts`'s header; T114). */
  verdict: ProposalVerdict;
  decidedAtSeq?: number;
  withdrawnAtSeq?: number;
  /** THE HUMANS WHO DECIDED (FR-050). */
  humanVotes: DecisionVoteRecord[];
  /** AGENT-SUPPLIED EVIDENCE, structurally apart from the votes (FR-050). */
  agentSignals: DecisionSignalRecord[];
  /** The denominator the recorded verdict was taken against (T108). Present once
   * `proposal.decided` has landed. */
  snapshot?: DenominatorSnapshot;
  /**
   * The verdict re-derived from `snapshot` alone.
   *
   * ⚠️ IT EXISTS TO DISAGREE. `verdictFromSnapshot`'s own docstring: if the
   * replay disagrees with the recorded verdict, *"the record has been rewritten —
   * which is a finding, not a rounding difference"*. Absent when there is no
   * snapshot to replay from.
   */
  verdictReproduced?: ProposalVerdict;
  /** `false` iff a snapshot exists and its replay disagrees with `verdict`. */
  snapshotConsistent?: boolean;
  /** Votes cast under an AGENT actor, excluded from `humanVotes`. Zero on a
   * healthy incident; nonzero is a finding, and is surfaced rather than dropped. */
  excludedNonHumanVotes: number;
}

/** The `decisions` section folded into the post-incident record. */
export interface DecisionsSection {
  entries: DecisionEntry[];
  /** States "No proposals were opened." when `entries` is empty — the same
   * explicit-note discipline FR-016/FR-035 already require of the two shipped
   * sections, rather than a bare `[]` a reader has to interpret. */
  note?: string;
}

const EMPTY_NOTE = 'No proposals were opened.';

function displayNameOf(actor: ActorRef): string {
  return actor.displayName || 'Participant';
}

function humanKindOf(actor: ActorRef): ParticipantKind {
  return actor.kind === 'guest' ? 'guest' : 'member';
}

function verdictOf(entry: ProposalEntry): ProposalVerdict {
  if (entry.state === 'accepted') return 'accepted';
  if (entry.state === 'rejected') return 'rejected';
  // A withdrawn proposal never reached a verdict, and reporting it as `rejected`
  // would put a rejection on the record that nobody voted for.
  return 'pending';
}

/**
 * Build the `decisions` section from projected proposals. PURE AND TOTAL — no
 * input throws, and the same proposals always produce the same section.
 *
 * Takes the PROJECTION rather than raw events, exactly as
 * `buildConsideredNotAdmitted` takes a `ClaimsProjection`: `projectProposals` is
 * the single fold of the `proposal.*` family, and a builder that re-folded the
 * timeline itself would be the second one.
 */
export function buildDecisions(proposals: readonly ProposalEntry[] | undefined): DecisionsSection {
  const entries = (proposals ?? []).map((p) => {
    const humanVotes: DecisionVoteRecord[] = [];
    let excludedNonHumanVotes = 0;
    for (const v of p.votes) {
      if (isAgentActor(v.actor)) {
        excludedNonHumanVotes += 1;
        continue;
      }
      humanVotes.push({
        seq: v.seq,
        voter: displayNameOf(v.actor),
        voterKind: humanKindOf(v.actor),
        position: v.position,
        ...(v.reason ? { reason: v.reason } : {}),
        ...(v.at ? { at: v.at } : {}),
        ...(v.castVia ? { castVia: v.castVia } : {}),
      });
    }

    const agentSignals: DecisionSignalRecord[] = p.signals.map((s) => ({
      seq: s.seq,
      agent: displayNameOf(s.actor),
      position: s.position,
      confidence: s.confidence,
      examinedArtifacts: [...s.examinedArtifacts],
      ...(s.reason ? { reason: s.reason } : {}),
      ...(s.at ? { at: s.at } : {}),
    }));

    const verdict = verdictOf(p);
    const reproduced = p.decidedSnapshot ? verdictFromSnapshot(p.decidedSnapshot) : undefined;

    return {
      proposalId: p.proposalId,
      statement: p.statement,
      subject: p.subject,
      openedBy: p.openedBy.displayName || 'Participant',
      openedByKind: p.openedBy.kind,
      openedAtSeq: p.openedAtSeq,
      state: p.state,
      verdict,
      ...(typeof p.decidedAtSeq === 'number' ? { decidedAtSeq: p.decidedAtSeq } : {}),
      ...(typeof p.withdrawnAtSeq === 'number' ? { withdrawnAtSeq: p.withdrawnAtSeq } : {}),
      humanVotes,
      agentSignals,
      ...(p.decidedSnapshot ? { snapshot: p.decidedSnapshot } : {}),
      ...(reproduced ? { verdictReproduced: reproduced, snapshotConsistent: reproduced === verdict } : {}),
      excludedNonHumanVotes,
    } satisfies DecisionEntry;
  });

  return {
    entries,
    ...(entries.length === 0 ? { note: EMPTY_NOTE } : {}),
  };
}

/** Does this timeline carry any `proposal.*` event? The `hasVetting`/`hasClaims`
 * predicate for the third section, so `postmortem.ts` folds `decisions` only
 * when the room actually decided something. */
export function isProposalEvent(event: { type?: string } | undefined): boolean {
  return typeof event?.type === 'string' && event.type.startsWith('proposal.');
}
