// transport.ts — the Edge renderer's `WarRoomHost.transport`
// (specs/20260914-090029-edge-desktop-parity, transport-seam §7).
//
// The shared war-room surface thinks it is talking to `https://landfall-edge.invalid`
// — the SENTINEL ORIGIN configured synchronously before the first render, so
// no bridge read is needed at boot. This module strips exactly that prefix,
// hands the daemon `(method, path, body)` over `api.request`, and rebuilds a
// real `Response` from the envelope so the lib's `fetchJson`/`blob()` behave
// as they do in the browser. The real origin is known only to the daemon;
// the renderer never learns it and could not use it (`connect-src 'none'`).
//
// `realtime()` is the long-poll loop over `room.events` (transport-seam §4)
// standing in for the Socket.IO client, with the same six events the lib's
// `wireRoom` subscribes to. It backs off 1 s → 5 s on a verb failure and
// emits `connect`/`disconnect` from the daemon's own `connected`.
//
// NO `fetch`, NO `WebSocket`, NO `io` HERE OR ANYWHERE IN `src/panel/**`; the
// built renderer bundle carries no socket client (`renderer-bundle.spec.ts`).
import type { RealtimeConnection, RealtimeEvent, WarRoomTransport } from '@landfall/warroom-ui';

import type { ApiRequestResult, EdgeRpcEnvelope, IpcVerb, RoomEventsResult } from '../../daemon/ipc/protocol';

export const EDGE_SENTINEL_ORIGIN = 'https://landfall-edge.invalid';

/** `room.events`' own ceiling (read-verbs.ts) plus the socket margin
 * `DaemonRpcClient` allows (T034). */
const POLL_WAIT_MS = 20_000;
const POLL_RPC_TIMEOUT_MS = 25_000;
const BACKOFF_MIN_MS = 1_000;
const BACKOFF_MAX_MS = 5_000;

export type BridgeCall = <T>(
  verb: IpcVerb,
  params?: Record<string, unknown>,
  options?: { timeoutMs?: number },
) => Promise<EdgeRpcEnvelope<T>>;

/** What the last proxied read said about where it came from — the header's
 * stale badge reads this (panel-navigation §2, "Offline"). */
export interface Freshness {
  servedFrom: 'network' | 'mirror' | null;
  freshnessMs: number;
  /** The daemon could not be reached at all on the last call. */
  daemonDown: boolean;
}

/** A mirror-served read younger than this is current: the daemon reports 0
 * while the room's socket is up, and a working poll refreshes the mirror every
 * 4 s (`DISCONNECTED_POLL_INTERVAL_MS`), so only a read past two missed polls
 * and change is old enough to call stale. */
export const MIRROR_STALE_AFTER_MS = 10_000;

/** Whether the header shows the stale badge for this provenance. */
export function isStale(freshness: Freshness): boolean {
  return freshness.daemonDown || (freshness.servedFrom === 'mirror' && freshness.freshnessMs >= MIRROR_STALE_AFTER_MS);
}

type Listener = () => void;

export interface EdgeTransport extends WarRoomTransport {
  /** `useSyncExternalStore`-shaped. */
  subscribeFreshness(listener: Listener): () => void;
  getFreshness(): Freshness;
}

function responseFrom(result: ApiRequestResult): Response {
  if (result.outcome === 'rejected-locally') {
    return new Response(JSON.stringify({ message: result.reason, rejectedLocally: true }), {
      status: result.status,
      headers: { 'content-type': 'application/json' },
    });
  }
  const body = result.body as { base64?: unknown; contentType?: unknown } | null;
  if (body && typeof body === 'object' && typeof body.base64 === 'string' && typeof body.contentType === 'string') {
    const bytes = Uint8Array.from(atob(body.base64), (c) => c.charCodeAt(0));
    return new Response(bytes, { status: result.status, headers: { 'content-type': body.contentType } });
  }
  const text = result.body === null || result.body === undefined ? '' : typeof result.body === 'string' ? result.body : JSON.stringify(result.body);
  return new Response(text, {
    status: result.status,
    headers: { 'content-type': typeof result.body === 'string' ? 'text/plain' : 'application/json' },
  });
}

