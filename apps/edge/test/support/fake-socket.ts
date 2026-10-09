// fake-socket.ts — a driveable realtime transport (Landfall Edge, US1 tests).
//
// ⚠️ FAKING THE TRANSPORT IS WHAT MAKES T043 POSSIBLE AT ALL. That test's whole
// requirement is "do NOT test with a graceful disconnect": post entries in a
// loop, kill the connection MID-LOOP under load, let entries keep landing, then
// restore. Against a real gateway that is a race you can only provoke by luck,
// and a test that provokes it by luck fails by luck too. Here it is a method
// call at an exact point in the loop.
//
// It is also the only way to reproduce the #1030 state `live-room.ts` treats as
// a disconnect: TRANSPORT CONNECTED, ROOM REJECTED — the gateway answering a
// subscribe with an `error` payload while the socket itself stays up. There is
// no way to ask a real gateway for that state on demand, and it is precisely the
// state that went unnoticed in the web app for months.
//
// What it deliberately does NOT do is emulate socket.io. It implements the four
// methods `RoomSocket` declares and nothing else — the same narrow seam
// `socket-io.ts` wraps the real client in. A fake that grew reconnect timers and
// backoff would be a second implementation of the thing under test.
import type { RoomSocket, RoomSocketFactory } from '../../src/daemon/control-plane/live-room';

export class FakeSocket implements RoomSocket {
  private readonly handlers = new Map<string, Array<(payload: unknown) => void>>();
  /** Every `emit` this socket has seen, so a test can assert `resync` was sent
   * with the right cursor rather than infer it from the outcome. */
  readonly sent: Array<{ event: string; payload: unknown }> = [];
  disconnected = false;

  on(event: string, handler: (payload: unknown) => void): void {
    const list = this.handlers.get(event) ?? [];
    list.push(handler);
    this.handlers.set(event, list);
  }

  emit(event: string, payload: unknown): void {
    this.sent.push({ event, payload });
  }

  removeAllListeners(): void {
    this.handlers.clear();
  }

  disconnect(): void {
    this.disconnected = true;
  }

  // ---- the driving surface -------------------------------------------------

  /** The gateway accepted us and we are in the room. */
  connect(): void {
    this.fire('connect', undefined);
  }

  /** The socket dropped. `live-room.ts` must stop claiming to be live. */
  drop(reason = 'transport close'): void {
    this.fire('disconnect', reason);
  }

  /**
   * ⚠️ THE #1030 CASE. The transport is fine; the SUBSCRIBE was refused. Nothing
   * else will ever arrive on this socket, and a client that kept reporting
   * "connected" would freeze with a green light on.
   */
  rejectSubscribe(message = 'Unknown workspace'): void {
    this.fire('error', { code: 'UNKNOWN_WORKSPACE', message });
  }

  /** Deliver one `incident.event`. Typed loosely on purpose: the gateway's
   * payload is a `TimelineEvent` plus an `incidentId`, and a test that had to
   * satisfy an exact interface here would end up asserting against a shape it
   * built rather than the shape the wire carries. */
  push(event: object): void {
    this.fire('incident.event', event);
  }

  presenceUpdated(incidentId: string): void {
    this.fire('presence.updated', { incidentId });
  }

  /** One `voice.partial` — the live caption hypothesis (feature 048), which
   * the daemon rings rather than mirrors (transport-seam §4). */
  voicePartial(partial: object): void {
    this.fire('voice.partial', partial);
  }

  /** One `incident.delivery` envelope off the addressed channel. */
  delivery(envelope: object): void {
    this.fire('incident.delivery', envelope);
  }

  /** What the client emitted, filtered to one event name. */
  sentOf(event: string): unknown[] {
    return this.sent.filter((s) => s.event === event).map((s) => s.payload);
  }

  private fire(event: string, payload: unknown): void {
    for (const handler of this.handlers.get(event) ?? []) handler(payload);
  }
}

/** A factory that hands the test the socket the daemon built, so it can drive
 * the exact instance under test rather than a lookalike. */
export function fakeSocketFactory(): { factory: RoomSocketFactory; sockets: FakeSocket[] } {
  const sockets: FakeSocket[] = [];
  const factory: RoomSocketFactory = () => {
    const socket = new FakeSocket();
    sockets.push(socket);
    return socket;
  };
  return { factory, sockets };
}
