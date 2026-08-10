// On-call data plane (feature 028): the incident's on-call roster + each
// responder's acknowledged / joined / joined-left / not-joined state for the live
// status page. Read-only projections served by the core-api OnCallModule; the
// roster is kept DISTINCT from general edge presence (a present non-on-call
// participant never appears here).
import { fetchJson, incidentPath } from './client';

export type OnCallRole = 'primary' | 'secondary' | 'other';
// Mirrors `JoinStatus` in `libs/oncall/src/types.ts` — keep the two in step.
// `acknowledged` (feature 055) means the responder answered THIS paging round but
// is not in the room yet; presence always wins over it (see `joinStates()`).
export type JoinStatus = 'not-joined' | 'acknowledged' | 'joined-present' | 'joined-left';

export interface OnCallJoinState {
  responderId: string;
  displayName: string;
  role: OnCallRole;
  join: JoinStatus;
  initials: string;
}

/** Per-responder joined/not-joined state (roster ⨝ presence, server-side). */
export async function getOnCallJoinStates(slug: string, incident: string): Promise<OnCallJoinState[]> {
  const r = await fetchJson<{ items?: OnCallJoinState[] }>(`${incidentPath(slug, incident)}/oncall/join-states`);
  return r.items ?? [];
}
