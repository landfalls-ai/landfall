// onCallJoin.ts — #453: how each `JoinStatus` value is painted. It started on the live
// Status page (`org-ui/pages/onCallJoinDisplay.ts`); the Status tab merged into Comms
// (specs/20261018-ui-overhaul, T043) and the on-call join state moved to the room bar's
// people popover, where you decide whom to page, so the mapping moved here and org-ui
// re-exports it. Pure, so a unit test can reach it.
//
// The mapping is a `switch` over the union with no `default` branch, so adding a
// fifth JoinStatus value becomes a TYPE ERROR here rather than a responder who
// quietly renders as "not joined". That is the whole point of this file: feature 055
// added `acknowledged` to the union and every consumer that used a ternary chain
// kept compiling while silently reporting an acknowledged responder as "not joined",
// the opposite of what the room knows.
import type { Tone } from '../ds/Chip';
import type { JoinStatus } from '../api/oncall';

/** The tone + human label for one responder's join state. */
export interface JoinDisplay {
  tone: Tone;
  label: string;
}

/**
 * `acknowledged` reads as its own state, never as absence: the responder answered
 * this paging round but is not in the room yet. `accent` is the design system's
 * existing "in progress / identified" tone (see `statusTone`), so this introduces
 * no new visual language; it just stops an acknowledgement looking like silence.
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
