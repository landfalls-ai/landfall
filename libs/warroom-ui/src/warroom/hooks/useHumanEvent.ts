// useHumanEvent — feature 20260817-095429. ONE mutation shape for the human
// decision events this feature adds (resolve/reopen, pin/unpin, applied
// externally): read the current tail seq, append, and on a seq conflict
// (someone else wrote first) refetch and retry ONCE, mirroring
// `useComposer.ts`. A conflict that survives the retry surfaces as a human
// sentence — for a status change that means "someone else changed it,
// refreshed" — and the events cache is invalidated either way so the view
// re-folds from the truth.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getIncidentEvents } from '../../api/incidents';
import { eventsKey } from './useIncidentEvents';

export type HumanEventFn = (expectedSeq: number) => Promise<unknown>;

export function useHumanEvent(
  slug: string,
  incident: string,
): {
  /** Resolves `true` once the event is appended, `false` when it was refused
   * (the reason is in `error`). Never rejects. */
  run: (fn: HumanEventFn) => Promise<boolean>;
  pending: boolean;
  error: string | null;
} {
  const queryClient = useQueryClient();
  const attempt = async (fn: HumanEventFn): Promise<void> => {
    const events = await getIncidentEvents(slug, incident);
    const expectedSeq = events.length ? Math.max(...events.map((e) => e.seq ?? 0)) + 1 : 0;
    await fn(expectedSeq);
  };
  const mutation = useMutation({
    mutationFn: async (fn: HumanEventFn) => {
      try {
        await attempt(fn);
      } catch (first) {
        const msg = first instanceof Error ? first.message : String(first);
        // Only a seq conflict is worth retrying; a 403 (edge principal) or a
        // 400 is a real answer.
        if (!/409|conflict|seq/i.test(msg)) throw first;
        try {
          await attempt(fn);
        } catch {
          throw new Error('changed by someone else, refreshed');
        }
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: eventsKey(slug, incident) });
      // The header pill / LIVE marker / Status page read the projected state
      // (`useIncidentMeta`), a separate cache: a resolve must refresh it too, or
      // the pill keeps saying "open" until a reload (seen live on Landfall 51).
      void queryClient.invalidateQueries({ queryKey: ['incident-state', slug, incident] });
    },
  });
  return {
    run: (fn) => mutation.mutateAsync(fn).then(() => true, () => false),
    pending: mutation.isPending,
    error: mutation.error ? mutation.error.message : null,
  };
}
