// useFocusAfterRemoval: where a keyboard user's focus goes when the row they just removed is gone.
//
// A row's destructive action (revoke, archive, delete) is asked from its "..." menu, and the dialog
// that asks hands focus back to that menu button when it closes. After a successful removal the
// row, and with it that button, no longer exists, so focus fell to <body> and the next Tab started
// at the top of the page (specs/20261018-ui-overhaul review of phase 4, finding 24). This puts it
// on the menu button of the row that took the removed row's place, else the last row's, else the
// list's own region or the section's first control, so a person clearing several rows keeps their
// place. A row that is still there after the action keeps the dialog's own focus return, which
// already works.
import { useCallback, useEffect, useRef, useState } from 'react';

/** The first control to try when no row is left: the table's scroll region, then any control in the section. */
export const FOCUS_FALLBACKS: readonly string[] = ['.ds-table-scroll', 'input:not([disabled])', 'button:not([disabled])'];

interface Focusable {
  focus(): void;
}
/** What an element answers; an `HTMLElement` is one, and so is a test double. */
interface Queryable {
  querySelectorAll(selector: string): ArrayLike<unknown>;
  querySelector(selector: string): unknown;
}

/**
 * Focuses the trigger at `index` among `triggerSelector` matches (clamped to the last one), else the
 * first of `fallbacks` that exists. Returns what it focused. A host that cannot answer the selector
 * (the string-only test host) focuses nothing instead of throwing.
 */
export function focusNearest(
  root: Queryable | null,
  triggerSelector: string,
  index: number,
  fallbacks: readonly string[] = FOCUS_FALLBACKS,
): Focusable | null {
  if (!root) return null;
  try {
    const triggers = Array.from(root.querySelectorAll(triggerSelector)) as Focusable[];
    let target: Focusable | null = triggers.length > 0 ? triggers[Math.min(Math.max(index, 0), triggers.length - 1)] : null;
    for (const selector of fallbacks) {
      if (target) break;
      target = (root.querySelector(selector) as Focusable | null) ?? null;
    }
    target?.focus();
    return target;
  } catch {
    return null;
  }
}

/**
 * `ids` are the rows that have a menu button, in the order they are drawn. Call the returned function
 * with the id being removed when the person confirms; focus moves once that id has left `ids` and
 * `blocked` (the confirm dialog) is false.
 */
export function useFocusAfterRemoval(
  rootRef: { current: Queryable | null },
  ids: readonly string[],
  triggerSelector: string,
  blocked = false,
): (id: string) => void {
  const [pending, setPending] = useState<{ id: string; index: number } | null>(null);
  const idsRef = useRef(ids);
  idsRef.current = ids;

  useEffect(() => {
    if (!pending || blocked || ids.includes(pending.id)) return;
    focusNearest(rootRef.current, triggerSelector, pending.index);
    setPending(null);
  }, [pending, blocked, ids, rootRef, triggerSelector]);

  return useCallback((id: string) => setPending({ id, index: idsRef.current.indexOf(id) }), []);
}
