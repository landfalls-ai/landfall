// pinned — feature 20260921-101054-war-room-chat-context (FR-016, research
// R15): a `chat.reaction {kind: 'pin'}` makes its target a Context-tab
// timeline entry. Pure fold over the incident events, read through
// `projectReactions` so an un-pin (`remove: true`) drops the entry the same
// way it drops the pill. The entry is a LIFECYCLE point (a plain line, no
// vote): who pinned it, when, and the pinned text. Its `ContextItemKind` is
// `pinned-message` (`libs/vetting/src/types.ts`).
import type { IncidentEvent } from '../api/incidents';
import type { ContextItemKind } from '../api/vetting';
import { AGENT_NAME } from '../lib/format';
import { projectReactions } from '../lib/projections/reactions';
import type { PinLine } from './ledger';

export const PINNED_MESSAGE_KIND: ContextItemKind = 'pinned-message';

const TEXT_KEYS = ['text', 'summary', 'headline', 'statement', 'hypothesis', 'title'] as const;
const MAX_TEXT = 120;

/** The pinned row's own words, shortened for a one-line point. */
export function pinnedText(e: IncidentEvent): string {
  const p = (e.payload ?? {}) as Record<string, unknown>;
  for (const k of TEXT_KEYS) {
    const v = p[k];
    if (typeof v === 'string' && v.trim()) {
      const t = v.trim().replace(/\s+/g, ' ');
      return t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT - 1)}…` : t;
    }
  }
  return e.type;
}

/** Who wrote the pinned row: the stamped display name, Beacon for an agent
 * row, otherwise nobody in particular (never a raw actor id). */
export function pinnedAuthor(e: IncidentEvent): string | null {
  const p = (e.payload ?? {}) as Record<string, unknown>;
  const name = p['displayName'];
  if (typeof name === 'string' && name.trim()) return name.trim();
  if (e.type.startsWith('agent.')) return AGENT_NAME;
  return null;
}

export interface PinnedMessage {
  /** The pinned row. */
  targetSeq: number;
  target: IncidentEvent;
  /** The most recent still-live pin on it: its seq and time, and who placed
   * it (2026-09-21 review: a re-pinned message used to keep showing the
   * FIRST pinner forever — the room's own "who pinned this" line disagreeing
   * with the most recent pin action). */
  pinSeq: number;
  at: string;
  pinnedBy: string;
  /** BLOCKING 2 (2026-09-21 review): true when `target` is an un-admitted
   * `claim.staged` row — the admission gate has not cleared its text for
   * this viewer, so `pinnedEntries` must render a neutral placeholder
   * instead of the raw statement. A `chat.reaction{kind:'pin'}` targets ANY
   * timeline seq, including a still-staged claim's own `claim.staged` row;
   * rendering its `pinnedText`/`pinnedAuthor` unconditionally leaked the
   * gated text into the Context tab for every viewer, defeating the same
   * gate `StagedPlaceholder` enforces in the main feed. */
  gated: boolean;
}

/** Every row currently pinned, oldest pin first. `admittedClaimSeqs` is the
 * same admitted-claim-seq set `ChatStream`/`useAdmission` already compute
 * (`admission.admittedSeqs`) — a `claim.staged` target not in it is gated. */
export function projectPinned(
  events: IncidentEvent[],
  admittedClaimSeqs?: ReadonlySet<number>,
): PinnedMessage[] {
  const reactions = projectReactions(events);
  const bySeq = new Map<number, IncidentEvent>();
  for (const e of events) if (typeof e.seq === 'number') bySeq.set(e.seq, e);
  const out: PinnedMessage[] = [];
  for (const [targetSeq, byKind] of reactions) {
    const pinners = byKind.pin;
    if (!pinners || pinners.size === 0) continue;
    const target = bySeq.get(targetSeq);
    if (!target) continue;
    // The MOST RECENT live pin event by one of the actors still holding a
    // pin — a re-pin (the same or a different member pinning again later)
    // is what the room now sees as "pinned by", not whoever pinned it first.
    const pin = events
      .filter((e) => {
        if (e.type !== 'chat.reaction' || typeof e.seq !== 'number') return false;
        const p = (e.payload ?? {}) as Record<string, unknown>;
        return p.targetSeq === targetSeq && p.kind === 'pin' && p.remove !== true && pinners.has(String(e.actorId ?? ''));
      })
      .sort((a, b) => (b.seq as number) - (a.seq as number))[0];
    if (!pin) continue;
    const p = (pin.payload ?? {}) as Record<string, unknown>;
    const pinnedBy = typeof p.displayName === 'string' && p.displayName.trim() ? p.displayName.trim() : 'Someone';
    const gated = target.type === 'claim.staged' && !(admittedClaimSeqs?.has(targetSeq) ?? false);
    out.push({ targetSeq, target, pinSeq: pin.seq as number, at: pin.occurredAt ?? '', pinnedBy, gated });
  }
  return out.sort((a, b) => a.pinSeq - b.pinSeq);
}

/** Timeline entries for the pinned rows. `fallbackAt` stands in for a pin
 * event with no `occurredAt` (never expected from the server; test rows).
 * `admittedClaimSeqs` threads BLOCKING 2's gating — see `PinnedMessage.gated`. */
export function pinnedEntries(
  events: IncidentEvent[],
  fallbackAt: string,
  admittedClaimSeqs?: ReadonlySet<number>,
): PinLine[] {
  return projectPinned(events, admittedClaimSeqs).map((pm) => {
    // Spec 20260929-201526: one sentence, no dash ("Maya pinned Dana’s
    // message: “…”"). A gated finding's text never appears (BLOCKING 2).
    const label = pm.gated
      ? `${pm.pinnedBy} pinned a gated finding; its text shows here once the room admits it`
      : (() => {
          const author = pinnedAuthor(pm.target);
          return `${pm.pinnedBy} pinned ${author ? `${author}’s message` : 'a message'}: “${pinnedText(pm.target)}”`;
        })();
    return {
      key: `pinned:${pm.targetSeq}`,
      at: pm.at || fallbackAt,
      seq: pm.pinSeq,
      kind: 'pin',
      label,
    };
  });
}
