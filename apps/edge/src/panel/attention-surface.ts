// attention-surface.ts — the Dock badge and notifications, as a reducer
// (specs/20260914-090029-edge-desktop-parity, T057/T058; panel-navigation §4;
// data-model §6).
//
// `main.ts` polls the daemon's `attention` verb every few seconds and feeds
// each answer through {@link reduceAttention}, a pure function of the
// previous state and the new answer: it says what the badge should read and
// which items are NEW — a notification is posted for an item once, when it
// first appears, never again on the next poll. A vote that was waiting and is
// no longer (cast, decided, withdrawn) simply leaves the set; the badge
// follows the count and clears at zero.
//
// Nothing here touches Electron; `main.ts` applies the result.
import type { Attention } from '../daemon/ipc/protocol';

export interface AttentionState {
  /** `${incidentId}:${proposalId}` of every vote already announced. */
  announced: ReadonlySet<string>;
  /** The last badge value applied, so an unchanged badge is not re-set. */
  badge: string;
}

export interface AttentionNotification {
  key: string;
  title: string;
  body: string;
  incidentId: string;
  slug: string;
}

export interface AttentionEffects {
  /** The Dock badge text; `''` clears it. */
  badge: string;
  badgeChanged: boolean;
  notifications: AttentionNotification[];
  next: AttentionState;
}

export const INITIAL_ATTENTION_STATE: AttentionState = { announced: new Set(), badge: '' };

export function reduceAttention(
  prev: AttentionState,
  attention: Pick<Attention, 'votesWaiting' | 'urgentDeliveries'>,
  /** The incident's display id when known; the badge/notification never
   * shows a raw id (identity guardrail, feature 024). */
  displayIdFor: (incidentId: string) => string | undefined = () => undefined,
): AttentionEffects {
  const count = attention.votesWaiting.length + attention.urgentDeliveries;
  const badge = count > 0 ? String(count) : '';
  const announced = new Set<string>();
  const notifications: AttentionNotification[] = [];
  for (const vote of attention.votesWaiting) {
    const key = `${vote.incidentId}:${vote.proposalId}`;
    announced.add(key);
    if (prev.announced.has(key)) continue;
    const displayId = displayIdFor(vote.incidentId) ?? 'An incident';
    notifications.push({
      key,
      title: `${displayId} — your vote is needed`,
      body: vote.statement,
      incidentId: vote.incidentId,
      slug: vote.slug,
    });
  }
  return {
    badge,
    badgeChanged: badge !== prev.badge,
    notifications,
    next: { announced, badge },
  };
}
