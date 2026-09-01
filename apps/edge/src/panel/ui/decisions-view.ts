// decisions-view.ts — what the Decisions panel renders, as data (Landfall Edge
// T111; FR-024, FR-030, US4 AS4).
//
// ⚠️ THE PROJECTION LIVES HERE AND NOT IN THE `.tsx`, FOR THE REASON
// `brief-order.ts` already records for the brief's section order: a rule
// expressed only as JSX is a rule any refactor can reverse silently, and the two
// rules below are exactly the kind nobody notices breaking.
//
// ── RULE 1 — AN AGENT SIGNAL AND A HUMAN VOTE ARE STRUCTURALLY DISTINCT ────
//
// FR-024 and US4 AS4 ask for *visually and structurally* distinct. STRUCTURAL is
// the load-bearing half: they arrive as two lists off two event types, and this
// module never merges them into one array of "positions" that a renderer then
// styles differently. A merged list with a `kind` field is one `sort` away from
// putting an agent's guess in the same row as a person's decision, in the panel
// somebody is reading under time pressure to find out what the room decided.
//
// ── RULE 2 — AN OPEN PROPOSAL IS RENDERED AS OPEN, WITH ITS STANDING ───────
//
// T114: five joined humans and two votes stays pending INDEFINITELY, by
// decision. So the panel says `2 of 5 humans voted` and calls it open. It never
// says stalled, failed, expired or awaiting — those describe something that went
// wrong, and nothing has: an indefinitely open proposal is a TRUE fact about the
// room, and the copy that implies otherwise invites somebody to invent a
// forcing function to make the warning go away.
//
// ⚠️ AND THE DENOMINATOR CAN MOVE WITH NOBODY VOTING. Somebody's heartbeat lease
// expires and `2 of 5` becomes `2 of 4`, or a colleague joins and it becomes
// `2 of 6` — which can visibly take a proposal back from majority-reached. That
// is correct (FR-030) and the panel shows it rather than freezing the last
// flattering number.
import type { ProposalEntry } from '@landfall/vetting';

/** One human vote, ready to render. Display names only — never a raw actor id
 * (`libs/vetting/src/appendix.ts`'s rule, which the payloads already satisfy by
 * carrying a server-resolved name). */
export interface VoteRow {
  seq: number;
  displayName: string;
  position: 'support' | 'oppose';
  reason?: string;
  /** Which surface it came through, when the record says. Shown because a vote
   * that arrived from a bridged chat workspace is worth being able to see. */
  castVia?: string;
}

/** One agent signal, ready to render. Carries what a vote never does — a
 * confidence and the artifacts it examined — which is most of why they are two
 * types rather than one with a flag. */
export interface SignalRow {
  seq: number;
  displayName: string;
  position: 'support' | 'oppose';
  confidence: number;
  examinedArtifacts: string[];
  reason?: string;
}

/** One proposal as the panel shows it. */
export interface DecisionRow {
  proposalId: string;
  statement: string;
  subject: string;
  openedBy: string;
  openedAtSeq: number;
  state: ProposalEntry['state'];
  /** ⚠️ TWO LISTS, NEVER ONE. See rule 1. */
  votes: VoteRow[];
  signals: SignalRow[];
  /** Humans who voted for / against, out of the current denominator. */
  humanFor: number;
  humanAgainst: number;
  joinedHumanCount: number;
  required: number;
  /** The sentence the panel prints under an open proposal. */
  standing: string;
  /** True when this participant has not voted and the proposal is still open —
   * the only thing the panel nudges about, and it nudges the person, never the
   * proposal. */
  awaitingYourVote: boolean;
}

/**
 * The standing line for a proposal.
 *
 * ⚠️ NO WORD HERE MAY IMPLY FAILURE OR EXPIRY ON AN OPEN PROPOSAL. That is the
 * whole reason this is a function with a test rather than a template literal in
 * a component: "stalled", "expired", "timed out" and "awaiting" all describe
 * something going wrong, and nothing is.
 */
