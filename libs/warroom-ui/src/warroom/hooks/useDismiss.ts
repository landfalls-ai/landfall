// useDismiss — Escape + outside-click dismissal for an open popover
// (2026-09-21, the room bar). Shared by `RoomBar`'s three popovers and by
// `CrewFilter`'s compact chip panel, so every popover in the room bar closes
// the same two ways.
//
// The returned ref must wrap BOTH the trigger and the panel: a click on the
// trigger to close it would otherwise also read as an outside click and the
// two would cancel out. Nothing is subscribed while closed, and the hook
// no-ops without a `document`, so a static string render (the suite's only
// renderer) touches none of this.
import React from 'react';

export function useDismiss<T extends HTMLElement = HTMLDivElement>(open: boolean, close: () => void): React.RefObject<T> {
  const ref = React.useRef<T>(null);
  React.useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close();
    };
    const onDown = (e: MouseEvent): void => {
      const el = ref.current;
      if (el && e.target instanceof Node && !el.contains(e.target)) close();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open, close]);
  return ref;
}
