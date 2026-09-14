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

export async function socketIoRealtime(opts: { slug: string; incidentId: string }): Promise<RealtimeConnection> {
  const { io } = await import('socket.io-client');
  const socket = io(`${wsBase()}/realtime`, {
    transports: ['websocket'],
    auth: { token: warRoomHost().getAccessToken() ?? '', slug: opts.slug },
    ...((): { path?: string } => {
      const p = wsPath();
      return p ? { path: p } : {};
    })(),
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
      socket.removeAllListeners();
      socket.disconnect();
    },
  };
}
