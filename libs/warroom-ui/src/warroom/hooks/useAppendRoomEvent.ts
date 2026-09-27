// useAppendRoomEvent — feature 20260921-101054-war-room-chat-context (FR-016,
// FR-020). One small append for the room's lightweight human events (a
// reaction, later a steer or an attachment): `expectedSeq` comes from the
// events ALREADY IN THE TANSTACK CACHE, so a click never re-downloads the
// timeline first (FR-020); only a 409 seq conflict refetches the tail and
// retries ONCE. Anything else (403 for an edge principal, 400 for a bad
// payload) is a real answer and surfaces as-is.
//
// `useHumanEvent.ts` keeps its own shape: it GETs the whole timeline before
// every append, which is right for a resolve (rare, must not race) and wrong
// for a reaction (frequent, cheap).
import { useCallback } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { appendIncidentEvent, getIncidentEvents, isSeqConflict, type IncidentEvent, type TimelineEvent } from '../../api/incidents';
import { nextExpectedSeq } from './eventsPolling';
import { eventsKey } from './useIncidentEvents';

// The seq the next append must claim: one past the highest CONFIRMED cached
// seq (an optimistic `pending` echo is skipped) — the same rule the composer
// uses, so a reaction sent while a message is still in flight claims the
// right slot.
export { nextExpectedSeq };

/**
 * 2026-09-21 review (non-blocking): this used to reimplement the check with
 * its own broader regex (`/409|conflict|seq/i`), which misreads an unrelated
 * validation error mentioning "seq" as a retryable conflict. `api/incidents.ts`
 * already exports the real one (`ApiRequestError.status === 409`, falling
 * back to the server's exact `expectedSeq stale`/`409` wording) — re-exported
 * here so every existing import of `isSeqConflict` from this module keeps
 * working unchanged.
 */
export { isSeqConflict };

export interface AppendDeps {
  /** The cached timeline (no request). */
  readCached: () => readonly IncidentEvent[] | undefined;
  /** The live tail, used only after a conflict. */
  refetch: () => Promise<readonly IncidentEvent[]>;
  append: (type: string, expectedSeq: number, payload: Record<string, unknown>) => Promise<TimelineEvent>;
}

/**
 * Append `type` with `payload` at the cached tail; on a seq conflict refetch
 * and retry exactly once. Pure over its dependencies so it is testable
 * without React or a network.
 *
 * Resolves with the APPENDED event (feature 20260921-190000) — this used to
 * discard it, which was fine for every caller until sharing a canvas
 * arrangement needed the server-assigned `seq` back immediately (the
 * sharer's own adoption-state transition, `state/layoutAdoption.ts`'s
 * `justShared`, has no other way to know it without re-reading the fold or
 * comparing an identity this library's host does not carry). The one
 * existing production caller (`RoomPanel.tsx`'s `void reaction.append(...)`)
 * already discards the resolved value, so widening it is safe for it.
 */
export async function appendWithRetry(
  deps: AppendDeps,
  type: string,
  payload: Record<string, unknown>,
): Promise<TimelineEvent> {
  try {
    return await deps.append(type, nextExpectedSeq(deps.readCached()), payload);
  } catch (first) {
    if (!isSeqConflict(first)) throw first;
    const fresh = await deps.refetch();
    return await deps.append(type, nextExpectedSeq(fresh), payload);
  }
}

export function useAppendRoomEvent(
  slug: string,
  incident: string,
): {
  append: (type: string, payload: Record<string, unknown>) => Promise<TimelineEvent | undefined>;
  /**
   * Automated review of #2273: `append` above swallows a failure to
   * `undefined` and expects the caller to read the REACTIVE `error` field
   * below instead — fine for a caller that reads it in its own render body
   * (`RoomPanel.tsx`'s `reaction.error`), wrong for a caller that reads it
   * inside an async function's closure AFTER an await. That closure captured
   * whichever `useAppendRoomEvent()` return value existed at the render that
   * CREATED the callback, not the one a later re-render produced once the
   * mutation actually settled — so `roomAppend.error` read there is always
   * one attempt stale, and a fresh caller's first failure always reads
   * `null`. `appendOrThrow` sidesteps the whole class of bug: the real
   * `Error` arrives on the promise chain itself, catchable directly at the
   * call site with no stale state to read.
   */
  appendOrThrow: (type: string, payload: Record<string, unknown>) => Promise<TimelineEvent>;
  pending: boolean;
  error: string | null;
} {
  const queryClient = useQueryClient();
  const key = eventsKey(slug, incident);
  const mutation = useMutation({
    mutationFn: ({ type, payload }: { type: string; payload: Record<string, unknown> }) =>
      appendWithRetry(
        {
          readCached: () => queryClient.getQueryData<IncidentEvent[]>(key),
          refetch: async () => {
            const events = await getIncidentEvents(slug, incident);
            queryClient.setQueryData<IncidentEvent[]>(key, events);
            return events;
          },
          append: (type, expectedSeq, payload) => appendIncidentEvent(slug, incident, { type, expectedSeq, payload }),
        },
        type,
        payload,
      ),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });
  const append = useCallback(
    (type: string, payload: Record<string, unknown>) =>
      mutation.mutateAsync({ type, payload }).then(
        (event) => event,
        () => undefined,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [slug, incident],
  );
  // `mutateAsync` itself already rejects with the real error — `append` above
  // is the one that swallows it. Deliberately not memoized: unlike reading
  // `.error` after the fact, catching THIS rejection is immune to staleness
  // regardless of whether this closure is recreated next render, because the
  // error value flows through the promise's own return channel, not through
  // a separately-read piece of external state.
  const appendOrThrow = (type: string, payload: Record<string, unknown>): Promise<TimelineEvent> =>
    mutation.mutateAsync({ type, payload });
  return { append, appendOrThrow, pending: mutation.isPending, error: mutation.error ? mutation.error.message : null };
}
