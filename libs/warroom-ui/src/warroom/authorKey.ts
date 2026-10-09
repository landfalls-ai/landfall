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

/**
 * Whether a `claim.staged` payload is the CENTRAL agent's own claim (Beacon)
 * rather than a human's or their companion agent's.
 *
 * 2026-09-21 review (non-blocking): `authorKey` and `messageRenderers.tsx`'s
 * `claim.staged` case used to derive this independently, with diverging
 * coercion (`String(x ?? '')` here vs. `typeof x === 'string' ? x : ''`
 * there) — harmless for the two fields' actual shapes today (the server
 * either omits them or sends a string), but two copies of one rule agreeing
 * by coincidence is exactly the kind of thing that silently drifts. Unified
 * into the one helper both now call.
 */
export function isCentralAgentClaim(payload: Record<string, unknown> | null | undefined): boolean {
  const human = typeof payload?.['humanActorId'] === 'string' ? (payload['humanActorId'] as string) : '';
  const name = typeof payload?.['displayName'] === 'string' ? (payload['displayName'] as string) : '';
  return !human || name === 'Diagnosis Agent' || name === 'diagnosis-agent';
}

export function authorKey(e: AuthorLike): string | null {
  if (e.type === 'chat.message') return `human:${String(e.actorId ?? '')}`;
  // 20260921-101054 (T020): a run's progress (`agent.run.*`, `agent.step`) is
  // folded into one live row by ChatStream and never speaks in the stream, so
  // it has no voice here and breaks a turn like any system line.
  if (e.type === 'agent.step') return null;
  if (
    e.type === 'agent.message' ||
    e.type === 'agent.finding' ||
    e.type === 'agent.hypothesis.raised'
  )
    return 'agent';
  if (e.type === 'claim.staged') {
    // 2026-09-13: an admitted claim renders under ITS AUTHOR (messageRenderers
    // `claim.staged`): a human's (or their agent's) claim is that companion's
    // voice, only the central agent's own claims are Beacon's.
    const human = String(e.payload?.['humanActorId'] ?? '');
    return isCentralAgentClaim(e.payload) ? 'agent' : `edge:${human}`;
  }
  if (e.type === 'edge.finding' || e.type === 'edge.hypothesis' || e.type === 'edge.query') {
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
