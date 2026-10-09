// socketIoRealtime.ts — the Socket.IO path of `useLiveRoom`, behind the
// `RealtimeConnection` shape (specs/20260914-090029-edge-desktop-parity,
// transport-seam §1).
//
// ⚠️ LOADED WITH A DYNAMIC `import()`, ON PURPOSE. `apps/web` still gets the
// same socket it always had; the Edge renderer, whose host supplies a
// `transport`, never evaluates this module — so the built renderer bundle
// carries no socket client at all (the daemon keeps its own,
// `apps/edge/electron.vite.config.ts`'s `'socket-io'` entry). That absence is
// asserted on the built bundle, not on this source.
//
// This is the third of the lib's three sanctioned network sites
// (`apps/edge/test/lib-network-sites.spec.ts`); it moved here from
// `useLiveRoom.ts` on 2026-09-14 and that spec's allow-list moved with it.
import { apiBase } from '../../api/client';
import { warRoomHost, type RealtimeConnection, type RealtimeEvent } from '../../host';

// The realtime endpoint comes from the HOST, not from `import.meta.env`
// (Landfall Edge T015b). Read per call rather than captured in a module
// constant: a module constant is evaluated at IMPORT time, which for the Edge
// panel is before sign-in has told it which control plane it is talking to.
// `apps/web` passes the same VITE_WS_BASE/VITE_WS_PATH values it always read,
// so its behaviour is unchanged.
const wsBase = (): string => warRoomHost().wsBase ?? apiBase();
const wsPath = (): string | undefined => warRoomHost().wsPath;

/** How long to wait before reconnecting after the Nth refused handshake: 1 s doubling to
 * 30 s, with 20% jitter so every tab of a restarted gateway does not come back at once. */
export function refusedReconnectDelayMs(attempt: number, random: () => number = Math.random): number {
  return Math.min(30_000, 1_000 * 2 ** attempt) * (0.8 + random() * 0.4);
}

export async function socketIoRealtime(opts: { slug: string; incidentId: string }): Promise<RealtimeConnection> {
  const { io } = await import('socket.io-client');
  const socket = io(`${wsBase()}/realtime`, {
    transports: ['websocket'],
    // A callback, not a value: every handshake, reconnects included, presents the token
    // the host holds NOW. As a value it was the token from when the room opened, so a
    // tab open longer than the token's hour sent an expired one the next time the
    // gateway restarted, was refused, and never came back.
    auth: (cb: (data: object) => void) => cb({ token: warRoomHost().getAccessToken() ?? '', slug: opts.slug }),
    ...((): { path?: string } => {
      const p = wsPath();
      return p ? { path: p } : {};
    })(),
  });
  // Socket.IO reconnects on its own after a dropped connection, but not after the
  // server's middleware refused the handshake (`authentication_failed`): the socket
  // goes inactive and stays that way, and the room falls back to polling every query
  // until someone reloads. Seen on app.landfalls.ai (2026-09-29): one tab polled about
  // 50 requests per 10 s for twenty minutes after a deploy restarted the gateway.
  // Try again with backoff; the auth callback above supplies the refreshed token.
  let closed = false;
  let refused = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  socket.on('connect', () => {
    refused = 0;
  });
  socket.on('connect_error', () => {
    if (closed || socket.active) return; // Socket.IO's own reconnect is still running
    clearTimeout(retry);
    retry = setTimeout(() => {
      if (!closed) socket.connect();
    }, refusedReconnectDelayMs(refused++));
  });
  return {
    on(event: RealtimeEvent, handler: (payload: unknown) => void): void {
      socket.on(event, handler);
      if (event === 'disconnect') {
        socket.on('connect_error', handler);
        // #1030: the gateway rejects a subscribe (unknown workspace slug, a
        // forbidden edge scope, a bad session) with an `error` payload — the
        // socket itself stays connected at the transport level, it just
        // never joins the incident room. This used to go completely unheard:
        // `connect` had already flipped realtimeConnected true, so the room
        // looked live while zero events ever arrived, with no fallback poll
        // ever kicking in because nothing told it to. Treat a rejection the
        // same as a disconnect (fallback polling engages, the "live" badge
        // stops lying) and log it so the actual reason — e.g. "Unknown
        // workspace" — is visible instead of silently swallowed.
        socket.on('error', (err: { code?: string; message?: string } | undefined) => {
          // eslint-disable-next-line no-console
          console.error(`[realtime] subscribe rejected for ${opts.slug}/${opts.incidentId}:`, err);
          handler(err);
        });
      }
    },
    emit(event, payload): void {
      socket.emit(event, payload);
    },
    close(): void {
      closed = true;
      clearTimeout(retry);
      socket.removeAllListeners();
      socket.disconnect();
    },
  };
}
