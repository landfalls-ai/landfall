// stagedBadge.ts — feature 20260904-095747 (D1). WHICH feed rows get the
// "waiting for the room" badge, as a pure function of the claims response.
//
// A sibling of `shadowBadge.ts`, for the same reason it is a module of its
// own: the rule is worth testing directly, and `useAdmission` cannot be
// imported into a unit test without the Vite-only api client.
//
// The rule: an edge agent's finding or hypothesis that is the SOURCE of a
// still-staged claim (the claim's provenance points at the row's seq) is in
// the members' feed and waiting for the room's vote. Once the claim is
// admitted, withdrawn or rejected it leaves `staged` and the badge goes.

type ProvenanceLike = { provenance?: Array<{ sourceType?: string; sourceSeq?: number }> };

export interface StagedBadgeInput {
  staged?: ProvenanceLike[];
  /** Claims already admitted: a source any of them cites is IN the main
   * context and is never badged, however many later claims cite it too
   * (senior review of PR #2174, finding 4). */
  admitted?: ProvenanceLike[];
}

function sourceSeqs(claims: ProvenanceLike[] | undefined): Set<number> {
  const out = new Set<number>();
  for (const c of claims ?? []) {
    for (const ref of c.provenance ?? []) {
      if ((ref.sourceType === 'finding' || ref.sourceType === 'hypothesis') && typeof ref.sourceSeq === 'number') out.add(ref.sourceSeq);
    }
  }
  return out;
}

export function stagedSourceSeqsFrom(claims: StagedBadgeInput): Set<number> {
  const settled = sourceSeqs(claims.admitted);
  const out = new Set<number>();
  for (const seq of sourceSeqs(claims.staged)) if (!settled.has(seq)) out.add(seq);
  return out;
}

// ── One row per shared finding (room-trust fixes, 2026-09-28) ──────────────
// An edge agent's share writes its `edge.finding` (or `edge.hypothesis`) AND a
// `claim.staged` whose provenance points back at it. The stream rendered both,
// so an admitted share showed twice. The claim is now folded onto its source
// row: `claimsBySourceSeq` says, per source row, which claim cites it and
// where that claim stands; the stream drops the `claim.staged` row and badges
// the source instead. A claim with no source row in the stream (Beacon's, one
// staged by hand) is untouched and keeps its own row.

type EventLike = { seq?: number; type: string; actorId?: string; payload?: Record<string, unknown> | null };

/** The stream rows a claim's provenance can fold onto. */
export const CLAIM_SOURCE_ROW_TYPES: ReadonlySet<string> = new Set(['edge.finding', 'edge.hypothesis']);

/**
 * Where the claim behind a source row stands, as the stream should say it:
 * - `staged`: waiting for the room (the badge itself still follows the
 *   server's staged list, `stagedSourceSeqs`, so nothing is painted before the
 *   claims view has answered);
 * - `admitted`: a `claim.admitted` is the claim's latest decision;
 * - `ruled-out`: a `claim.demoted` is;
 * - `withdrawn`: the author took it back;
 * - `pass-through`: admitted with no decision event (the gate is off or in
 *   shadow for this organization), so there is nothing to say on the row.
 */
export type SourceClaimState = 'staged' | 'admitted' | 'ruled-out' | 'withdrawn' | 'pass-through';

