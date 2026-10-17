// Catch-up view (handoff brief): the late-join "known / tried / pending" card.
// Read-only projection served by the core-api OnCallModule. The types mirror
// `CatchUpView` in `libs/context-frame/src/types.ts` structurally: warroom-ui
// is browser-only and does not depend on server-side workspace packages.
import { fetchJson, incidentPath } from './client';

export type CatchUpItemKind =
  | 'established'
  | 'ruled-out'
  | 'applied'
  | 'suggested'
  | 'decision'
  | 'awaiting-corroboration'
  | 'unacked-page'
  | 'unconfirmed';

export interface CatchUpItem {
  seq: number | null;
  text: string;
  by?: string;
  kind: CatchUpItemKind;
}

export interface CatchUpSection {
  items: CatchUpItem[];
  more: number;
}

export interface CatchUpView {
  incidentLabel?: string;
  title: string | null;
  asOf: string;
  asOfSeq: number;
  audience: 'room' | 'external';
  known: CatchUpSection;
  tried: CatchUpSection;
  pending: CatchUpSection;
  pagesIncluded: boolean;
  empty: boolean;
}

export async function getCatchUp(slug: string, incident: string): Promise<CatchUpView> {
  return fetchJson<CatchUpView>(`${incidentPath(slug, incident)}/oncall/catch-up`);
}
