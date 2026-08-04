// useLiveRoom — realtime war room (feature 021). Subscribes to the Socket.IO
// `/realtime` gateway and feeds pushed `incident.event`s straight into the
// TanStack Query caches: the timeline cache is patched in place (dedupe by seq)
// so the room updates the instant ANY investigator — central agent, teammate,
// or someone's edge agent — publishes something; edge presence/summary queries
// are invalidated on `edge.*` events so the "who's doing what" lane follows.
// Reconnects replay via `resync {sinceSeq}` (no loss).
//
// Task #251 extends this to the VETTING family. `context.*`/`claim.*` were
// already being fanned out here and already arriving on this socket — the
// panels just ignored them and polled twice a second instead. They are now
// invalidated on the push (see `../vettingRealtime`), and the polls they used
// to rely on become a *fallback* that runs only while this socket is down:
// `realtimeConnected` is published to the store on every connect/disconnect,
// and the queries read it. That keeps the "degrades gracefully when the gateway
// is unreachable" guarantee this file has always made, instead of trading a
// polling room for a silently-frozen one.
import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import { API_BASE, getAccessToken, type IncidentEvent } from '../../../api';
import { eventsKey } from './useIncidentEvents';
import { attentionKey } from './useAttention';
import { claimsKey } from './useAdmission';
import { pathsKey, vettingKey } from './useVetting';
import { vettingCachesFor, type VettingCache } from '../vettingRealtime';
import { useWarroomStore } from '../state/warroomStore';

const WS_BASE: string = (import.meta.env.VITE_WS_BASE as string | undefined) ?? API_BASE;
const WS_PATH: string | undefined = import.meta.env.VITE_WS_PATH as string | undefined;

export function useLiveRoom(slug: string, incident: string): void {
  const queryClient = useQueryClient();
  const setRealtimeConnected = useWarroomStore((s) => s.setRealtimeConnected);

  useEffect(() => {
    let lastSeq = -1;
    const socket = io(`${WS_BASE}/realtime`, {
      transports: ['websocket'],
      auth: { token: getAccessToken() ?? '', slug },
      ...(WS_PATH ? { path: WS_PATH } : {}),
    });

    /** Query keys for the caches `vettingCachesFor` names. */
    const keyFor = (cache: VettingCache): readonly unknown[] => {
      switch (cache) {
        case 'vetting':
          return vettingKey(slug, incident);
        case 'paths':
          return pathsKey(slug, incident);
        case 'claims':
          return claimsKey(slug, incident);
        case 'attention':
          return attentionKey(slug, incident);
      }
    };

    socket.on('connect', () => {
      setRealtimeConnected(true);
      if (lastSeq >= 0) {
        socket.emit('resync', { incidentId: incident, sinceSeq: lastSeq });
      } else {
        socket.emit('incident.subscribe', { incidentId: incident });
      }
      // A reconnect may have missed appends entirely: `resync` replays them
      // onto the timeline, but a vetting vote that landed while the socket was
      // down leaves the projections stale with no poll running any more. One
      // refetch on every connect closes that window.
      for (const cache of ['vetting', 'paths', 'claims', 'attention'] as const) {
        void queryClient.invalidateQueries({ queryKey: keyFor(cache) });
      }
    });

    const onDisconnected = (): void => setRealtimeConnected(false);
    socket.on('disconnect', onDisconnected);
    socket.on('connect_error', onDisconnected);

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

      // 029/034: the vetting family. The mapping is a pure function so it can
      // be tested exhaustively without a socket (see `../vettingRealtime`).
      for (const cache of vettingCachesFor(evt.type)) {
        void queryClient.invalidateQueries({ queryKey: keyFor(cache) });
      }
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      // Unmounting is not "the gateway is down" — but the queries this flag
      // gates are unmounting with us, and leaving it true would tell the NEXT
      // room it is connected before its own socket has opened.
      setRealtimeConnected(false);
    };
  }, [slug, incident, queryClient, setRealtimeConnected]);
}
