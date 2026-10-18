// useRoomPane and useInRoomClass, specs/20261018-ui-overhaul (T034).
//
// Both are called by the two hosts of the room (the web app's `WarRoomPage` and the
// Edge panel's `IncidentPage`), so one-pane mode behaves the same in each.
import React from 'react';
import type { IncidentTab } from '../../shared/IncidentSubTabs';
import { defaultRoomPane } from '../roomLayout';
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
 *
 *  - A route that is not the canvas (Context, Postmortem, Comms, Status) is the context
 *    pane: following a link to it leaves the chat pane, because the person asked to go
 *    there ("review" on a staged finding in the chat is such a link).
 *  - Going back to the canvas route shows the canvas.
 *  - A room opened on the canvas route starts on the chat until its events arrive, then
 *    on the canvas when Beacon has built widgets and on the chat when it has not. That
 *    choice is made once per room; after it, the pane is the person's.
 *
 * Two-pane mode ignores the pane, so none of this is visible above 880 px.
 */
export function useRoomPane(roomKey: string, view: IncidentTab, loaded: boolean, widgetCount: number): void {
  const setRoomPane = useWarroomStore((s) => s.setRoomPane);
  const keyRef = React.useRef<string | null>(null);
  const previous = React.useRef<IncidentTab | null>(null);
  const chosen = React.useRef(false);

  React.useEffect(() => {
    if (keyRef.current !== roomKey) {
      // Another room: decide its opening pane afresh.
      keyRef.current = roomKey;
      previous.current = null;
      chosen.current = false;
    }
    const before = previous.current;
    previous.current = view;
    if (view !== 'canvas') {
      chosen.current = true;
      setRoomPane('context');
    } else if (before !== null && before !== 'canvas') {
      chosen.current = true;
      setRoomPane('canvas');
    } else if (before === null && !chosen.current) {
      // First sight of the room on the canvas route: the conversation until the events say otherwise.
      setRoomPane(loaded ? defaultRoomPane(widgetCount) : 'chat');
      chosen.current = loaded;
    }
    // Only the route decides here; the events are read by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomKey, view, setRoomPane]);

  React.useEffect(() => {
    if (chosen.current || !loaded || view !== 'canvas') return;
    chosen.current = true;
    setRoomPane(defaultRoomPane(widgetCount));
  }, [loaded, widgetCount, view, setRoomPane]);
}
