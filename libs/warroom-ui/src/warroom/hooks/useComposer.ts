import { useMutation, useQueryClient } from '@tanstack/react-query';
import { appendIncidentEvent, getIncidentEvents } from '../../api/incidents';
import { eventsKey } from './useIncidentEvents';

/**
 * The chat composer appends a `chat.message` event to the incident timeline
 * (optimistic concurrency via expectedSeq; on a 409 seq conflict we refetch
 * and retry once). Unknown event types are ignored by the state fold, so the
 * message lives purely on the timeline — which IS the room's chat history.
 */
export function useComposer(
  slug: string,
  incident: string,
): { send: (text: string) => void; sending: boolean } {
  const queryClient = useQueryClient();

  const append = async (text: string): Promise<void> => {
    const attempt = async (): Promise<void> => {
      const events = await getIncidentEvents(slug, incident);
      const expectedSeq = events.length
        ? Math.max(...events.map((e) => e.seq ?? 0)) + 1
        : 0;
      await appendIncidentEvent(slug, incident, {
        type: 'chat.message',
        expectedSeq,
        payload: { text },
      });
    };
    try {
      await attempt();
    } catch {
      await attempt(); // one retry on seq conflict
    }
  };

  const mutation = useMutation({
    mutationFn: append,
    onSettled: () => queryClient.invalidateQueries({ queryKey: eventsKey(slug, incident) }),
  });

  return { send: (text) => mutation.mutate(text), sending: mutation.isPending };
}
