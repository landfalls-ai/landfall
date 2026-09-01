// socket-io.ts — the PRODUCTION {@link RoomSocketFactory} (Landfall Edge T047).
//
// Deliberately its own file, and deliberately tiny. `live-room.ts` holds every
// behaviour worth testing — the resync-vs-subscribe choice, the dedupe, the
// error-means-disconnect rule, the connect-time catch-up — and holds none of
// them against a real gateway. That split is what lets a test drive a
// mid-load disconnect deterministically instead of trying to provoke one over
// a live socket, and it keeps `socket.io-client` out of every spec that is not
// specifically about the transport.
//
// ⚠️ NO `Origin` HEADER, AND THAT IS WHY THIS WORKS AT ALL. A Node/Electron
// `socket.io-client` sends none, and `apps/core-api/src/cors/cors-allow-list.ts`
// documents rule 1 as *"No `Origin` header (`origin === undefined`) — always
// allowed. Non-browser clients … are outside the credentialed-browser threat
// model"*, implemented at `:41`. `contracts/control-plane.md` §1 records this
// as RESOLVED: there is no allow-list entry to add for Edge, and adding one
// would be adding a rule for a request shape that never arrives.
//
// The handshake carries the SHIPPED edge session (`aud: landfall-edge`) in
// `auth.token` plus the workspace `slug`, exactly as `useLiveRoom.ts:47-51`
// does — `RealtimeGateway:112-114` reads the same two fields for a browser and
// for this.
import { io, type Socket } from 'socket.io-client';

import type { RoomSocket, RoomSocketFactory } from './live-room';

/** Wrap the real `Socket` in the four-method seam `live-room.ts` is written
 * against. A structural cast would have compiled — `Socket` has all four names
 * — but would have let the loop reach for anything else on it later, which is
 * the drift the narrow interface exists to prevent. */
function wrap(socket: Socket): RoomSocket {
  return {
    on: (event, handler) => {
      socket.on(event, handler as (...args: unknown[]) => void);
    },
    emit: (event, payload) => {
      socket.emit(event, payload);
    },
    removeAllListeners: () => {
      socket.removeAllListeners();
    },
    disconnect: () => {
      socket.disconnect();
    },
  };
}

export const socketIoFactory: RoomSocketFactory = ({ url, token, slug }) =>
  wrap(
    io(url, {
      // WebSocket only. The HTTP long-polling fallback would open a second
      // request shape against the control plane for no benefit here: this is a
      // desktop process on a real network stack, not a browser working around
      // a proxy, and polling transport would silently double the reconnect
      // traffic of a whole team behind one NAT.
      transports: ['websocket'],
      auth: { token, slug },
    }),
  );
