// roomLayout, specs/20261018-ui-overhaul (T034, T037; research R3 and R4).
//
// The pure decisions behind the room's layout, kept out of the components so a
// test can state them without a DOM: how many panes the room shows, which pane a
// route lands on, and how much the header may carry.
//
// Everything here is a function of the ROOM's measured width (`roomWidth` in the
// warroom store, published by `RoomPanel` from `.wr-body`), never the window's: the
// window includes whichever rail the host draws (the web app's, or the Edge panel's
// own). The header is as wide as the body, so it uses the same number.
import type { IncidentTab } from '../shared/IncidentSubTabs';

/** The room needs this much width to show chat and canvas side by side (FR-003). */
export const TWO_PANE_MIN_ROOM_WIDTH = 880;

export type RoomLayoutMode = 'two-pane' | 'one-pane';

/**
 * Two panes from 880 px of room width, one pane at a time below it. A room that has
 * not been measured yet (0, or anything that is not a positive number) is two-pane:
 * `RoomPanel` measures before the first paint, and string renders never measure.
 */
export function roomLayoutMode(roomWidth: number): RoomLayoutMode {
  if (!(roomWidth > 0)) return 'two-pane';
  return roomWidth < TWO_PANE_MIN_ROOM_WIDTH ? 'one-pane' : 'two-pane';
}

/** The pane a person is looking at in one-pane mode. `context` also stands for the document tabs. */
export type RoomPane = 'chat' | 'canvas' | 'context';

/** The segments of the pane switch. `more` holds Postmortem and Comms. */
export type PaneSegment = 'chat' | 'canvas' | 'context' | 'more';

/**
 * The pane a route lands on, or null when the route does not decide it.
 *
 *  - A route that is not the canvas (Context, Postmortem, Comms, Status) is the context pane,
 *    wherever the person was: following a link to it leaves the chat pane, because they asked
 *    to go there ("review" on a staged finding in the chat is such a link).
 *  - Coming back to the canvas route from another one shows the canvas.
 *  - The canvas route on first sight, or unchanged, is not decided here: the room opens on the
 *    conversation until its events say otherwise (`paneOnRoute`, `paneOnLoad`), and after that
 *    the pane is the person's.
 *
 * `previous` is the route the room showed before this one, null for the first.
 */
export function paneForView(view: IncidentTab, previous: IncidentTab | null): RoomPane | null {
  if (view !== 'canvas') return 'context';
  if (previous !== null && previous !== 'canvas') return 'canvas';
  return null;
}

/** The pane to open an unseen room on: the canvas when Beacon has built widgets, else the conversation. */
export function defaultRoomPane(widgetCount: number): RoomPane {
  return widgetCount > 0 ? 'canvas' : 'chat';
}

/** What `useRoomPane` does with a decision: show `pane` when it is not null, and remember whether the room's opening pane has been decided. */
export interface PaneDecision {
  pane: RoomPane | null;
  decided: boolean;
}

/**
 * The route half of `useRoomPane`. A route that decides the pane (`paneForView`) decides it. On
 * first sight of a room on the canvas route the pane is the chat until the events have loaded,
 * then the canvas when Beacon has built widgets (`defaultRoomPane`); that is decided once per
 * room (`decided`). A pane the person chose is never replaced by that default
 * (`chosenByPerson`): a tap in the first second of a slow room is theirs.
 */
export function paneOnRoute(i: {
  view: IncidentTab;
  previous: IncidentTab | null;
  decided: boolean;
  loaded: boolean;
  widgetCount: number;
  chosenByPerson: boolean;
}): PaneDecision {
  const landed = paneForView(i.view, i.previous);
  if (landed) return { pane: landed, decided: true };
  if (i.previous === null && !i.decided) {
    if (i.chosenByPerson) return { pane: null, decided: true };
    return { pane: i.loaded ? defaultRoomPane(i.widgetCount) : 'chat', decided: i.loaded };
  }
  return { pane: null, decided: i.decided };
}

/**
 * The load half of `useRoomPane`: the events of a room opened on the canvas route have arrived
 * and its opening pane was still open, so decide it now, unless the person already chose.
 */
export function paneOnLoad(i: {
  view: IncidentTab;
  decided: boolean;
  loaded: boolean;
  widgetCount: number;
  chosenByPerson: boolean;
}): PaneDecision {
  if (i.decided || !i.loaded || i.view !== 'canvas') return { pane: null, decided: i.decided };
  return { pane: i.chosenByPerson ? null : defaultRoomPane(i.widgetCount), decided: true };
}

/**
 * Which segment of the switch is current. The chat pane wins when it is the one
 * shown; otherwise the route decides, because the column beside the chat is
 * whatever the route renders.
 */
export function switchSegment(pane: RoomPane, view: IncidentTab): PaneSegment {
  if (pane === 'chat') return 'chat';
  if (view === 'canvas') return 'canvas';
  if (view === 'context') return 'context';
  return 'more';
}

/**
 * The views behind "More", in the order the pane switch lists them (a route, so each is a real
 * link). Status stays a route for one release (it lands on Comms) and is not listed.
 */
export const MORE_VIEWS = [
  { view: 'postmortem', label: 'Postmortem' },
  { view: 'comms', label: 'Comms' },
] as const;

// ---------------------------------------------------------------------------
// The header
// ---------------------------------------------------------------------------

/** The least header width that holds the whole one-row header (research R4, senior review 17). */
export const HEADER_ONE_ROW_MIN_WIDTH = 828;
/** From this width the back link keeps its word and the classification chip carries its words. */
export const HEADER_WIDE_MIN_WIDTH = 1000;
/** Under this width the header keeps only back, title, state pill and the menu. */
export const HEADER_PHONE_MAX_WIDTH = 720;

/**
 * How much the header carries at a width:
 *  - `wide`     (1000 and up, or unmeasured): the back link with its word, a classification chip.
 *  - `full`     (828 to 999): the whole row, back as an arrow, the votes chip as a count, the
 *    classification as one short word.
 *  - `compact`  (720 to 827): the same without the timer, which moves into the pill's popover.
 *  - `phone`    (under 720): back, title, state pill, one action and the menu. The action is a short
 *    Start while the room is idle, else Resolve (which is then the top of the pill's popover, never
 *    both), so each stays a visible control and the header one short row; the title gives way.
 */
export type HeaderDensity = 'wide' | 'full' | 'compact' | 'phone';

export function headerDensity(width: number): HeaderDensity {
  if (!(width > 0)) return 'wide';
  if (width >= HEADER_WIDE_MIN_WIDTH) return 'wide';
  if (width >= HEADER_ONE_ROW_MIN_WIDTH) return 'full';
  if (width >= HEADER_PHONE_MAX_WIDTH) return 'compact';
  return 'phone';
}
