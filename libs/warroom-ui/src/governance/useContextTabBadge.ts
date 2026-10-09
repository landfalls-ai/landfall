// useContextTabBadge — what the incident tab strip shows on the Context tab
// (Main-Context Governance, feature 20260903-101046): the standing waiting
// count and whether anything changed since this viewer last opened the tab.
// Shares the `['governance', slug, incident]` cache with every other reader,
// so it costs no extra request on a page that already has the view.
//
// 2026-09-13: both numbers are the VIEWER's now, not the room's. The count
// used to be every waiting item in the room, so an admin who had just admitted
// someone's finding, or whose only waiting item was their own, kept a "1" and
// a red dot they could do nothing about (observed live). The attention
// projection is computed server-side for the verified session and already
// excludes the viewer's own items and the ones they answered; the badge reads
// it, and the unseen dot only counts waiting findings that are in it.
import { loadSeen, unseenSince } from './seen';
import { useGovernance } from './useGovernance';
import { useAttention } from '../warroom/hooks/useAttention';

export interface ContextTabBadge {
  waiting: number;
  unseen: number;
}

export function useContextTabBadge(slug: string, incident: string): ContextTabBadge {
  const gov = useGovernance(slug, incident);
  const attention = useAttention(slug, incident);
  const view = gov.view;
  if (!view) return { waiting: 0, unseen: 0 };
  const actionableFindingSeqs = new Set(attention.votesAwaited.map((v) => v.claimSeq));
  return {
    waiting: attention.counts.votesAwaited,
    unseen: unseenSince(view, loadSeen(slug, incident), { actionableFindingSeqs }).total,
  };
}
