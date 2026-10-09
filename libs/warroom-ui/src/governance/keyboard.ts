// keyboard.ts — the ledger's shortcuts (spec 20260929-201526, FR-027;
// research R9). Pure: the component asks what a key means and does it.

export type LedgerKeyAction = { kind: 'focus'; key: string } | { kind: 'toggle-all' } | { kind: 'none' };

/** Whether a key event came from somewhere a person is typing. */
export function isTypingTarget(target: { tagName?: string; isContentEditable?: boolean } | null | undefined): boolean {
  if (!target) return false;
  const tag = (target.tagName ?? '').toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target.isContentEditable);
}

/**
 * What a key does, given the item keys in visual order and the focused one.
 * J/K move to the next/previous item row (staying put at the ends), E toggles
 * all. Enter is left to the row's own button. Modifiers and typing never
 * trigger a shortcut.
 */
export function ledgerKey(
  e: { key: string; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; target?: { tagName?: string; isContentEditable?: boolean } | null },
  keys: readonly string[],
  focused: string | null,
): LedgerKeyAction {
  if (e.altKey || e.ctrlKey || e.metaKey || isTypingTarget(e.target)) return { kind: 'none' };
  const k = e.key.toLowerCase();
  if (k === 'e') return { kind: 'toggle-all' };
  if (k !== 'j' && k !== 'k') return { kind: 'none' };
  if (keys.length === 0) return { kind: 'none' };
  const i = focused ? keys.indexOf(focused) : -1;
  if (i < 0) return { kind: 'focus', key: k === 'j' ? keys[0] : keys[keys.length - 1] };
  const next = k === 'j' ? Math.min(keys.length - 1, i + 1) : Math.max(0, i - 1);
  return { kind: 'focus', key: keys[next] };
}
