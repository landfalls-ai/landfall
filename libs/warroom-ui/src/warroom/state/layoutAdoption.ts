// layoutAdoption — feature 20260921-190000 (shared canvas wall). The client
// side answer to the spec's "three persisted states, not two": the raw
// `CanvasLayout` blob (`canvasLayout.ts`) cannot say WHY it holds what it
// holds — `loadLayout` returns the same empty value for a key nobody has
// ever written and one `reset()` wrote on purpose (in practice `reset()` has
// no caller today, but the same ambiguity is what would make "a viewer's own
// arrangement always wins" unbuildable the moment sharing exists: two states
// cannot tell "never arranged, adopt freely" from "arranged, on purpose,
// don't overwrite me"). This module is metadata ABOUT the layout blob, kept
// beside it under its own key; the blob itself is still the only thing that
// ever renders.
import type { CanvasLayout } from './canvasLayout';

const KEY_PREFIX = 'landfall.warroom.canvasLayoutAdoption';

export type AdoptionState = 'unset' | 'own' | 'following';

export interface LayoutAdoption {
  v: 1;
  state: AdoptionState;
  /**
   * For `following`: the shared seq currently being mirrored.
   * For `own`: the highest shared seq already seen or dismissed — only a
   * STRICTLY newer one is offered again.
   * For `unset`: unused. `-1`, which is safe: seq `0` is a real seq
   * (`incident.opened` occupies it in every incident), so it can never
   * collide with "there is nothing to compare yet."
   */
  seq: number;
}

export const DEFAULT_ADOPTION: LayoutAdoption = { v: 1, state: 'unset', seq: -1 };

export function adoptionKey(slug: string, incident: string, scope: string): string {
  return `${KEY_PREFIX}.${slug}.${incident}.${scope}`;
}

export function loadAdoption(key: string): LayoutAdoption {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return DEFAULT_ADOPTION;
    const parsed = JSON.parse(raw) as Partial<LayoutAdoption>;
    if (parsed.v !== 1) return DEFAULT_ADOPTION;
    if (parsed.state !== 'unset' && parsed.state !== 'own' && parsed.state !== 'following') return DEFAULT_ADOPTION;
    const seq = typeof parsed.seq === 'number' && Number.isFinite(parsed.seq) ? parsed.seq : -1;
    return { v: 1, state: parsed.state, seq };
  } catch {
    return DEFAULT_ADOPTION;
  }
}

export function saveAdoption(key: string, adoption: LayoutAdoption): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(adoption));
  } catch {
    // storage full or unavailable: a preference is best effort, never fatal
  }
}

export interface AdoptionDecision {
  /** Copy the shared arrangement into the viewer's own local layout NOW, silently. */
  apply: boolean;
  /** Show an unobtrusive "X shared a new arrangement" offer? Never true alongside `apply`. */
  offer: boolean;
  /** The adoption record to persist as a result of THIS decision (an explicit user
   * action — `adoptShared`/`keepMine`/`afterWallEdit`/`justShared` below — is a
   * SEPARATE transition, not something this function decides on its own). */
  next: LayoutAdoption;
}

/**
 * One comparison, used identically in every state — the fix for a gap the
 * senior design review found in an earlier draft, which handled `unset` and
 * `own` as separate cases with no explicit rule for "no share is visible yet"
 * or a read that is no newer than what this viewer already acted on. Both
 * must be safe no-ops everywhere, INCLUDING `following` — a momentarily stale
 * read (a scope switch reloading a shorter history, a cache reset) must never
 * "un-follow" a viewer who has not diverged.
 *
 * `sharedSeq` is `null` when no share exists yet for this scope (`sharedLayout.
 * ts`'s `latestSharedLayout` returned nothing) — including on the very first
 * render, before events have loaded at all. Only a share STRICTLY newer than
 * anything this record has already acted on changes anything.
 */
