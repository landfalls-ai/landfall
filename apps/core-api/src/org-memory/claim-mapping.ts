// claim-mapping.ts — shared between the extraction and downgrade listeners
// (feature 054). Extracted out of org-memory-extraction.service.ts so both
// services build `ClaimLike[]`/`verifiedSeqs` identically and cannot drift
// (PR #464 review finding: the downgrade service was calling
// `isSourceClaimStillAdmitted` without `verifiedSeqs` at all, because it had
// no shared place to compute it from).
import type { ClaimLike } from '@landfall/mcp-gateway';

function payloadOf(e: { payload?: unknown }): Record<string, unknown> {
  return (e.payload ?? {}) as Record<string, unknown>;
}

/** Mirrors `incident-reader.ts`'s own `toClaimLikes` mapping exactly (R1) — the
 * same transform from libs/vetting's internal claim shape to the public
 * `ClaimLike` the classifier consumes. */
export function toClaimLikes(
  claims: Array<{
    seq: number;
    statement: string;
    class: string;
    author?: { kind?: string };
    outcome?: { shortfall?: { text?: string } };
  }>,
): ClaimLike[] {
  const classes = ['observation', 'correlation', 'causal', 'directive'] as const;
  return claims.map((c) => ({
    seq: c.seq,
    statement: c.statement,
    claimClass: (classes as readonly string[]).includes(c.class) ? (c.class as ClaimLike['claimClass']) : 'causal',
    humanInChain: c.author?.kind !== 'agent',
    ...(c.outcome?.shortfall?.text ? { shortfallText: c.outcome.shortfall.text } : {}),
  }));
}

/** Claims whose data descriptor the PLATFORM re-resolved successfully — the
 * same set `classifyClaim`'s `verified-observation` branch checks. Feeding
 * this into `isSourceClaimStillAdmitted` is what lets a claim admitted purely
 * via verification (never in `admittedSeqs`) survive a downgrade recheck. */
export function verifiedSeqsOf(events: Array<{ type?: string; payload?: unknown }>): Set<number> {
  const out = new Set<number>();
  for (const e of events) {
    if (e.type !== 'claim.verified') continue;
    const p = payloadOf(e);
    if (p['outcome'] === 'succeeded' && Number.isFinite(Number(p['claimSeq']))) out.add(Number(p['claimSeq']));
  }
  return out;
}
