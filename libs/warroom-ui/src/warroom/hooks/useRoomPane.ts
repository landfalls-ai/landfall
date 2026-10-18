// useRoomPane and useInRoomClass, specs/20261018-ui-overhaul (T034).
//
// Both are called by the two hosts of the room (the web app's `WarRoomPage` and the
// Edge panel's `IncidentPage`), so one-pane mode behaves the same in each.
import React from 'react';
import type { IncidentTab } from '../../shared/IncidentSubTabs';
import { paneOnLoad, paneOnRoute } from '../roomLayout';
import { useWarroomStore } from '../state/warroomStore';

/** The class on `<html>` while a room is on screen; `shell.css` and `warroom.css` key off it. */
export const IN_ROOM_CLASS = 'wr-in-room';

const useIsomorphicLayoutEffect = typeof document === 'undefined' ? React.useEffect : React.useLayoutEffect;

/**
 * Marks the page as a war room for as long as the host is mounted. Under 720 px the
 * room's pane switch takes the bottom of the screen, so the global phone bar steps
 * aside (`html.wr-in-room .rail--phone` in `shell.css`) and the room fills the screen
 * (`html.wr-in-room .wr-root` in `warroom.css`). A layout effect, so the bar never
 * paints over the switch for a frame.
 */
export function useInRoomClass(): void {
  useIsomorphicLayoutEffect(() => {
    const el = document.documentElement;
    el.classList.add(IN_ROOM_CLASS);
    return () => el.classList.remove(IN_ROOM_CLASS);
  }, []);
}

/**
 * Keeps the store's `roomPane` in step with the route and picks the pane a room opens on.
 * `roomKey` names the room (its incident id), so moving to another room decides again.
 * The decisions are `paneOnRoute` and `paneOnLoad` in `roomLayout.ts`:
 *
 *  - A route that is not the canvas (Context, Postmortem, Comms, Status) is the context
 *    pane: following a link to it leaves the chat pane, because the person asked to go
 *    there ("review" on a staged finding in the chat is such a link).
 *  - Going back to the canvas route shows the canvas.
 *  - A room opened on the canvas route starts on the chat until its events arrive, then
 *    on the canvas when Beacon has built widgets and on the chat when it has not. That
 *    choice is made once per room; after it, the pane is the person's. A pane the person
 *    picked themselves on the pane switch (`roomPaneChosen`) is never replaced by it,
 *    including a tap made before the events arrived.
 *
 * Two-pane mode ignores the pane, so none of this is visible above 880 px.
 */
export function useRoomPane(roomKey: string, view: IncidentTab, loaded: boolean, widgetCount: number): void {
  const setRoomPane = useWarroomStore((s) => s.setRoomPane);
  const resetPaneChoice = useWarroomStore((s) => s.resetPaneChoice);
  const keyRef = React.useRef<string | null>(null);
  const previous = React.useRef<IncidentTab | null>(null);
  const decided = React.useRef(false);

  React.useEffect(() => {
    if (keyRef.current !== roomKey) {
      // Another room: decide its opening pane afresh.
      keyRef.current = roomKey;
      previous.current = null;
      decided.current = false;
      resetPaneChoice();
    }
    const before = previous.current;
    previous.current = view;
    // Only the route decides here; the events are read by the effect below.
    const next = paneOnRoute({
      view,
      previous: before,
      decided: decided.current,
      loaded,
      widgetCount,
      chosenByPerson: useWarroomStore.getState().roomPaneChosen,
    });
    decided.current = next.decided;
    if (next.pane) setRoomPane(next.pane);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomKey, view, setRoomPane, resetPaneChoice]);

  React.useEffect(() => {
    const next = paneOnLoad({ view, decided: decided.current, loaded, widgetCount, chosenByPerson: useWarroomStore.getState().roomPaneChosen });
    decided.current = next.decided;
    if (next.pane) setRoomPane(next.pane);
  }, [loaded, widgetCount, view, setRoomPane]);
}
