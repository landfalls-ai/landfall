// useLiveRoom — realtime war room (feature 021). Subscribes to the Socket.IO
// `/realtime` gateway and feeds pushed `incident.event`s straight into the
// TanStack Query caches: the timeline cache is patched in place (dedupe by seq)
// so the room updates the instant ANY investigator — central agent, teammate,
// or someone's edge agent — publishes something; edge presence/summary queries
// are invalidated on `edge.*` events so the "who's doing what" lane follows.
// The existing polls stay as fallback, so the page degrades gracefully when the
// gateway is unreachable. Reconnects replay via `resync {sinceSeq}` (no loss).
import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import { API_BASE, getAccessToken, type IncidentEvent } from '../../../api';
import { eventsKey } from './useIncidentEvents';

const WS_BASE: string = (import.meta.env.VITE_WS_BASE as string | undefined) ?? API_BASE;
const WS_PATH: string | undefined = import.meta.env.VITE_WS_PATH as string | undefined;

export function useLiveRoom(slug: string, incident: string): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    let lastSeq = -1;
    const socket = io(`${WS_BASE}/realtime`, {
      transports: ['websocket'],
      auth: { token: getAccessToken() ?? '', slug },
      ...(WS_PATH ? { path: WS_PATH } : {}),
    });

    socket.on('connect', () => {
      if (lastSeq >= 0) {
        socket.emit('resync', { incidentId: incident, sinceSeq: lastSeq });
      } else {
        socket.emit('incident.subscribe', { incidentId: incident });
      }
    });

    socket.on('incident.event', (evt: IncidentEvent & { incidentId?: string }) => {
      if (!evt || (evt.incidentId && evt.incidentId !== incident)) return;
      if (typeof evt.seq === 'number' && evt.seq > lastSeq) lastSeq = evt.seq;

      queryClient.setQueryData<IncidentEvent[]>(eventsKey(slug, incident), (prev) => {
        const current = prev ?? [];
        if (typeof evt.seq === 'number' && current.some((e) => e.seq === evt.seq)) {
          return current;
        }
        return [...current, evt].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
      });

      if (evt.type?.startsWith('edge.')) {
        void queryClient.invalidateQueries({ queryKey: ['edge-presence', slug, incident] });
        void queryClient.invalidateQueries({ queryKey: ['edge-summary', slug, incident] });
      }
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [slug, incident, queryClient]);
}
