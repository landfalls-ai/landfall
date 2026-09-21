// threads — reply chains from `chat.message.payload.inReplyToSeq` (feature
// 20260921-101054-war-room-chat-context, research R15). A reply to a reply
// belongs to the same thread: chains are followed to their root, and the root
// is the first message in the chain that is not itself a reply (or whose
// parent is not on the timeline).

import type { IncidentEvent } from '../../api/incidents';

function replyTarget(e: IncidentEvent): number | undefined {
  const v = (e.payload ?? {})['inReplyToSeq'];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function parentMap(events: IncidentEvent[]): Map<number, number> {
  const parents = new Map<number, number>();
  for (const e of events) {
    if (typeof e.seq !== 'number') continue;
    const target = replyTarget(e);
    if (target !== undefined && target !== e.seq) parents.set(e.seq, target);
  }
  return parents;
}

function resolveRoot(parents: Map<number, number>, seq: number): number {
  const seen = new Set<number>([seq]);
  let cur = seq;
  for (;;) {
    const next = parents.get(cur);
    if (next === undefined || seen.has(next)) return cur;
    seen.add(next);
    cur = next;
  }
}

/**
 * Root seq → reply seqs (ascending), for every message that has at least one
 * reply. A message with no replies is absent from the map.
 */
export function projectThreads(events: IncidentEvent[]): Map<number, number[]> {
  const parents = parentMap(events);
  const threads = new Map<number, number[]>();
  for (const seq of [...parents.keys()].sort((a, b) => a - b)) {
    const root = resolveRoot(parents, seq);
    const list = threads.get(root);
    if (list) list.push(seq);
    else threads.set(root, [seq]);
  }
  return threads;
}

/** The root of the thread `seq` belongs to; `seq` itself when it is not a reply. */
export function rootOf(events: IncidentEvent[], seq: number): number {
  return resolveRoot(parentMap(events), seq);
}
