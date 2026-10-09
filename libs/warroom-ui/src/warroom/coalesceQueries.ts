// coalesceQueries.ts — feature 20260817-095429 (FR-005), widened 2026-09-13
// (operator directive: "the chat is too crowded, I see all the searches and
// tool queries the agents are doing"). Presentation-only grouping of the chat
// feed: every RUN of routine activity — Beacon's `agent.query` rows AND every
// companion's `edge.query` rows, of any length — becomes ONE `QueryGroup` row
// ("N queries · by X, Y · M denied", expandable), so the conversation is the
// findings, notes, hypotheses and people talking, and the plumbing is one line
// per burst. Consecutive "joined the investigation" lines from the SAME person
// (a reconnecting agent, a fleet of sessions) collapse to the first. The
// timeline itself is untouched. Pure, so it is unit-testable without a
// component (chipKey.ts / shadowBadge.ts precedent).
export interface QueryLike {
  seq?: number;
  type: string;
  payload?: Record<string, unknown> | null;
}

export interface QueryGroup<E extends QueryLike = QueryLike> {
  kind: 'query-group';
  events: E[];
  total: number;
  denied: number;
  /** seq of the first query in the run (stable React key). */
  firstSeq: number;
  /** Distinct authors in the run, in first-seen order: "Beacon" for the
   * central agent, a companion's display name or label otherwise. */
  by: string[];
}

export type ChatRow<E extends QueryLike> = E | QueryGroup<E>;

/** Routine activity: something an agent did, not something it found. */
export const ROUTINE_TYPES: ReadonlySet<string> = new Set(['agent.query', 'edge.query']);

export function isQueryGroup<E extends QueryLike>(row: ChatRow<E>): row is QueryGroup<E> {
  return (row as QueryGroup<E>).kind === 'query-group';
}

function authorOf(e: QueryLike): string {
  if (e.type === 'agent.query') return 'Beacon';
  const p = e.payload ?? {};
  const name = typeof p['displayName'] === 'string' && p['displayName'] ? String(p['displayName']) : '';
  const label = typeof p['edgeAgentLabel'] === 'string' && p['edgeAgentLabel'] ? String(p['edgeAgentLabel']) : '';
  return name || label || 'an investigator';
}

/**
 * Every run of routine activity (one row or seventy-seven) collapses into one
 * expandable line; consecutive joins by the same person collapse to one.
 */
export function groupChatRows<E extends QueryLike>(events: readonly E[]): ChatRow<E>[] {
  const out: ChatRow<E>[] = [];
  let run: E[] = [];
  const flush = (): void => {
    if (run.length > 0) {
      const by: string[] = [];
      for (const e of run) {
        const a = authorOf(e);
        if (!by.includes(a)) by.push(a);
      }
      out.push({
        kind: 'query-group',
        events: run,
        total: run.length,
        denied: run.filter((e) => e.payload?.denied === true).length,
        firstSeq: run[0].seq ?? 0,
        by,
      });
    }
    run = [];
  };
  let lastJoinHuman: string | null = null;
  for (const e of events) {
    if (ROUTINE_TYPES.has(e.type)) {
      run.push(e);
      continue;
    }
    flush();
    if (e.type === 'edge.participant.joined') {
      const human = String(e.payload?.['humanActorId'] ?? '');
      if (human && human === lastJoinHuman) continue;
      lastJoinHuman = human || null;
    } else {
      lastJoinHuman = null;
    }
    out.push(e);
  }
  flush();
  return out;
}
