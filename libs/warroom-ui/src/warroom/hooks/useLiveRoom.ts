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
import { apiBase } from '../../api/client';
import { warRoomHost } from '../../host';
import { type IncidentEvent } from '../../api/incidents';
import { eventsKey } from './useIncidentEvents';
import { attentionKey } from './useAttention';
import { claimsKey } from './useAdmission';
import { pathsKey, vettingKey } from './useVetting';
import { governanceKey } from '../../governance/useGovernance';
import { voicePartialKey, voiceSummaryKey, type VoicePartial } from './useVoice';
import { vettingCachesFor, type VettingCache } from '../vettingRealtime';
import { useWarroomStore } from '../state/warroomStore';

// The realtime endpoint comes from the HOST, not from `import.meta.env`
// (Landfall Edge T015b). Read per call rather than captured in a module
// constant: a module constant is evaluated at IMPORT time, which for the Edge
// panel is before sign-in has told it which control plane it is talking to.
// `apps/web` passes the same VITE_WS_BASE/VITE_WS_PATH values it always read,
// so its behaviour is unchanged.
const wsBase = (): string => warRoomHost().wsBase ?? apiBase();
const wsPath = (): string | undefined => warRoomHost().wsPath;

export function useLiveRoom(slug: string, incident: string): void {
  const queryClient = useQueryClient();
  const setRealtimeConnected = useWarroomStore((s) => s.setRealtimeConnected);

  useEffect(() => {
    let lastSeq = -1;
    let connectedBefore = false;
    const socket = io(`${wsBase()}/realtime`, {
      transports: ['websocket'],
      auth: { token: warRoomHost().getAccessToken() ?? '', slug },
      ...((): { path?: string } => { const p = wsPath(); return p ? { path: p } : {}; })(),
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
        case 'governance':
          return governanceKey(slug, incident);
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
      // refetch on every RE-connect closes that window. The first connect is
      // skipped: the hooks have just fetched (or are fetching) the same five
      // caches on mount, and invalidating them here doubled every room open
      // (the 2026-09-03 error sweep counted the bundle three times per open).
      if (connectedBefore) {
        for (const cache of ['vetting', 'paths', 'claims', 'attention', 'governance'] as const) {
          void queryClient.invalidateQueries({ queryKey: keyFor(cache) });
        }
      }
      connectedBefore = true;
    });

    const onDisconnected = (): void => setRealtimeConnected(false);
    socket.on('disconnect', onDisconnected);
    socket.on('connect_error', onDisconnected);

    // #1030: the gateway rejects a subscribe (unknown workspace slug, a
    // forbidden edge scope, a bad session) with an `error` payload — the
    // socket itself stays connected at the transport level, it just never
    // joins the incident room. This used to go completely unheard: `connect`
    // had already flipped realtimeConnected true, so the room looked live
    // while zero events (and zero voice.partial/voice.segment updates) ever
    // arrived, with no fallback poll ever kicking in because nothing told it
    // to. Treat a rejection the same as a disconnect (fallback polling
    // engages, the "live" badge stops lying) and log it so the actual reason
    // — e.g. "Unknown workspace" — is visible instead of silently swallowed.
    socket.on('error', (err: { code?: string; message?: string } | undefined) => {
      setRealtimeConnected(false);
      // eslint-disable-next-line no-console
      console.error(`[realtime] subscribe rejected for ${slug}/${incident}:`, err);
    });

    // #1030: the live, still-being-spoken transcription hypothesis (feature
    // 048) — ephemeral, held only in this cache, never part of the timeline.
    socket.on('voice.partial', (partial: VoicePartial & { incidentId?: string }) => {
      if (!partial || (partial.incidentId && partial.incidentId !== incident)) return;
      queryClient.setQueryData(voicePartialKey(slug, incident), partial);
    });

    // Feature 116 (US3): presence moved OFF the durable timeline, so the
    // `edge.*` invalidation below no longer fires on a heartbeat — this is
    // its live replacement. Invalidate-and-refetch rather than writing the
    // payload straight into the cache (unlike `voice.partial` above): the
    // server (`EdgeService.getPresence`) is the one place that already knows
    // how to fall back to durable join/left identity when the live store is
    // unreachable, and refetching through it keeps that single source of
    // truth rather than trusting a broadcast payload as authoritative.
    socket.on('presence.updated', (evt: { incidentId?: string } | undefined) => {
      if (evt?.incidentId && evt.incidentId !== incident) return;
      void queryClient.invalidateQueries({ queryKey: ['edge-presence', slug, incident] });
      void queryClient.invalidateQueries({ queryKey: ['edge-summary', slug, incident] });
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

      // #1030: a finalized segment replaces whatever partial was standing in
      // for it, and the read-only transcript refetches on its own — no more
      // waiting on someone to remember to click "Refresh transcript".
      if (evt.type === 'voice.segment') {
        queryClient.setQueryData(voicePartialKey(slug, incident), null);
        void queryClient.invalidateQueries({ queryKey: voiceSummaryKey(slug, incident) });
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
