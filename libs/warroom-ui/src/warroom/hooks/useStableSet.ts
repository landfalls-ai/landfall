// useStableSet, a fix to the review of specs/20261018-ui-overhaul (Phase 2, finding 12).
//
// `useVetting` and `useAdmission` build a NEW Set on every render of the host (`new Set(...)`),
// so a memo keyed on one recomputes every time the host renders, whatever changed. This keeps
// the same instance while the members are unchanged, which makes the set usable as a memo key.
import React from 'react';

/** The same members, in any order. */
export function sameMembers<T>(a: ReadonlySet<T> | undefined, b: ReadonlySet<T> | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

/** The previous instance while `next` has the same members, else `next`. */
export function useStableSet<S extends ReadonlySet<unknown>>(next: S | undefined): S | undefined {
  const ref = React.useRef(next);
  if (!sameMembers(ref.current, next)) ref.current = next;
  return ref.current;
}
