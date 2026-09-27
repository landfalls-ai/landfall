// useLiveRoom — realtime war room (feature 021). Subscribes to the live feed
// and feeds pushed `incident.event`s straight into the TanStack Query caches:
// the timeline cache is patched in place (dedupe by seq) so the room updates
// the instant ANY investigator — central agent, teammate, or someone's edge
// agent — publishes something; edge presence/summary queries are invalidated
// on `edge.*` events so the "who's doing what" lane follows. Reconnects
// replay via `resync {sinceSeq}` (no loss).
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
//
// WHERE THE FEED COMES FROM (specs/20260914-090029-edge-desktop-parity,
// transport-seam §1): the host's `transport.realtime()` when one is supplied
// (the Edge panel, whose daemon long-polls its mirror), otherwise
// `socket.io-client` loaded lazily by `socketIoRealtime.ts` (apps/web). The
// wiring below is the same for both and lives in `wireRoom`, a plain function
// with no React in it, so it can be driven by a fake connection in a test.
import { useEffect } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { warRoomHost, type RealtimeConnection } from '../../host';
import { type IncidentEvent } from '../../api/incidents';
import { eventsKey } from './useIncidentEvents';
import { attentionKey } from './useAttention';
import { claimsKey } from './useAdmission';
import { pathsKey, vettingKey } from './useVetting';
import { governanceKey } from '../../governance/useGovernance';
import { voicePartialKey, voiceSummaryKey, type VoicePartial } from './useVoice';
import { vettingCachesFor, type VettingCache } from '../vettingRealtime';
import { useWarroomStore } from '../state/warroomStore';
import { socketIoRealtime } from './socketIoRealtime';
import { roomSourcesKey } from './useRoomSources';
import { incidentStateKey } from './useIncidentMeta';
import { changesIncidentState } from './roomPolling';

// ---- web viewer presence (feature 20260921-101054, research R1) -----------
//
// A member with the room open counts as present (FR-002). The heartbeat goes
// through the host's `presence` capability, which `apps/web` wires to the two
// member routes and the Edge panel leaves absent (its viewer is the daemon's
// join). One id per TAB, minted once per page load, so two tabs of one member
// are two store entries the roster folds to one person.

/** Heartbeat cadence: under the store's 45 s staleness window
 * (`DEFAULT_STALE_MS`, libs/edge-consolidation/src/types.ts). */
export const PRESENCE_HEARTBEAT_MS = 30_000;

const TAB_ID_KEY = 'landfall.presence.tabId';
let tabIdMemo: string | undefined;

function randomId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** The id this tab presents itself under. `sessionStorage` when there is one
 * (it survives a reload, and is per tab by definition); a module value
 * otherwise, which is what a static render or a test gets. */
export function presenceTabId(): string {
  if (tabIdMemo) return tabIdMemo;
  let stored: string | null = null;
  try {
    stored = (globalThis as { sessionStorage?: Storage }).sessionStorage?.getItem(TAB_ID_KEY) ?? null;
  } catch {
    stored = null;
  }
  tabIdMemo = stored && stored.length <= 64 ? stored : randomId();
  try {
    (globalThis as { sessionStorage?: Storage }).sessionStorage?.setItem(TAB_ID_KEY, tabIdMemo);
  } catch {
    /* private mode or no storage: the module value is enough for this load */
  }
  return tabIdMemo;
}

export interface WireRoomDeps {
  slug: string;
  incident: string;
  queryClient: QueryClient;
  setRealtimeConnected(connected: boolean): void;
}

/** Attach the war room's handlers to a connection. Returns nothing: the
 * connection's own `close()` is the teardown. */
