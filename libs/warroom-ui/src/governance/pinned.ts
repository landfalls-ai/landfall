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
import type { TimelineEntry } from './ContextTimeline';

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
  /** The earliest still-live pin on it: its seq and time, and who placed it. */
  pinSeq: number;
  at: string;
  pinnedBy: string;
}

/** Every row currently pinned, oldest pin first. */
export function projectPinned(events: IncidentEvent[]): PinnedMessage[] {
  const reactions = projectReactions(events);
  const bySeq = new Map<number, IncidentEvent>();
  for (const e of events) if (typeof e.seq === 'number') bySeq.set(e.seq, e);
  const out: PinnedMessage[] = [];
  for (const [targetSeq, byKind] of reactions) {
    const pinners = byKind.pin;
    if (!pinners || pinners.size === 0) continue;
    const target = bySeq.get(targetSeq);
    if (!target) continue;
    // The earliest live pin event by one of the actors still holding a pin.
    const pin = events
      .filter((e) => {
        if (e.type !== 'chat.reaction' || typeof e.seq !== 'number') return false;
        const p = (e.payload ?? {}) as Record<string, unknown>;
        return p.targetSeq === targetSeq && p.kind === 'pin' && p.remove !== true && pinners.has(String(e.actorId ?? ''));
      })
      .sort((a, b) => (a.seq as number) - (b.seq as number))[0];
    if (!pin) continue;
    const p = (pin.payload ?? {}) as Record<string, unknown>;
    const pinnedBy = typeof p.displayName === 'string' && p.displayName.trim() ? p.displayName.trim() : 'Someone';
    out.push({ targetSeq, target, pinSeq: pin.seq as number, at: pin.occurredAt ?? '', pinnedBy });
  }
  return out.sort((a, b) => a.pinSeq - b.pinSeq);
}

/** Timeline entries for the pinned rows. `fallbackAt` stands in for a pin
 * event with no `occurredAt` (never expected from the server; test rows). */
export function pinnedEntries(events: IncidentEvent[], fallbackAt: string): TimelineEntry[] {
  return projectPinned(events).map((pm) => {
    const author = pinnedAuthor(pm.target);
    const quoted = `“${pinnedText(pm.target)}”`;
    return {
      key: `pinned:${pm.targetSeq}`,
      at: pm.at || fallbackAt,
      seq: pm.pinSeq,
      kind: 'pinned',
      label: `Pinned by ${pm.pinnedBy}: ${author ? `${author} — ` : ''}${quoted}`,
    };
  });
}
