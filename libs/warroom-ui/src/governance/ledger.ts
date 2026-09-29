// ledger.ts — the Context tab's lines, in reading order (spec
// 20260929-201526-context-ledger-timeline, FR-001/FR-004/FR-005; research R7).
//
// ITEM-CENTRIC. The previous timeline drew one card per transition, so an item
// that entered, was removed and was restored was three cards each telling a
// third of its story. Here every context item is exactly ONE line, placed at
// the time it was proposed; what happened to it afterwards lives in its story
// (`story.ts`). Only the incident's own milestones (declared, each stage), pins
// and withdrawals are lines of their own, and a quiet stretch of ten minutes or
// more is marked so the reader feels the pace of the room.
//
// Pure over the projection: no React, no clock except the `fallbackAt` the pin
// fold needs.
import type { ActorDisplay, ContextItem, GovernanceProjection } from '../api/governance';
import { refKey } from './format';

/** A pinned chat row, as `pinned.ts` folds it (label already gated). */
export interface PinLine {
  kind: 'pin';
  key: string;
  at: string;
  seq: number;
  label: string;
}

export type LedgerLine =
  | { kind: 'item'; key: string; at: string; seq: number; item: ContextItem }
  | { kind: 'withdrawn'; key: string; at: string; seq: number; by: ActorDisplay }
  | { kind: 'divider'; key: string; at: string; seq: number; label: string; milestone: 'declared' | 'stage' }
  | PinLine
  | { kind: 'quiet'; key: string; minutes: number };

/** A gap this long between two consecutive lines is drawn as "N min quiet". */
export const QUIET_MINUTES = 10;

/** "Stage: mitigating" → "Mitigating". The server labels stage transitions
 * "Stage: <name>"; anything else is shown as it came. */
export function stageName(label: string): string {
  const m = /^stage:\s*(.+)$/i.exec(label.trim());
  const name = m ? m[1] : label.trim();
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : 'Stage';
}

function ms(iso: string): number {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

/**
 * Every line of the ledger, oldest first. `pins` comes from
 * `pinnedEntries(...)`, which already hides a still-staged claim's text.
 */
export function buildLedger(view: Pick<GovernanceProjection, 'items' | 'transitions'>, pins: readonly PinLine[] = []): LedgerLine[] {
  const lines: Array<Exclude<LedgerLine, { kind: 'quiet' }>> = [];
  // The withdrawal's own time and seq live on its transition, not the item
  // (review finding 12).
  const withdrawnAt = new Map<string, { at: string; seq: number }>();
  for (const t of view.transitions) if (t.kind === 'withdrawn' && t.item) withdrawnAt.set(refKey(t.item), { at: t.at, seq: t.seq });
  for (const item of view.items) {
    const key = refKey(item.ref);
    if (item.state === 'withdrawn') {
      // FR-005: a withdrawn item shows no content, only who withdrew it and when.
      const w = withdrawnAt.get(key);
      lines.push({ kind: 'withdrawn', key, at: w?.at ?? item.proposedAt, seq: w?.seq ?? item.anchorSeq, by: item.proposer });
    } else {
      lines.push({ kind: 'item', key, at: item.proposedAt, seq: item.anchorSeq, item });
    }
  }
  for (const t of view.transitions) {
    if (t.kind === 'declared') lines.push({ kind: 'divider', key: `declared:${t.seq}`, at: t.at, seq: t.seq, label: 'Incident declared', milestone: 'declared' });
    else if (t.kind === 'stage') lines.push({ kind: 'divider', key: `stage:${t.seq}`, at: t.at, seq: t.seq, label: stageName(t.label), milestone: 'stage' });
  }
  for (const p of pins) lines.push(p);
  lines.sort((a, b) => ms(a.at) - ms(b.at) || a.seq - b.seq);

  const out: LedgerLine[] = [];
  let prev: number | null = null;
  for (const line of lines) {
    const at = ms(line.at);
    if (prev !== null && at > 0) {
      const minutes = Math.floor((at - prev) / 60_000);
      if (minutes >= QUIET_MINUTES) out.push({ kind: 'quiet', key: `quiet:${line.key}`, minutes });
    }
    out.push(line);
    if (at > 0) prev = at;
  }
  return out;
}

export type LedgerFilter = 'all' | 'in-context' | 'waiting' | 'removed';

/** Which item states each filter chip shows. Rejected items read "Not
 * accepted" and sit with the removed ones: both are out of the context. */
export function matchesFilter(item: ContextItem, filter: LedgerFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'in-context':
      return item.state === 'in-context';
    case 'waiting':
      return item.state === 'waiting';
    case 'removed':
      return item.state === 'removed' || item.state === 'rejected';
  }
}

/** FR-025: any filter but All shows item lines only. */
export function filterLedger(lines: readonly LedgerLine[], filter: LedgerFilter): LedgerLine[] {
  if (filter === 'all') return [...lines];
  return lines.filter((l) => l.kind === 'item' && matchesFilter(l.item, filter));
}

/** The chip counts, over items only. */
export function filterCounts(items: readonly ContextItem[]): Record<LedgerFilter, number> {
  const live = items.filter((i) => i.state !== 'withdrawn');
  return {
    all: live.length,
    'in-context': live.filter((i) => matchesFilter(i, 'in-context')).length,
    waiting: live.filter((i) => matchesFilter(i, 'waiting')).length,
    removed: live.filter((i) => matchesFilter(i, 'removed')).length,
  };
}
