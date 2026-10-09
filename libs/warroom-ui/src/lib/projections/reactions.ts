// reactions — who reacted how to which row (feature
// 20260921-101054-war-room-chat-context, research R15, contracts/events.md
// `ChatReactionPayload`). `chat.reaction {targetSeq, kind, remove?}` is
// human-only, so the actor is the event's `actorId`. A later `remove: true`
// clears that actor's earlier reaction of that kind; anything else is a no-op
// for unknown kinds or malformed rows.

import type { IncidentEvent } from '../../api/incidents';

export const REACTION_KINDS = ['on_it', 'confirmed', 'ruled_out', 'pin'] as const;
export type ReactionKind = (typeof REACTION_KINDS)[number];

export type ReactionsByKind = Partial<Record<ReactionKind, Set<string>>>;

function isKind(v: unknown): v is ReactionKind {
  return typeof v === 'string' && (REACTION_KINDS as readonly string[]).includes(v);
}

function actorOf(e: IncidentEvent): string | undefined {
  if (typeof e.actorId === 'string' && e.actorId) return e.actorId;
  const h = (e.payload ?? {})['humanActorId'];
  return typeof h === 'string' && h ? h : undefined;
}

/**
 * Target seq → kind → the actors currently holding that reaction. Targets and
 * kinds with no remaining actor are dropped, so `map.get(seq)` being undefined
 * means "no reactions on this row".
 */
export function projectReactions(
  events: IncidentEvent[],
): Map<number, ReactionsByKind> {
  const out = new Map<number, ReactionsByKind>();
  const ordered = [...events]
    .filter((e) => e.type === 'chat.reaction' && typeof e.seq === 'number')
    .sort((a, b) => (a.seq as number) - (b.seq as number));

  for (const e of ordered) {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const target = p.targetSeq;
    const kind = p.kind;
    const actor = actorOf(e);
    if (typeof target !== 'number' || !isKind(kind) || !actor) continue;

    let byKind = out.get(target);
    if (p.remove === true) {
      const set = byKind?.[kind];
      if (!set) continue;
      set.delete(actor);
      if (set.size === 0) delete byKind![kind];
      if (byKind && Object.keys(byKind).length === 0) out.delete(target);
      continue;
    }
    if (!byKind) {
      byKind = {};
      out.set(target, byKind);
    }
    (byKind[kind] ??= new Set()).add(actor);
  }
  return out;
}
