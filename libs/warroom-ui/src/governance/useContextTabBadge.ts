// useContextTabBadge — what the incident tab strip shows on the Context tab
// (Main-Context Governance, feature 20260903-101046): the standing waiting
// count and whether anything changed since this viewer last opened the tab.
// Shares the `['governance', slug, incident]` cache with every other reader,
// so it costs no extra request on a page that already has the view.
import { loadSeen, unseenSince } from './seen';
import { useGovernance } from './useGovernance';

export interface ContextTabBadge {
  waiting: number;
  unseen: number;
}

export function useContextTabBadge(slug: string, incident: string): ContextTabBadge {
  const gov = useGovernance(slug, incident);
  const view = gov.view;
  if (!view) return { waiting: 0, unseen: 0 };
  return { waiting: view.status.waiting, unseen: unseenSince(view, loadSeen(slug, incident)).total };
}