export function decideAdoption(input: { adoption: LayoutAdoption; sharedSeq: number | null }): AdoptionDecision {
  const { adoption, sharedSeq } = input;
  const isNews = sharedSeq !== null && sharedSeq > adoption.seq;
  if (!isNews) return { apply: false, offer: false, next: adoption };
  // `sharedSeq` is real (`isNews` implies not null) — TypeScript needs the assertion spelled out.
  const seq = sharedSeq as number;
  if (adoption.state === 'own') {
    // A deliberate arrangement (or an already-dismissed share) exists: never
    // silently overwrite it. Offer instead; nothing changes until the viewer acts.
    return { apply: false, offer: true, next: adoption };
  }
  // `unset` (nothing to lose — start from what the room already agreed on) or
  // `following` (keep mirroring transparently): apply silently, no interruption.
  // `unset` really does mean untouched: the first deliberate edit to the wall
  // makes it `own` (`afterWallEdit`), and so does a wall arranged before this
  // record existed (`resolveAdoption`), so neither reaches this line.
  return { apply: true, offer: false, next: { v: 1, state: 'following', seq } };
}

/** The offer's "Use it" action. */
export function adoptShared(sharedSeq: number): LayoutAdoption {
  return { v: 1, state: 'following', seq: sharedSeq };
}

/** The offer's "Keep mine" action — records this share as seen so it will not
 * be re-offered, without touching the viewer's own arrangement. */
export function keepMine(sharedSeq: number): LayoutAdoption {
  return { v: 1, state: 'own', seq: sharedSeq };
}

/**
 * What kind of deliberate thing the viewer just did to their own wall.
 *
 * - `arrange`: changed the order or a card's size (drag, resize, reset). These
 *   are exactly what a share would overwrite, so they are also the one moment
 *   a `following` viewer stops following: "the viewer's own arrangement always
 *   wins" has to fire here.
 * - `curate`: changed which cards the wall holds (hide, show, pin, unpin). A
 *   share never touches the hidden set or the pins, so a `following` viewer
 *   keeps mirroring the room's order through these.
 */
export type WallEdit = 'arrange' | 'curate';

/**
 * The adoption record after the viewer deliberately edits their wall.
 *
 * `unset` means "never touched this wall", which is the only reason a share is
 * allowed to land on it silently. Any deliberate edit ends that: the wall is
 * the viewer's own from then on, so a later share is OFFERED ("<name> shared a
 * new arrangement", Use it / Keep mine) instead of overwriting it. The seq
 * stays where it was, `-1` for a viewer who has seen no share, so the next one
 * counts as news and is offered. (Before this rule an `unset` viewer who
 * dragged a card stayed `unset`, and the next share replaced their arrangement
 * without a word.)
 *
 * `following` becomes `own` only on an `arrange` edit, at the SAME seq, so the
 * share just diverged from is not re-offered while a strictly newer one still
 * is. `own` is already the answer and never changes here. Returns the SAME
 * object when nothing changes, so a caller can skip the write.
 */
export function afterWallEdit(adoption: LayoutAdoption, edit: WallEdit): LayoutAdoption {
  if (adoption.state === 'unset') return { v: 1, state: 'own', seq: adoption.seq };
  if (adoption.state === 'following' && edit === 'arrange') return { v: 1, state: 'own', seq: adoption.seq };
  return adoption;
}

/**
 * The record to start from for one scope, given what storage holds for it.
 *
 * A stored layout that already carries an order or a size, under a record
 * that still says `unset`, is a wall the viewer arranged themselves: on a
 * build that did not yet record that edit, or before sharing existed at all.
 * Nothing else writes the layout while the record is `unset` (adopting a share
 * moves the record to `following` in the same step), so the layout itself is
 * the proof, and it is treated as `own` rather than as a blank wall a share
 * may overwrite. `own` and `following` already carry the viewer's answer and
 * come back unchanged (the same object).
 */
export function resolveAdoption(stored: LayoutAdoption, layout: CanvasLayout): LayoutAdoption {
  if (stored.state !== 'unset') return stored;
  const arranged = layout.order.length > 0 || Object.keys(layout.size).length > 0;
  return arranged ? { v: 1, state: 'own', seq: stored.seq } : stored;
}

/**
 * The SHARER's own transition, right after their own append succeeds —
 * unconditional, and never derived from re-reading the fold or comparing
 * identity (none is available anywhere in this library's host). Without
 * this, the sharer's own adoption state stays `own` (they just arranged the
 * wall) and the very next `decideAdoption` call would offer them their own
 * share back. `useSharedLayout.ts` calls this with the seq the append
 * response itself returns.
 */
export function justShared(sharedSeq: number): LayoutAdoption {
  return { v: 1, state: 'following', seq: sharedSeq };
}
