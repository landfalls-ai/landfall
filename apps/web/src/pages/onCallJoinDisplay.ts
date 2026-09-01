// onCallJoinDisplay.ts — #453: how each `JoinStatus` value is painted on the live
// status page. Pure + exported for the same reason remediationStatus.ts gives:
// a ternary chain inline in a component is not something a unit test can reach,
// and this particular mapping is one a future JoinStatus value must not be able
// to fall through silently.
//
// The mapping is a `switch` over the union with no `default` branch, so adding a
// fifth JoinStatus value becomes a TYPE ERROR here rather than a responder who
// quietly renders as "not joined". That is the whole point of this file:
// feature 055 added `acknowledged` to the union and every consumer that used a
// ternary chain kept compiling while silently reporting an acknowledged
// responder as "not joined" — the opposite of what the room knows.
import type { JoinStatus } from '../api';
import type { Tone } from '@landfall/warroom-ui';

/** The tone + human label for one responder's join state. */
export interface JoinDisplay {
  tone: Tone;
  label: string;
}

/**
 * `acknowledged` reads as its own state, never as absence: the responder answered
 * this paging round but is not in the room yet. `accent` is the design system's
 * existing "in progress / identified" tone (see `statusTone`), so this introduces
 * no new visual language — it just stops an acknowledgement looking like silence.
 */
export function joinDisplay(join: JoinStatus): JoinDisplay {
  switch (join) {
    case 'joined-present':
      return { tone: 'success', label: 'joined' };
    case 'joined-left':
      return { tone: 'warning', label: 'left' };
    case 'acknowledged':
      return { tone: 'accent', label: 'acknowledged' };
    case 'not-joined':
      return { tone: 'neutral', label: 'not joined' };
  }
}
