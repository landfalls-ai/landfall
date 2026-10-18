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

/** What `closeOnEscape` needs from the slot: the DOM's own two methods, so the
 * suite can test it with a stand-in (no jsdom in this repo). */
export interface DismissSlot {
  contains(other: unknown): boolean;
  querySelector(selector: string): { focus(): void } | null;
}

/**
 * Escape: close, and when focus was inside the slot (on the panel the press
 * closes, or on its trigger), hand it back to the trigger. Without this the
 * focused panel unmounted under the keyboard and focus fell to the page body,
 * so the next Tab started again from the top of the window (found live in the
 * Edge panel's People popover, 2026-10-18,
 * specs/20261018-ui-overhaul/verification-edge-live.md).
 */
export function closeOnEscape(slot: DismissSlot | null, active: unknown, close: () => void): void {
  const hadFocus = slot !== null && active !== null && active !== undefined && slot.contains(active);
  close();
  // Still mounted: React re-renders after this handler returns.
  if (hadFocus) slot.querySelector('[aria-haspopup]')?.focus();
}

export function useDismiss<T extends HTMLElement = HTMLDivElement>(open: boolean, close: () => void): React.RefObject<T> {
  const ref = React.useRef<T>(null);
  React.useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') closeOnEscape(ref.current, document.activeElement, close);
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