export function wireRoom(conn: RealtimeConnection, { slug, incident, queryClient, setRealtimeConnected }: WireRoomDeps): void {
  let lastSeq = -1;
  let connectedBefore = false;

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

  conn.on('connect', () => {
    setRealtimeConnected(true);
    if (lastSeq >= 0) {
      conn.emit('resync', { incidentId: incident, sinceSeq: lastSeq });
    } else {
      conn.emit('incident.subscribe', { incidentId: incident });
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

  conn.on('disconnect', () => setRealtimeConnected(false));

  // #1030: the live, still-being-spoken transcription hypothesis (feature
  // 048) — ephemeral, held only in this cache, never part of the timeline.
  conn.on('voice.partial', (payload) => {
    const partial = payload as (VoicePartial & { incidentId?: string }) | undefined;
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
  conn.on('presence.updated', (payload) => {
    const evt = payload as { incidentId?: string } | undefined;
    if (evt?.incidentId && evt.incidentId !== incident) return;
    void queryClient.invalidateQueries({ queryKey: ['edge-presence', slug, incident] });
    void queryClient.invalidateQueries({ queryKey: ['edge-summary', slug, incident] });
    void queryClient.invalidateQueries({ queryKey: roomSourcesKey(slug, incident) });
  });

  conn.on('incident.event', (payload) => {
    const evt = payload as (IncidentEvent & { incidentId?: string }) | undefined;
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
      // The roster's Sources group (feature 20260921-101054, R16) follows the
      // same invalidation: an agent joining can bring a repo mapping with it.
      void queryClient.invalidateQueries({ queryKey: roomSourcesKey(slug, incident) });
    }

    // The header (title/status/severity/stage/category) is a projection of
    // these events; with the socket up it no longer polls every 5s, so the
    // push is what keeps it current (roomPolling.ts).
    if (changesIncidentState(evt.type)) {
      void queryClient.invalidateQueries({ queryKey: incidentStateKey(slug, incident) });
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
}

export function useLiveRoom(slug: string, incident: string): void {
  const queryClient = useQueryClient();
  const setRealtimeConnected = useWarroomStore((s) => s.setRealtimeConnected);

  useEffect(() => {
    let cancelled = false;
    let conn: RealtimeConnection | undefined;
    const deps = { slug, incident, queryClient, setRealtimeConnected };

    const attach = (next: RealtimeConnection): void => {
      // The Socket.IO path resolves asynchronously; an unmount that raced it
      // must close what arrived rather than leak a subscribed socket.
      if (cancelled) {
        next.close();
        return;
      }
      conn = next;
      wireRoom(next, deps);
    };

    const transport = warRoomHost().transport;
    if (transport) {
      attach(transport.realtime({ slug, incidentId: incident, sinceSeq: null }));
    } else {
      void socketIoRealtime({ slug, incidentId: incident }).then(attach);
    }

    return () => {
      cancelled = true;
      conn?.close();
      // Unmounting is not "the gateway is down" — but the queries this flag
      // gates are unmounting with us, and leaving it true would tell the NEXT
      // room it is connected before its own socket has opened.
      setRealtimeConnected(false);
    };
  }, [slug, incident, queryClient, setRealtimeConnected]);

  // Viewer presence (R1). A separate effect from the feed: it has its own
  // lifetime (a timer, a `pagehide` listener) and a host that omits the
  // capability must cost nothing here.
  useEffect(() => {
    const presence = warRoomHost().presence;
    if (!presence) return undefined;
    const tabId = presenceTabId();
    const beat = (): void => {
      presence.heartbeat(slug, incident, tabId).catch(() => {
        /* a missed beat is a stale dot until the next one; never a thrown room */
      });
    };
    beat();
    const timer = setInterval(beat, PRESENCE_HEARTBEAT_MS);
    const leave = (): void => presence.leave(slug, incident, tabId);
    const win = (globalThis as { window?: Window }).window;
    const canListen = Boolean(win && typeof win.addEventListener === 'function');
    if (canListen) win!.addEventListener('pagehide', leave);
    return () => {
      clearInterval(timer);
      if (canListen) win!.removeEventListener('pagehide', leave);
      leave();
    };
  }, [slug, incident]);
}
