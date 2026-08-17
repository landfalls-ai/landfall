// pins.ts — feature 20260817-095429 (FR-014). Which sub-investigation widgets
// are pinned to the SHARED canvas: a fold over the additive, human-authored
// `widget.pinned` / `widget.unpinned` events (payload.sourceSeq = the seq of
// the `edge.widget` event). Last event per sourceSeq wins. Pure.
export interface PinEventLike {
  type: string;
  payload?: Record<string, unknown> | null;
}

export function pinnedWidgetSeqs(events: readonly PinEventLike[]): Set<number> {
  const pinned = new Set<number>();
  for (const e of events) {
    if (e.type !== 'widget.pinned' && e.type !== 'widget.unpinned') continue;
    const seq = e.payload?.sourceSeq;
    if (typeof seq !== 'number') continue;
    if (e.type === 'widget.pinned') pinned.add(seq);
    else pinned.delete(seq);
  }
  return pinned;
}