export interface SourceClaim {
  claimSeq: number;
  state: SourceClaimState;
  /** `admitted` by the room: who corroborated it (display names, deduped). */
  admittedBy: string[];
  /** `admitted` by a human override (an admin's direct admit): who. */
  overrideBy?: string;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function provenanceSourceSeqs(payload: Record<string, unknown> | null | undefined): number[] {
  const prov = (payload ?? {})['provenance'];
  if (!Array.isArray(prov)) return [];
  const out: number[] = [];
  for (const ref of prov as Array<{ sourceType?: unknown; sourceSeq?: unknown }>) {
    if ((ref?.sourceType === 'finding' || ref?.sourceType === 'hypothesis') && typeof ref.sourceSeq === 'number') out.push(ref.sourceSeq);
  }
  return out;
}

/** `claim.staged` seq → the source row seqs it folds onto (only those present
 * in `events` as a `CLAIM_SOURCE_ROW_TYPES` row). A claim absent here keeps
 * its own row in the stream. */
export function sourcedClaims(events: readonly EventLike[]): Map<number, number[]> {
  const sourceRows = new Set<number>();
  for (const e of events) if (typeof e.seq === 'number' && CLAIM_SOURCE_ROW_TYPES.has(e.type)) sourceRows.add(e.seq);
  const out = new Map<number, number[]>();
  if (sourceRows.size === 0) return out;
  for (const e of events) {
    if (e.type !== 'claim.staged' || typeof e.seq !== 'number') continue;
    const seqs = provenanceSourceSeqs(e.payload).filter((s) => sourceRows.has(s));
    if (seqs.length > 0) out.set(e.seq, seqs);
  }
  return out;
}

interface Voter {
  key: string;
  name: string;
  contest: boolean;
  /** The person the voter is or acts for, and whether it is an agent: enough
   * to leave out the author's side (`onAuthorsSide` in `@landfall/vetting`). */
  human: string;
  isAgent: boolean;
}

function voterOf(p: Record<string, unknown>): { key: string; kind: string; human: string; agent: string; name: string } {
  const kind = str(p['kind']) || 'member';
  const human = str(p['humanActorId']);
  const agent = str(p['agentInstanceId']);
  const name = str(p['displayName']) || str(p['edgeAgentLabel']);
  const key = kind === 'agent' ? `agent:${agent || human || name}` : `human:${human || agent || name}`;
  return { key, kind, human, agent, name };
}

/**
 * Source row seq → the claim folded onto it and where it stands. Pure: a fold
 * over the stream's own events, plus the server's admitted set for the one
 * case the events cannot tell apart (admitted by pass-through vs still staged).
 * When several claims cite one row, an admitted one wins, else the newest.
 */
export function claimsBySourceSeq(
  events: readonly EventLike[],
  admittedClaimSeqs?: ReadonlySet<number>,
): Map<number, SourceClaim> {
  const sourced = sourcedClaims(events);
  const out = new Map<number, SourceClaim>();
  if (sourced.size === 0) return out;

  const staged = new Map<number, EventLike>();
  for (const e of events) if (e.type === 'claim.staged' && typeof e.seq === 'number' && sourced.has(e.seq)) staged.set(e.seq, e);

  // The latest admission-affecting decision per claim, and every position.
  const decision = new Map<number, { seq: number; e: EventLike }>();
  const positions = new Map<number, Map<string, Voter>>();
  for (const e of events) {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const claimSeq = typeof p['claimSeq'] === 'number' ? (p['claimSeq'] as number) : undefined;
    if (claimSeq === undefined || !staged.has(claimSeq)) continue;
    if (e.type === 'claim.admitted' || e.type === 'claim.demoted' || e.type === 'claim.withdrawn') {
      const seq = typeof e.seq === 'number' ? e.seq : -1;
      const prev = decision.get(claimSeq);
      if (!prev || seq >= prev.seq) decision.set(claimSeq, { seq, e });
    } else if (e.type === 'claim.corroborated' || e.type === 'claim.contested') {
      const v = voterOf(p);
      let byVoter = positions.get(claimSeq);
      if (!byVoter) positions.set(claimSeq, (byVoter = new Map()));
      byVoter.delete(v.key); // one live position per voter: re-insert keeps order by latest
      byVoter.set(v.key, { key: v.key, name: v.name, contest: e.type === 'claim.contested' || p['position'] === 'contest', human: v.human, isAgent: v.kind === 'agent' });
    }
  }

  const describe = (claimSeq: number): SourceClaim => {
    const d = decision.get(claimSeq)?.e;
    if (d?.type === 'claim.demoted') return { claimSeq, state: 'ruled-out', admittedBy: [] };
    if (d?.type === 'claim.withdrawn') return { claimSeq, state: 'withdrawn', admittedBy: [] };
    if (d?.type === 'claim.admitted') {
      const p = (d.payload ?? {}) as Record<string, unknown>;
      if (p['trigger'] === 'human-override') {
        const by = str(p['displayName']);
        return { claimSeq, state: 'admitted', admittedBy: [], ...(by ? { overrideBy: by } : {}) };
      }
      return { claimSeq, state: 'admitted', admittedBy: corroboratorNames(p, positions.get(claimSeq), staged.get(claimSeq)) };
    }
    if (admittedClaimSeqs?.has(claimSeq)) return { claimSeq, state: 'pass-through', admittedBy: [] };
    return { claimSeq, state: 'staged', admittedBy: [] };
  };

  // Newest claim first, so "else the newest" is the first one seen.
  const claimSeqs = [...sourced.keys()].sort((a, b) => b - a);
  for (const claimSeq of claimSeqs) {
    const info = describe(claimSeq);
    for (const src of sourced.get(claimSeq) ?? []) {
      const cur = out.get(src);
      if (!cur || (cur.state !== 'admitted' && info.state === 'admitted')) out.set(src, info);
    }
  }
  return out;
}

/** Who admitted it: the corroborations the decision recorded (its outcome
 * snapshot), else the live supporting positions minus the author's side: the
 * author, the person an authoring agent acts for, and an agent acting for a
 * person author (the same exclusions the admission bar applies). */
function corroboratorNames(
  admitted: Record<string, unknown>,
  byVoter: Map<string, Voter> | undefined,
  stagedEvent: EventLike | undefined,
): string[] {
  const names: string[] = [];
  const add = (n: string): void => {
    if (n && !names.includes(n)) names.push(n);
  };
  const snapshot = admitted['outcomeSnapshot'] as { contributions?: Array<{ signal?: unknown; weight?: unknown; actor?: { displayName?: unknown } }> } | undefined;
  for (const c of snapshot?.contributions ?? []) {
    if (c?.signal === 'corroboration' && typeof c.weight === 'number' && c.weight > 0) add(str(c.actor?.displayName));
  }
  if (names.length > 0 || !byVoter) return names;
  const author = voterOf((stagedEvent?.payload ?? {}) as Record<string, unknown>);
  const authorIsAgent = author.kind === 'agent';
  for (const v of byVoter.values()) {
    if (v.contest || v.key === author.key) continue;
    if (author.human && v.human === author.human && v.isAgent !== authorIsAgent) continue;
    add(v.name);
  }
  return names;
}
