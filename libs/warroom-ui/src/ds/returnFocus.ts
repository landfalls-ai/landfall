// Focus return for a dialog that has no Radix `Trigger`. specs/20261018-ui-overhaul (T020, T021).
//
// Radix Dialog returns focus on close by focusing its own `Dialog.Trigger`. `Modal`
// and `Drawer` are opened by an arbitrary button the caller owns (state in the
// caller, no `Trigger` in the tree), so Radix would have nothing to focus and
// focus would fall to <body>. This hook remembers the element that had focus at
// the moment the dialog opened and hands back an `onCloseAutoFocus` handler that
// restores it. It returns a no-op handler under `react-dom/server`, where there
// is no `document`.
//
// "Opened by the element that has focus": the opener is whatever holds focus
// during the render that flips `open` to true, so it is right when a click or a
// key press on the opener caused the open. A dialog opened from a timer, a socket
// event or an effect, with focus somewhere else, would remember the wrong element
// (or none). Such a caller must put focus on the intended element first.
// `AppRail`'s 80 ms hand-off from the More sheet to the organization switcher is
// such a caller: it is right only because the sheet has just returned focus to
// the More button.
import React from 'react';

export function useReturnFocus(open: boolean): (event: Event) => void {
  const opener = React.useRef<HTMLElement | null>(null);
  const wasOpen = React.useRef(false);

  // Read during the render that opens the dialog: the click that opened it has just
  // run, so the active element is the opener, before Radix moves focus inside.
  if (open && !wasOpen.current && typeof document !== 'undefined') {
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
  }
  wasOpen.current = open;

  return React.useCallback((event: Event) => {
    // Radix's own handler would focus the missing Trigger; this replaces it.
    event.preventDefault();
    const el = opener.current;
    opener.current = null;
    if (el && typeof document !== 'undefined' && document.contains(el)) el.focus();
  }, []);
}