export function createEdgeTransport(call: BridgeCall): EdgeTransport {
  let freshness: Freshness = { servedFrom: null, freshnessMs: 0, daemonDown: false };
  const listeners = new Set<Listener>();
  const setFreshness = (next: Freshness): void => {
    freshness = next;
    for (const l of listeners) l();
  };

  return {
    subscribeFreshness(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getFreshness: () => freshness,

    async request(url, init) {
      const path = url.startsWith(EDGE_SENTINEL_ORIGIN) ? url.slice(EDGE_SENTINEL_ORIGIN.length) : url;
      // Bytes, not text: an artifact's file, and the second brain's archive (a
      // zip would not survive the text path).
      const accept = init.headers.Accept === '*/*' || /artifacts\/[^/]+\/open/.test(path) || /\/memory\/vault\/archive(?:\?|$)/.test(path) ? 'blob' : 'json';
      let parsedBody: unknown;
      if (init.body !== undefined) {
        try {
          parsedBody = JSON.parse(init.body);
        } catch {
          parsedBody = init.body;
        }
      }
      const envelope = await call<ApiRequestResult>('api.request', {
        method: init.method,
        path,
        ...(parsedBody !== undefined ? { body: parsedBody } : {}),
        accept,
      });
      if (!envelope.ok) {
        // The daemon itself is unreachable: the lib sees a 503 with the
        // daemon's own sentence, and the header's badge says stale.
        setFreshness({ ...freshness, daemonDown: true });
        return new Response(JSON.stringify({ message: envelope.message }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        });
      }
      const result = envelope.result;
      if (result.outcome === 'answered') {
        setFreshness({
          servedFrom: result.servedFrom,
          freshnessMs: result.servedFrom === 'mirror' ? (result.freshnessMs ?? 0) : 0,
          daemonDown: false,
        });
      }
      return responseFrom(result);
    },

    realtime(opts): RealtimeConnection {
      const handlers = new Map<RealtimeEvent, Array<(payload: unknown) => void>>();
      const fire = (event: RealtimeEvent, payload?: unknown): void => {
        for (const h of handlers.get(event) ?? []) h(payload);
      };
      let closed = false;
      let sinceSeq = opts.sinceSeq ?? -1;
      let generation = -1;
      let sinceVoiceSeq = -1;
      let connected = false;
      let backoff = BACKOFF_MIN_MS;

      const loop = async (): Promise<void> => {
        while (!closed) {
          const envelope = await call<RoomEventsResult>(
            'room.events',
            { incidentId: opts.incidentId, sinceSeq, generation, sinceVoiceSeq, timeoutMs: POLL_WAIT_MS },
            { timeoutMs: POLL_RPC_TIMEOUT_MS },
          );
          if (closed) return;
          if (!envelope.ok) {
            if (connected) {
              connected = false;
              fire('disconnect', envelope.message);
            }
            await new Promise((r) => setTimeout(r, backoff));
            backoff = Math.min(BACKOFF_MAX_MS, backoff * 2);
            continue;
          }
          backoff = BACKOFF_MIN_MS;
          const page = envelope.result;
          if (page.connected && !connected) {
            connected = true;
            fire('connect');
          } else if (!page.connected && connected) {
            connected = false;
            fire('disconnect', 'control plane unreachable');
          }
          generation = page.generation;
          for (const event of page.events) {
            if (event.seq > sinceSeq) sinceSeq = event.seq;
            fire('incident.event', { ...event, incidentId: opts.incidentId });
          }
          if (page.asOfSeq > sinceSeq) sinceSeq = page.asOfSeq;
          for (const partial of page.voicePartials) {
            if (partial.voiceSeq > sinceVoiceSeq) sinceVoiceSeq = partial.voiceSeq;
            fire('voice.partial', partial.payload);
          }
          for (const delivery of page.deliveries) fire('incident.delivery', delivery);
          if (page.presenceGeneration !== lastPresence) {
            lastPresence = page.presenceGeneration;
            fire('presence.updated', { incidentId: opts.incidentId });
          }
        }
      };
      let lastPresence = 0;

      // Start on the next tick so the caller registers its handlers first —
      // the same ordering a Socket.IO client gives `wireRoom`.
      setTimeout(() => void loop(), 0);

      return {
        on(event, handler) {
          handlers.set(event, [...(handlers.get(event) ?? []), handler]);
        },
        emit(event, payload) {
          // `resync {sinceSeq}` — the loop already resumes from its own
          // cursor; honour an explicit rewind so a replay is a replay.
          if (event === 'resync' && typeof payload.sinceSeq === 'number' && payload.sinceSeq < sinceSeq) {
            sinceSeq = payload.sinceSeq;
          }
        },
        close() {
          closed = true;
          if (connected) {
            connected = false;
            fire('disconnect', 'closed');
          }
          handlers.clear();
        },
      };
    },
  };
}
