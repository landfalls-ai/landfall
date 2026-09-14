// authorKey.ts — 2026-09-13 (operator directive: "better see who's talking
// about what"). Which VOICE a chat row belongs to, so consecutive rows from the
// same voice render as one turn (avatar and name once, then the bubbles), the
// way every chat product a responder already uses does it. Pure.
//
// Voices: the central agent (every `agent.*` row, and an admitted claim, which
// the feed renders under Beacon's mark today); a human typing (`chat.message`,
// keyed by the event's own actorId — the verified session subject, see
// ChatStream's chatMessageHumanActorId); a companion's contribution (`edge.*`,
// keyed by the human it acts for). System lines and grouped activity have no
// voice and always break a turn.
export interface AuthorLike {
  type: string;
  actorId?: string | null;
  payload?: Record<string, unknown> | null;
}

export function authorKey(e: AuthorLike): string | null {
  if (e.type === 'chat.message') return `human:${String(e.actorId ?? '')}`;
  if (
    e.type === 'agent.message' ||
    e.type === 'agent.finding' ||
    e.type === 'agent.hypothesis.raised' ||
    e.type === 'claim.staged'
  )
    return 'agent';
  if (e.type === 'edge.finding' || e.type === 'edge.hypothesis') {
    const human = String(e.payload?.['humanActorId'] ?? '');
    return human ? `edge:${human}` : null;
  }
  // 2026-09-13: one speaker's consecutive final segments read as one turn.
  if (e.type === 'voice.segment') {
    const speaker = String(e.payload?.['speaker'] ?? '');
    return speaker ? `voice:${speaker}` : null;
  }
  return null;
}

/** For each row, whether it continues the previous row's turn. */
export function continuationFlags(
  rows: readonly (AuthorLike | { kind: 'query-group' })[],
): boolean[] {
  let prev: string | null = null;
  return rows.map((row) => {
    const key = 'kind' in row && row.kind === 'query-group' ? null : authorKey(row as AuthorLike);
    const cont = key !== null && key === prev;
    prev = key;
    return cont;
  });
}
