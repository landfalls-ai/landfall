// useSharedLayout — feature 20260921-190000 (shared canvas wall). Wraps
// `useCanvasLayout` with the fold (`state/sharedLayout.ts`) and the adoption
// state machine (`state/layoutAdoption.ts`) so `CanvasPanel` gets one object
// shaped exactly like `CanvasLayoutApi` — `<CanvasWall layout={...}>` needs
// no change — PLUS the offer, the Share action, and the error a failed share
// surfaces.
import React from 'react';
import { MAX_SHARED_LAYOUT_ITEMS } from '@landfall/widget-catalog';
import type { IncidentEvent } from '../../api/incidents';
import { useCanvasLayout, type CanvasLayoutApi } from './useCanvasLayout';
import { useAppendRoomEvent } from './useAppendRoomEvent';
import { latestSharedLayout } from '../state/sharedLayout';
import { layoutKey, loadLayout } from '../state/canvasLayout';
import {
  adoptShared,
  adoptionKey,
  afterWallEdit,
  decideAdoption,
  justShared,
  keepMine as keepMineTransition,
  loadAdoption,
  resolveAdoption,
  saveAdoption,
  type LayoutAdoption,
  type WallEdit,
} from '../state/layoutAdoption';

export interface PendingShare {
  seq: number;
  sharedBy?: string;
}

export interface SharedLayoutApi extends CanvasLayoutApi {
  /** Publish the current arrangement (scoped to `ids`, the wall's current
   * sortable items) for every other viewer of this scope. Refuses locally,
   * before any request, past `MAX_SHARED_LAYOUT_ITEMS` — a clear inline
   * refusal beats a round-trip 400. */
  share: (ids: readonly string[]) => Promise<void>;
  /** A share is in flight. */
  sharing: boolean;
  /** The last share attempt's failure, as a sentence — a 400 over the size
   * bound, a 403 from a refused principal, or a 409 that failed its retry.
   * `null` once a later attempt succeeds or nothing has failed yet. */
  error: string | null;
  /** A share newer than this viewer's own arrangement, waiting on a choice.
   * `null` when there is nothing to decide (nothing shared, or already
   * `following`/dismissed). */
  pendingShare: PendingShare | null;
  /** The offer's "Use it". */
  adopt: () => void;
  /** The offer's "Keep mine" — dismisses without touching the rendered wall. */
  keepMine: () => void;
  /** The viewer deliberately changed which cards their wall holds (hid or
   * showed one, pinned or unpinned one). A viewer who had never touched the
   * wall now owns it, so a later share is offered instead of applied.
   * `move`/`resize`/`reset` above record their own edit; nothing else needs
   * to call this for them. */
  noteCurated: () => void;
}

