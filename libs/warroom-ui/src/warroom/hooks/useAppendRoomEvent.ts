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
import { appendIncidentEvent, getIncidentEvents, type IncidentEvent } from '../../api/incidents';
import { nextExpectedSeq } from './eventsPolling';
import { eventsKey } from './useIncidentEvents';

// The seq the next append must claim: one past the highest CONFIRMED cached
// seq (an optimistic `pending` echo is skipped) — the same rule the composer
// uses, so a reaction sent while a message is still in flight claims the
// right slot.
export { nextExpectedSeq };

/** `fetchJson` throws a plain Error carrying the server's message; the seq
 * conflict is recognised by its wording, the same heuristic `useHumanEvent`
 * uses. */
export function isSeqConflict(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /409|conflict|seq/i.test(msg);
}

export interface AppendDeps {
  /** The cached timeline (no request). */
  readCached: () => readonly IncidentEvent[] | undefined;
  /** The live tail, used only after a conflict. */
  refetch: () => Promise<readonly IncidentEvent[]>;
  append: (type: string, expectedSeq: number, payload: Record<string, unknown>) => Promise<unknown>;
}

/**
 * Append `type` with `payload` at the cached tail; on a seq conflict refetch
 * and retry exactly once. Pure over its dependencies so it is testable
 * without React or a network.
 */
export async function appendWithRetry(
  deps: AppendDeps,
  type: string,
  payload: Record<string, unknown>,
): Promise<void> {
  try {
    await deps.append(type, nextExpectedSeq(deps.readCached()), payload);
  } catch (first) {
    if (!isSeqConflict(first)) throw first;
    const fresh = await deps.refetch();
    await deps.append(type, nextExpectedSeq(fresh), payload);
  }
}

export function useAppendRoomEvent(
  slug: string,
  incident: string,
): { append: (type: string, payload: Record<string, unknown>) => Promise<void>; pending: boolean; error: string | null } {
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
        () => undefined,
        () => undefined,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [slug, incident],
  );
  return { append, pending: mutation.isPending, error: mutation.error ? mutation.error.message : null };
}
