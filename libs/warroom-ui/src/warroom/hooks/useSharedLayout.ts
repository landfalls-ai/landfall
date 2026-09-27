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
import {
  adoptShared,
  adoptionKey,
  decideAdoption,
  justShared,
  keepMine as keepMineTransition,
  loadAdoption,
  markDiverged,
  saveAdoption,
  type LayoutAdoption,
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
  const [adoption, setAdoption] = React.useState<LayoutAdoption>(() => loadAdoption(key));
  // Mirrors `useCanvasLayout`'s own key-change reload: switching scope (the
  // shared wall <-> a sub-investigation) must not carry the WRONG scope's
  // adoption record across — found by the senior design review.
  React.useEffect(() => {
    setAdoption(loadAdoption(key));
  }, [key]);
  const persist = React.useCallback(
    (next: LayoutAdoption) => {
      setAdoption(next);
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
    // already the OTHER effect's job below. This effect reacts to exactly two
    // things: a fold result changing, or an adoption record changing — nothing else.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adoption, shared]);

  const pendingShare: PendingShare | null =
    adoption.state === 'own' && shared && shared.seq > adoption.seq ? { seq: shared.seq, sharedBy: shared.sharedBy } : null;

  const move: CanvasLayoutApi['move'] = (ids, fromId, toId) => {
    if (adoption.state === 'following') persist(markDiverged(adoption));
    cardLayout.move(ids, fromId, toId);
  };
  const resize: CanvasLayoutApi['resize'] = (id, size) => {
    if (adoption.state === 'following') persist(markDiverged(adoption));
    cardLayout.resize(id, size);
  };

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
    reset: cardLayout.reset,
    snapshot: cardLayout.snapshot,
    replaceAll: cardLayout.replaceAll,
    share,
    sharing: roomAppend.pending,
    error: shareError,
    pendingShare,
    adopt,
    keepMine,
  };
}
