// room-decisions.ts — what people decide in the room, as an agent reads it.
//
// Two things people did in the war room never reached agents (2026-09-29):
//
//   1. THE ❌ REACTION. The room offers four reactions (warroom-ui's
//      `REACTION_LABEL`); `ruled_out` is the one that says "we checked, it is
//      not this", the same fact `line.ruled_out` records, reached from a row
//      in the conversation instead of a claimed line. The web already reads it
//      (the row's confidence chip says "ruled out"), but `chat.reaction` is
//      routine in the delta and the brief's `disproved` folded `line.ruled_out`
//      only, so an agent kept working a lead the room had closed.
//   2. THE RESOLVE NOTE. `status.changed {status: 'resolved', note}` is how a
//      person ends the incident and says what fixed it. The delta summarized it
//      as nothing (it carries no `text`), and the frame's incident summary had
//      no field for the note.
//
// Pure helpers only; `delta.ts` and `brief.ts` compose them. No import from
// either, so neither import direction can become a cycle.
import type { FrameEvent } from './types';

/** The reaction kind the room's ❌ writes (`CHAT_REACTION_KINDS` in
 * `@landfall/contracts`, `REACTION_LABEL.ruled_out` in warroom-ui). */
export const RULED_OUT_REACTION_KIND = 'ruled_out';

/**
 * The rows a ❌ can rule out as a LEAD: what the room lets a person react to
 * (warroom-ui's `REACTABLE`) plus a staged claim's own row. A ❌ on anything
 * else (a widget, a system line) is a reaction, not a ruled-out lead.
 */
export const RULE_OUT_TARGET_TYPES: ReadonlySet<string> = new Set([
  'chat.message',
  'agent.finding',
  'edge.finding',
  'agent.hypothesis.raised',
  'claim.staged',
]);

