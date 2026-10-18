// Layers that handle their own Escape. specs/20261018-ui-overhaul (review of
// Phase 1, finding 2).
//
// Radix listens for Escape on `document` in the capture phase and the top-most
// Radix layer dismisses itself. A hand-rolled layer (the ds `Menu`, `SidePanel`,
// the room header's severity, resolve and category popovers) handles Escape in
// the bubble phase, after Radix has already closed the dialog around it, so a
// person who presses Esc to close a menu inside a Drawer would lose the whole
// form. The rule: a hand-rolled layer inside a Radix layer marks its root with
// `data-ds-layer` while it is open (the ds `Menu` list carries `.ds-menu`), and
// `Modal`, `Drawer` and `Popover` pass `escapeThisLayer` as their `onEscapeKeyDown`,
// which starts with `yieldEscapeToInnerLayer`, so the Radix layer yields and the inner layer closes first.
// The marked layer must close itself on Escape.
//
// The other way round: a Radix layer (an InfoTip, a Popover) inside a
// hand-rolled one (the second brain's Connect dialog, a SidePanel). Radix closes
// the tip, and the key then bubbles on to the hand-rolled layer, which closed too.
// `escapeThisLayer` stops the key once a ds Radix layer has taken it.

/** What marks an open, hand-rolled layer that owns its own Escape. */
export const INNER_LAYER_SELECTOR = '.ds-menu, [data-ds-layer]';

/** True when `target` is, or sits inside, an open hand-rolled layer. */
export function isInsideInnerLayer(target: EventTarget | null): boolean {
  const el = target as { closest?: (selector: string) => unknown } | null;
  return typeof el?.closest === 'function' && el.closest(INNER_LAYER_SELECTOR) != null;
}

/**
 * For a Radix content's `onEscapeKeyDown`: when the key went to an inner layer,
 * `preventDefault()` so Radix does not dismiss; that layer's own handler closes
 * itself next.
 */
export function yieldEscapeToInnerLayer(event: KeyboardEvent): void {
  if (isInsideInnerLayer(event.target)) event.preventDefault();
}

/**
 * For a ds Radix layer's `onEscapeKeyDown`: yield to an inner layer as above;
 * otherwise this layer closes, and the key stops here so a hand-rolled layer
 * around it does not close as well. True when this layer closes.
 */
export function escapeThisLayer(event: KeyboardEvent): boolean {
  yieldEscapeToInnerLayer(event);
  if (event.defaultPrevented) return false;
  event.stopPropagation();
  return true;
}
