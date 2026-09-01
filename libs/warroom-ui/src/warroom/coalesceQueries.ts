// coalesceQueries.ts — feature 20260817-095429 (FR-005). Presentation-only
// grouping of the chat feed: a RUN of two or more consecutive `agent.query`
// events becomes one `QueryGroup` row ("N queries · M denied", expandable),
// so seventy-seven identical "denied · logs" rows (Landfall 51) no longer bury
// the conversation. The timeline itself is untouched. Pure, so it is
// unit-testable without a component (chipKey.ts / shadowBadge.ts precedent).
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
}

export type ChatRow<E extends QueryLike> = E | QueryGroup<E>;

export function isQueryGroup<E extends QueryLike>(row: ChatRow<E>): row is QueryGroup<E> {
  return (row as QueryGroup<E>).kind === 'query-group';
}

/** Runs of ≥ 2 consecutive agent.query events collapse; a lone query stays a row. */
export function groupChatRows<E extends QueryLike>(events: readonly E[]): ChatRow<E>[] {
  const out: ChatRow<E>[] = [];
  let run: E[] = [];
  const flush = (): void => {
    if (run.length >= 2) {
      out.push({
        kind: 'query-group',
        events: run,
        total: run.length,
        denied: run.filter((e) => e.payload?.denied === true).length,
        firstSeq: run[0].seq ?? 0,
      });
    } else if (run.length === 1) {
      out.push(run[0]);
    }
    run = [];
  };
  for (const e of events) {
    if (e.type === 'agent.query') {
      run.push(e);
      continue;
    }
    flush();
    out.push(e);
  }
  flush();
  return out;
}
