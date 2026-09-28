// claim-visibility.ts: may an AGENT read this claim's words?
//
// The admission gate keeps a staged claim out of every other agent's context
// until the room admits it. `apps/core-api/src/vetting/context-filter.ts`
// (`agentVisible`) enforces that on timeline ROWS; this is the same rule applied
// to a claim STATEMENT that a projection lifts out of the timeline and hands to
// an agent on its own: the brief's working theory and awaiting-decision lists
// (`@landfall/context-frame`'s `assembleFrame`) and the attention projection's
// vote requests (`./attention.ts`). One function, so those surfaces cannot
// disagree about who may read what (the vote-request channel once did, and
// handed every staged statement to every agent that asked what it owed).
//
// The rule, for an agent instance reading on behalf of its human:
//   • an ADMITTED claim is readable, it is in the main context;
//   • a claim its own human staged directly is readable (FR-015, the same
//     ownership `agentVisible` grants on the claim's row);
//   • a claim THIS agent instance staged is readable;
//   • anything else is not: staged by another participant, or by a different
//     agent of the same human.
//
// Pure and total. Quarantine is deliberately not decided here: each caller
// already applies it its own way (the brief drops quarantined claims while
// classifying them, attention reads `projectVetting`), and folding a second
// quarantine judgment in here would be the drift this file exists to prevent.

/** Who is reading: the agent instance and the human it belongs to. */
export interface ClaimReader {
  humanActorId?: string;
  agentInstanceId?: string;
}

/** The two facts about a claim the rule needs. `author` may be absent for a
 * seq the caller could not resolve, which reads as "not the reader's own". */
export interface ReadableClaimRef {
  seq: number;
  author?: { humanActorId?: string; agentInstanceId?: string; kind?: string };
}

/**
 * True when an agent reader may see this claim's content. Human readers are
 * not narrowed by this rule and callers do not ask it about them.
 */
export function agentMayReadClaim(claim: ReadableClaimRef, reader: ClaimReader | undefined, admittedSeqs: ReadonlySet<number>): boolean {
  if (admittedSeqs.has(claim.seq)) return true;
  const author = claim.author;
  const human = reader?.humanActorId ?? '';
  if (!author || !human || author.humanActorId !== human) return false;
  // The reader's own human staged it directly.
  if (author.kind !== 'agent') return true;
  // An agent staged it: readable only by that same agent instance.
  return (author.agentInstanceId ?? '') === (reader?.agentInstanceId ?? '');
}