export function standingOf(row: {
  state: ProposalEntry['state'];
  humanFor: number;
  humanAgainst: number;
  joinedHumanCount: number;
  required: number;
}): string {
  const voted = row.humanFor + row.humanAgainst;
  if (row.state === 'accepted') return `Accepted — ${row.humanFor} in favour`;
  if (row.state === 'rejected') return `Rejected — ${row.humanAgainst} against`;
  if (row.state === 'withdrawn') return 'Withdrawn by whoever opened it';
  if (row.joinedHumanCount <= 0) return 'Open — nobody is in the room to decide it yet';
  return `Open — ${voted} of ${row.joinedHumanCount} investigators voted, ${row.required} needed either way`;
}

export interface DecisionsViewInput {
  proposals: readonly ProposalEntry[];
  /** FR-030's denominator: humans in the room whose presence lease is live. The
   * panel reads it from the frame; it does not compute presence itself. */
  joinedHumanCount: number;
  /** This participant's own `voterKey`, so the panel can tell them a proposal is
   * waiting on THEM. Absent before the daemon has joined. */
  viewerVoterKey?: string;
  /** The majority rule, injected rather than reimplemented — the panel must not
   * carry a second definition of "how many is enough" (`libs/vetting`'s
   * `requiredForMajority` is the one). */
  requiredForMajority: (denominator: number) => number;
}

/**
 * Build the Decisions panel's rows.
 *
 * ⚠️ OPEN PROPOSALS FIRST, THEN DECIDED, THEN WITHDRAWN — and within each group,
 * newest first. The panel is narrow and somebody is scrolling it mid-incident:
 * the thing that needs a person is at the top, and the archive is below it. The
 * order is HERE rather than in the component for the same reason
 * `BRIEF_SECTION_ORDER` is a constant.
 */
export function buildDecisionsView(input: DecisionsViewInput): DecisionRow[] {
  const denominator = Math.max(0, Math.floor(input.joinedHumanCount || 0));
  const required = input.requiredForMajority(denominator);

  const rows = input.proposals.map((p): DecisionRow => {
    // Humans only, and latest-position-wins per voter — the same rule the
    // SERVER tallies with (`tallyPositions`'s map keyed on the actor). A panel
    // that counted raw vote events would show a person who changed their mind
    // as two voters, and would therefore show a majority the server does not
    // agree exists.
    const latestByVoter = new Map<string, VoteRow>();
    for (const v of p.votes) {
      if (v.actor.kind === 'agent') continue;
      latestByVoter.set(v.actor.humanActorId || v.actor.displayName || String(v.seq), {
        seq: v.seq,
        displayName: v.actor.displayName ?? 'Participant',
        position: v.position,
        ...(v.reason ? { reason: v.reason } : {}),
        ...(v.castVia ? { castVia: v.castVia } : {}),
      });
    }
    const votes = [...latestByVoter.values()].sort((a, b) => a.seq - b.seq);
    const humanFor = votes.filter((v) => v.position === 'support').length;
    const humanAgainst = votes.filter((v) => v.position === 'oppose').length;

    const signals: SignalRow[] = p.signals
      .map((s) => ({
        seq: s.seq,
        displayName: s.actor.displayName ?? 'Agent',
        position: s.position,
        confidence: s.confidence,
        examinedArtifacts: s.examinedArtifacts,
        ...(s.reason ? { reason: s.reason } : {}),
      }))
      .sort((a, b) => a.seq - b.seq);

    const base = {
      state: p.state,
      humanFor,
      humanAgainst,
      joinedHumanCount: denominator,
      required,
    };

    return {
      proposalId: p.proposalId,
      statement: p.statement,
      subject: p.subject,
      openedBy: p.openedBy.displayName,
      openedAtSeq: p.openedAtSeq,
      votes,
      signals,
      ...base,
      standing: standingOf(base),
      awaitingYourVote:
        p.state === 'open' &&
        !!input.viewerVoterKey &&
        !p.votes.some((v) => `human:${v.actor.humanActorId}` === input.viewerVoterKey),
    };
  });

  const rank = (state: ProposalEntry['state']): number =>
    state === 'open' ? 0 : state === 'withdrawn' ? 2 : 1;
  // ⚠️ `openedAtSeq`, NOT a timestamp and NOT the id. `seq` is the only ordering
  // authority (Appendix A7) — wall clocks on six laptops and one control plane
  // do not agree — and `proposalId` is a random UUID, so sorting by it would
  // order the panel arbitrarily while looking deterministic.
  return rows.sort((a, b) => rank(a.state) - rank(b.state) || b.openedAtSeq - a.openedAtSeq);
}
