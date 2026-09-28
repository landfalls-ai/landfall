// hypothesis-claim.ts — the causal claim Beacon stages for the hypothesis a
// suggested durable fix rests on (feature 20260812-010632, US2: structural
// claim staging). Shared by diagnosis.service.ts and chat-reaction.service.ts,
// which each keep their own append loop but build the claim here.
//
// 2026-09-29: the claim's statement is the hypothesis in its own words. It used
// to read `Hypothesis (seq N): <quote>`, and that raw sequence number reached
// every reader that shows a claim's statement as prose: the Context cards, the
// postmortem's Established findings, and the Cause line of the stakeholder
// update draft (libs/comms `causeOf`), verbatim. The link back to the
// hypothesis is the provenance ref's `sourceSeq`, which is where every reader
// that follows a claim to its source already looks (vetting's projection,
// org-memory's `deriveSubject`, the chat fold). Nothing parsed the prefix.
import { stagedEvent } from '@landfall/vetting';

/** Beacon as a claim author: a platform agent with no owning human. */
const BEACON_CLAIM_ACTOR = {
  humanActorId: '',
  agentInstanceId: 'diagnosis-agent',
  displayName: 'Diagnosis Agent',
  kind: 'agent',
} as const;

/** The timeline fields this reads. */
export interface HypothesisSourceEvent {
  seq?: number;
  type?: string;
  payload?: Record<string, unknown> | null;
}

/**
 * The hypothesis at `hypothesisSeq` in its own words, or `quote` when that
 * event is not on the timeline read (the quote is the provenance snippet the
 * remediation planner cut from the same statement, so it is the same text, at
 * most shortened).
 */
export function hypothesisStatement(events: readonly HypothesisSourceEvent[], hypothesisSeq: number, quote: string): string {
  const source = events.find((e) => e.seq === hypothesisSeq && e.type === 'agent.hypothesis.raised');
  const p = (source?.payload ?? {}) as Record<string, unknown>;
  const own = typeof p.statement === 'string' ? p.statement.trim() : typeof p.text === 'string' ? p.text.trim() : '';
  return own || quote.trim();
}

/** The `claim.staged` event for the hypothesis at `hypothesisSeq`. */
export function hypothesisClaimEvent(
  events: readonly HypothesisSourceEvent[],
  hypothesisSeq: number,
  quote: string,
  at: string,
): { type: string; payload: Record<string, unknown> } {
  return stagedEvent(
    {
      claimClass: 'causal',
      statement: hypothesisStatement(events, hypothesisSeq, quote),
      provenance: [{ sourceType: 'hypothesis', sourceSeq: hypothesisSeq, quote }],
      actor: { ...BEACON_CLAIM_ACTOR },
    },
    at,
  );
}
