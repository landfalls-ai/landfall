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
 * The pane a route lands on. Opening Canvas shows the canvas; Context and the
 * document tabs show the column beside the chat, which is the "context" pane; a
 * person on the chat pane who follows a link to the same view stays where they are.
 */
export function paneForView(view: IncidentTab, current: RoomPane): RoomPane {
  if (view === 'canvas') return current === 'chat' ? 'chat' : 'canvas';
  return current === 'chat' ? 'chat' : 'context';
}

/** The pane to open an unseen room on: the canvas when Beacon has built widgets, else the conversation. */
export function defaultRoomPane(widgetCount: number): RoomPane {
  return widgetCount > 0 ? 'canvas' : 'chat';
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

/** The views behind "More". Status stays a route for one release (it lands on Comms). */
export const MORE_VIEWS = ['postmortem', 'comms'] as const;

// ---------------------------------------------------------------------------
// The header
// ---------------------------------------------------------------------------

/** The least header width that holds the whole one-row header (research R4, senior review 17). */
export const HEADER_ONE_ROW_MIN_WIDTH = 828;
/** From this width the back link keeps its word and a classification chip fits in the row. */
export const HEADER_WIDE_MIN_WIDTH = 1000;
/** Under this width the header keeps only back, title, state pill and the menu. */
export const HEADER_PHONE_MAX_WIDTH = 720;

/**
 * How much the header carries at a width:
 *  - `wide`     (1000 and up, or unmeasured): the back link with its word, a classification chip.
 *  - `full`     (828 to 999): the whole row, back as an arrow, the votes chip as a count.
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