/** One person's ❌ on a row, or their taking it back. */
export interface RuledOutReaction {
  /** The reaction row's own seq. */
  seq: number;
  /** The row the reaction is on. */
  targetSeq: number;
  /** Who reacted, for folding a removal onto the same person's earlier ❌. */
  actorKey: string;
  /** Display name, never a raw id. */
  by: string;
  /** `true` when this row takes the person's ❌ back. */
  removed: boolean;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/**
 * Read a row as a HUMAN's ❌ (or its removal). `undefined` for any other
 * reaction kind, a malformed row, and for anything not a person's own act.
 *
 * Humans only, checked here and not merely trusted: `chat.reaction` is a
 * human-only type (the append route refuses it from an edge or guest
 * principal), but the fold must not depend on that one check staying in
 * place. A system row, or a row that carries an agent instance, never rules a
 * lead out.
 */
export function ruledOutReactionOf(e: FrameEvent): RuledOutReaction | undefined {
  if (e.type !== 'chat.reaction') return undefined;
  const p = e.payload ?? {};
  if (p['kind'] !== RULED_OUT_REACTION_KIND) return undefined;
  if (e.actorType === 'system') return undefined;
  if (str(p['agentInstanceId'])) return undefined;
  const targetSeq = p['targetSeq'];
  if (typeof targetSeq !== 'number' || !Number.isInteger(targetSeq) || targetSeq < 0) return undefined;
  const actorKey = str(e.actorId) || str(p['humanActorId']);
  if (!actorKey) return undefined;
  return {
    seq: typeof e.seq === 'number' ? e.seq : -1,
    targetSeq,
    actorKey,
    // The name `authorNameOf` gives a human's row: the server-stamped display
    // name, else "Participant". Spelled out here so this module imports
    // nothing from `delta.ts`.
    by: str(p['displayName']) || 'Participant',
    removed: p['remove'] === true,
  };
}

/** The words of a lead row, as an agent should read them. */
export function leadTextOf(row: FrameEvent): string {
  const p = row.payload ?? {};
  return str(p['text']) || str(p['statement']) || str(p['description']);
}

/** One row the room currently holds as ruled out by reaction. */
export interface ReactionRuledOut {
  targetSeq: number;
  /** Everyone whose ❌ still stands on the row, in the order they reacted. */
  by: string[];
  /** The earliest ❌ still standing. */
  sinceSeq: number;
}

/**
 * Fold the timeline into the rows people currently hold as ruled out.
 *
 * Latest wins per (row, person), the rule warroom-ui's `projectReactions`
 * uses, so the agent's list and the room's chip agree: a removal clears that
 * person's ❌, a row stays ruled out while anybody's ❌ stands, and a row
 * everybody took theirs back from is open again. Ordered by `targetSeq`.
 * Does not look at the target row at all; the brief and the delta decide
 * whether it is a lead and whether this viewer may read it.
 */
export function projectReactionRuledOut(events: readonly FrameEvent[]): ReactionRuledOut[] {
  const byTarget = new Map<number, Map<string, { by: string; seq: number }>>();
  const ordered = events
    .filter((e) => e.type === 'chat.reaction' && typeof e.seq === 'number')
    .sort((a, b) => (a.seq as number) - (b.seq as number));
  for (const e of ordered) {
    const r = ruledOutReactionOf(e);
    if (!r) continue;
    let holders = byTarget.get(r.targetSeq);
    if (r.removed) {
      holders?.delete(r.actorKey);
      if (holders && holders.size === 0) byTarget.delete(r.targetSeq);
      continue;
    }
    if (!holders) byTarget.set(r.targetSeq, (holders = new Map()));
    // A repeated ❌ from the same person keeps the moment they first gave it.
    if (!holders.has(r.actorKey)) holders.set(r.actorKey, { by: r.by, seq: r.seq });
  }
  return [...byTarget.entries()]
    .map(([targetSeq, holders]) => {
      const list = [...holders.values()].sort((a, b) => a.seq - b.seq);
      return { targetSeq, by: [...new Set(list.map((h) => h.by))], sinceSeq: list[0]!.seq };
    })
    .sort((a, b) => a.targetSeq - b.targetSeq);
}

// ---------------------------------------------------------------------------
// The incident's own lifecycle, in words
// ---------------------------------------------------------------------------

/** Statuses that end an incident: the resolved family the server, the
 * workflow subscriber and org metrics all use (`DEFAULT_RESOLVED_STATUSES`). */
const RESOLVED_STATUSES: ReadonlySet<string> = new Set(['resolved', 'closed', 'mitigated', 'recovered', 'done']);

/** The resolve form caps its note at 500 characters; the frame never carries more. */
const NOTE_MAX = 500;

function capped(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/**
 * How the incident was resolved, read from the LATEST `status.changed` (the
 * same last-wins fold `projectState` applies to `status`). `undefined` while
 * the incident is not in a resolved status, including after a reopen. The
 * note is a person's own words, untrusted text like any other row.
 */
export function resolutionOf(events: readonly FrameEvent[]): { note?: string; by?: string } | undefined {
  let latest: FrameEvent | undefined;
  for (const e of events) {
    if (e.type !== 'status.changed') continue;
    if (!latest || (e.seq ?? -1) >= (latest.seq ?? -1)) latest = e;
  }
  if (!latest) return undefined;
  const p = latest.payload ?? {};
  if (!RESOLVED_STATUSES.has(str(p['status']).toLowerCase())) return undefined;
  const note = str(p['note']);
  const by = str(p['displayName']);
  return { ...(note ? { note: capped(note, NOTE_MAX) } : {}), ...(by ? { by } : {}) };
}

/**
 * The words a human-only lifecycle row carries into the delta, which used to
 * summarize each of them as nothing (none carries `text`). `''` for any other
 * type, and for a row too malformed to say anything true about.
 */
export function decisionSummaryOf(e: FrameEvent): string {
  const p = e.payload ?? {};
  switch (e.type) {
    case 'status.changed': {
      const status = str(p['status']);
      if (!status) return '';
      if (status.toLowerCase() === 'open') return 'reopened';
      const note = str(p['note']);
      return note ? `${status}: ${note}` : status;
    }
    case 'severity.changed': {
      const severity = str(p['severity']);
      return severity ? `severity set to ${severity}` : '';
    }
    case 'stage.changed': {
      const stage = str(p['stage']);
      return stage ? `advanced to ${stage}` : '';
    }
    case 'remediation.applied-externally': {
      const action = str(p['action']);
      const note = str(p['note']);
      if (action) return `applied outside Landfall: ${action}${note ? ` (${note})` : ''}`;
      return note ? `applied a suggestion outside Landfall: ${note}` : 'applied a suggestion outside Landfall';
    }
    default:
      return '';
  }
}
