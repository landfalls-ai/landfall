// sharedLayout — feature 20260921-190000 (shared canvas wall). The fold over
// the timeline that finds the LATEST arrangement shared for a scope, the
// `pinnedWidgetSeqs`-shaped precedent (`@landfall/widget-catalog`): a pure
// function over the raw events array, called from wherever already has that
// array — no new prop threading, since `CanvasPanel` already receives
// `events` (`hooks/useSharedLayout.ts` is where this actually gets called).
import { sanitizeLayout, type CanvasLayout } from './canvasLayout';

export interface SharedLayout {
  /** The event's own seq — the adoption record's currency (`layoutAdoption.ts`). */
  seq: number;
  layout: CanvasLayout;
  /** Server-stamped at append time; absent only for a row from before this
   * feature's stamping applied to it (never true once this ships, kept
   * optional so a malformed or historical row cannot crash a reader). */
  sharedBy?: string;
}

/**
 * The latest `canvas.layout.saved` for `scope`, or `null` when none exists —
 * distinct from "there is one but it can't be parsed" (also `null`, skipped
 * rather than thrown on: a corrupt or hostile row must not crash the fold).
 *
 * A KNOWN LIMIT, stated rather than solved: `events` here is whatever array
 * the caller has, and `CanvasPanel`'s is a paginated window
 * (`useIncidentEvents`'s first page, then `sinceSeq` polling), not the whole
 * timeline. A share whose seq falls outside a fresh viewer's first page is
 * invisible to them until shared again — the same safe no-op as "nothing has
 * ever been shared for this scope." Building a dedicated read to close this
 * would add server surface this feature has no other need for; recorded in
 * `data-model.md`/`research.md` R13 rather than solved here.
 */
export function latestSharedLayout(
  events: readonly { type: string; seq?: number; payload?: Record<string, unknown> | null }[],
  scope: string,
): SharedLayout | null {
  let best: SharedLayout | null = null;
  for (const e of events) {
    if (e.type !== 'canvas.layout.saved') continue;
    if (typeof e.seq !== 'number') continue;
    if (best && e.seq <= best.seq) continue;
    const p = e.payload;
    if (!p || p.scope !== scope) continue;
    // The server's own schema already refuses anything short of a well-formed
    // `{ v: 1, ... }` at append time, so a row on the timeline should always
    // look like this — checked anyway rather than trusted, so a corrupt or
    // hostile row is SKIPPED (an earlier genuinely-valid share, if any, still
    // wins) instead of silently counting as "the latest share is empty."
    const raw = p.layout;
    if (!raw || typeof raw !== 'object' || (raw as { v?: unknown }).v !== 1) continue;
    // Already-parsed JSON (a timeline row, never a JSON string) — the SAME
    // sanitizing `loadLayout` applies to its own localStorage string, so the
    // two paths cannot drift on what counts as a valid layout.
    const layout = sanitizeLayout(raw);
    const sharedBy = typeof p.displayName === 'string' ? p.displayName : undefined;
    best = { seq: e.seq, layout, sharedBy };
  }
  return best;
}