export function useSharedLayout(
  slug: string,
  incident: string,
  scope: string,
  events: readonly IncidentEvent[],
): SharedLayoutApi {
  const cardLayout = useCanvasLayout(slug, incident, scope);
  const roomAppend = useAppendRoomEvent(slug, incident);

  const key = adoptionKey(slug, incident, scope);
  const storedLayoutKey = layoutKey(slug, incident, scope);
  // A wall arranged while this record still said `unset` (before sharing
  // existed, or on a build that did not record the edit) is the viewer's own:
  // `resolveAdoption` reads the stored layout as the proof.
  const read = (): LayoutAdoption => resolveAdoption(loadAdoption(key), loadLayout(storedLayoutKey));
  // The record carries the key it was read for. Switching scope (the shared
  // wall <-> a sub-investigation) must never let one scope's record decide
  // for another, and this used to be a reload in an effect: the render right
  // after the switch still held the OLD scope's record, and the decision
  // effect below ran on it against the NEW scope's share. Back from a
  // sub-investigation nobody had shared into (`unset`, seq -1), that read the
  // shared wall's share as news and applied it over the viewer's own
  // arrangement. Re-reading while rendering (React's "adjust state when a prop
  // changes" pattern) means no effect ever sees a mismatched pair.
  const [record, setRecord] = React.useState<{ key: string; adoption: LayoutAdoption }>(() => ({ key, adoption: read() }));
  let adoption = record.adoption;
  if (record.key !== key) {
    adoption = read();
    setRecord({ key, adoption });
  }
  // Write an inferred `own` down, so storage says what the wall already
  // behaves as. Only ever from `unset` to `own`; never overwrites an answer.
  React.useEffect(() => {
    const stored = loadAdoption(key);
    const resolved = resolveAdoption(stored, loadLayout(storedLayoutKey));
    if (resolved !== stored) saveAdoption(key, resolved);
  }, [key, storedLayoutKey]);
  const persist = React.useCallback(
    (next: LayoutAdoption) => {
      setRecord({ key, adoption: next });
      saveAdoption(key, next);
    },
    [key],
  );

  const shared = React.useMemo(() => latestSharedLayout(events, scope), [events, scope]);
  const [shareError, setShareError] = React.useState<string | null>(null);

  // One comparison, applied whenever the fold or the adoption record change —
  // the same single guard `decideAdoption` itself uses; this effect only acts
  // on what it decided.
  React.useEffect(() => {
    const decision = decideAdoption({ adoption, sharedSeq: shared?.seq ?? null });
    if (decision.apply && shared) cardLayout.replaceAll(shared.layout);
    if (decision.next !== adoption) persist(decision.next);
    // `cardLayout`/`persist` are deliberately NOT in this list. `cardLayout` is a
    // new object every time ITS OWN layout state changes — including from the
    // `replaceAll` call one line above — so including it would re-run this effect
    // off a change this effect itself caused, in a loop bounded only by
    // `decideAdoption`'s own no-op convergence (which the pure-function tests
    // prove, not this effect). `persist` only changes when `key` (the scope) does,
    // and a scope switch already hands this effect the new scope's record in the
    // same render (see `record` above). This effect reacts to exactly two
    // things: a fold result changing, or an adoption record changing — nothing else.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adoption, shared]);

  const pendingShare: PendingShare | null =
    adoption.state === 'own' && shared && shared.seq > adoption.seq ? { seq: shared.seq, sharedBy: shared.sharedBy } : null;

  // Every deliberate edit to the wall goes through here first. This used to
  // fire only for a `following` viewer, so a viewer who arranged their wall
  // before ever following a share stayed `unset` and the next share
  // overwrote their arrangement silently. `afterWallEdit` returns the same
  // object when nothing changes, so an `own` viewer's drag writes nothing.
  const claim = (edit: WallEdit): void => {
    const next = afterWallEdit(adoption, edit);
    if (next !== adoption) persist(next);
  };
  const move: CanvasLayoutApi['move'] = (ids, fromId, toId) => {
    claim('arrange');
    cardLayout.move(ids, fromId, toId);
  };
  const resize: CanvasLayoutApi['resize'] = (id, size) => {
    claim('arrange');
    cardLayout.resize(id, size);
  };
  // No caller today (`research.md` R14), which also said a Reset control must
  // count as the viewer's own arrangement the moment one exists.
  const reset: CanvasLayoutApi['reset'] = () => {
    claim('arrange');
    cardLayout.reset();
  };
  const noteCurated = (): void => claim('curate');

  const share = React.useCallback(
    async (ids: readonly string[]) => {
      const snapshot = cardLayout.snapshot(ids);
      if (snapshot.order.length > MAX_SHARED_LAYOUT_ITEMS) {
        setShareError(`Too many cards to share (max ${MAX_SHARED_LAYOUT_ITEMS}).`);
        return;
      }
      setShareError(null);
      // Automated review of #2273: this used to call the SWALLOWING `roomAppend.
      // append` and then read `roomAppend.error` afterward — a stale closure read.
      // `roomAppend` here is whichever object existed at the render that CREATED
      // this callback; a re-render caused by the mutation settling produces a NEW
      // `roomAppend` this already-running call can never see, so that read was
      // always one attempt behind (a fresh caller's first failure always read
      // `null`, contradicting exactly what this comment used to promise).
      // `appendOrThrow` rejects with the real error on the promise chain itself,
      // which a plain catch reads with no staleness possible.
      try {
        const event = await roomAppend.appendOrThrow('canvas.layout.saved', { scope, layout: snapshot });
        if (typeof event.seq !== 'number') {
          setShareError('Could not share the arrangement.');
          return;
        }
        // The sharer's own transition — unconditional, from the seq the append
        // itself returned. Never from re-reading the fold (this render's `events`
        // has not seen this write yet) and never from an author comparison (none
        // is available). Without this, `decideAdoption` would offer the sharer
        // their own share back the next time it runs.
        persist(justShared(event.seq));
      } catch (err) {
        setShareError(err instanceof Error ? err.message : 'Could not share the arrangement.');
      }
    },
    [cardLayout, roomAppend, scope, persist],
  );

  const adopt = React.useCallback(() => {
    if (!shared) return;
    cardLayout.replaceAll(shared.layout);
    persist(adoptShared(shared.seq));
  }, [shared, cardLayout, persist]);

  const keepMine = React.useCallback(() => {
    if (!shared) return;
    persist(keepMineTransition(shared.seq));
  }, [shared, persist]);

  return {
    order: cardLayout.order,
    sizeOf: cardLayout.sizeOf,
    move,
    resize,
    reset,
    snapshot: cardLayout.snapshot,
    replaceAll: cardLayout.replaceAll,
    share,
    sharing: roomAppend.pending,
    error: shareError,
    pendingShare,
    adopt,
    keepMine,
    noteCurated,
  };
}
