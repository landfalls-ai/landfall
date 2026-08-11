// useViewOnce.ts — feature 102, FR-011.
//
// `warroom.opened` and `postmortem.viewed` are the only two war-room facts the
// browser still owns, because a READ leaves no trace on the timeline: the
// server can see every message, finding, widget and status change, but it
// cannot see someone looking.
//
// "Once per incident per tab session" matters more than it sounds. The war room
// re-renders constantly (realtime push, query refetches, tab switches between
// canvas and postmortem and comms), and a naive effect would fire on every one
// of them, turning "how many people opened this incident" into "how busy was
// the render loop".
//
// The set is module-level and in memory only, which is deliberate: it matches
// the analytics client's `persistence: 'memory'` posture exactly, so this adds
// nothing to the visitor's device and keeps the published privacy notice true.
// Closing the tab forgets, and a genuine second visit is genuinely a second
// open.
import { useEffect } from 'react';
import { track } from './client';

const seen = new Set<string>();

/**
 * Record opening a war room, at most once per incident per tab session.
 *
 * `ready` defers until `isDemo` is actually known — firing early would record
 * every incident as real, which is precisely the hardcoded-constant problem
 * this feature exists to remove.
 */
export function useWarroomOpened(
  incidentId: string | null | undefined,
  isDemo: boolean,
  ready: boolean,
): void {
  useEffect(() => {
    if (!ready || !incidentId) return;
    if (!claim(`warroom.opened:${incidentId}`)) return;
    track('warroom.opened', { is_demo: isDemo });
  }, [incidentId, isDemo, ready]);
}

/**
 * Record reading a postmortem, at most once per incident per tab session.
 *
 * Carries no properties: whether the incident was synthetic is not available on
 * that page, and sending `is_demo: false` anyway would be a literal standing in
 * for something unknown. `warroom.opened` carries the accurate flag.
 */
export function usePostmortemViewed(
  incidentId: string | null | undefined,
  ready: boolean,
): void {
  useEffect(() => {
    if (!ready || !incidentId) return;
    if (!claim(`postmortem.viewed:${incidentId}`)) return;
    track('postmortem.viewed', {});
  }, [incidentId, ready]);
}

/** True the first time this key is seen in this tab session. */
function claim(key: string): boolean {
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
}

/** Test-only reset — module state must be resettable between `it()` blocks. */
export function __resetViewOnceForTests(): void {
  seen.clear();
}
