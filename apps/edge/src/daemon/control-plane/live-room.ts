// live-room.ts — the daemon's realtime loop (Landfall Edge T047; FR-002,
// FR-003, US1 AS2/AS3/AS4).
//
// ⚠️ `libs/warroom-ui/src/warroom/hooks/useLiveRoom.ts` IS THE SPECIFICATION FOR
// THIS FILE, NOT AN INSPIRATION. `contracts/control-plane.md` §2 says so, and
// each of the four behaviours copied below is there because a real bug in the
// web app produced it. Reimplementing the socket loop "cleanly" would mean
// rediscovering all four:
//
//   1. TRACK `lastSeq`; ON RECONNECT EMIT `resync { incidentId, sinceSeq }`,
//      ELSE `incident.subscribe`. The gateway REJOINS THE ROOM BEFORE REPLAYING
//      (`contracts/control-plane.md` §2), so an append that lands mid-replay is
//      not lost. A client that subscribed instead of resyncing after a drop
//      would silently skip everything that happened while it was away.
//   2. DEDUPE BY `seq`. Replay and live push overlap by design; `seq` is the
//      only ordering authority (Appendix A7, T057).
//   3. ⚠️ TREAT A GATEWAY `error` AS A DISCONNECT (`useLiveRoom.ts:97-101`,
//      issue #1030). The gateway rejects a subscribe — unknown workspace slug,
//      a forbidden edge scope, a bad session — with an `error` payload while
//      THE SOCKET STAYS CONNECTED AT THE TRANSPORT LEVEL. It just never joins
//      the room. In the web app this went completely unheard for months: the
//      `connect` handler had already flipped the room to "live", so it looked
//      connected while zero events ever arrived and no fallback poll engaged.
//      Here the equivalent failure would be a panel that renders a war room
//      frozen at join time, during an incident, with a green connection dot.
//   4. REFETCH ON EVERY CONNECT (`useLiveRoom.ts:67-81`). `resync` replays
//      timeline appends; it does not tell you that a vote landed or a line was
//      claimed while you were down. One catch-up read on every connect closes
//      that window.
//
// WHILE DISCONNECTED THIS POLLS, and what it polls is deliberate: it asks the
// DELTA whether anything changed (cheap, per-viewer, classified) and, when
// something has, reconciles through the RAW read (`reconcile.ts` — a
// delta-fed mirror drops the viewer's own events). Two different reads for two
// different questions.
//
// TRANSPORT IS INJECTED. `socket.io-client` is the production factory, but the
// loop is written against {@link RoomSocket} so its reconnect, error and
// dedupe behaviour can be driven deterministically in a test instead of
// requiring a live gateway to reproduce a mid-load disconnect. The bug in (3)
// is exactly the sort that only a test able to fake a transport-alive/
// room-rejected state can catch.

import type { MirrorReconciler } from '../mirror/reconcile';
import {
  ControlPlaneHttpError,
  ControlPlaneUnreachableError,
  type ControlPlaneClient,
} from './client';

/** The minimum a realtime transport must do. Deliberately smaller than
 * `socket.io-client`'s `Socket`: everything this loop needs is four methods,
 * and a narrower seam is a seam a fake can implement honestly. */
export interface RoomSocket {
  on(event: string, handler: (payload: unknown) => void): void;
  emit(event: string, payload: unknown): void;
  removeAllListeners(): void;
  disconnect(): void;
}

export interface RoomSocketTarget {
  /** The `/realtime` namespace URL. */
  url: string;
  token: string;
  slug: string;
}

export type RoomSocketFactory = (target: RoomSocketTarget) => RoomSocket;

/** What the panel is told about the control-plane connection. Mirrors
 * `StatusResult['controlPlane']`, which is where it ends up. */
export interface ConnectionState {
  connected: boolean;
  lastConnectedAt?: string;
  /** Present when NOT connected: a short, non-sensitive reason. A panel that
   * can only say "disconnected" cannot distinguish a laptop on a plane from a
   * session that expired an hour ago. */
  reason?: string;
}

export interface LiveRoomOptions {
  reconciler: MirrorReconciler;
  client: ControlPlaneClient;
  slug: string;
  incidentId: string;
  /** The `/realtime` namespace URL, e.g. `https://api.landfalls.ai/realtime`. */
  realtimeUrl: string;
  getAccessToken: () => string | null;
  socketFactory: RoomSocketFactory;
  /** Poll cadence while disconnected. */
  pollIntervalMs?: number;
  /** Called whenever the connection state changes, so `status` and the panel
   * follow without polling the socket. */
  onConnectionChange?: (state: ConnectionState) => void;
  /** Called when new entries have been mirrored, with how many. */
  onEntries?: (count: number) => void;
  /**
   * One `incident.delivery` off the addressed room (Landfall Edge T090/T092).
   *
   * A SEPARATE CHANNEL FROM `incident.event`, and deliberately: the raw event
   * feeds the MIRROR (what is true), while this carries the per-participant
   * TIER, TRIGGER, RULE and ATTRIBUTION (what it is worth to this investigator,
   * decided server-side). Folding the two would mean either re-deciding
   * relevance on the laptop — which `contracts/acp-extension.md` §2 forbids — or
   * putting one participant's routing decision into another's mirror.
   */
  onDelivery?: (delivery: unknown) => void;
  /**
   * Called after every frame snapshot write — the first hydration and each
   * `presence.updated` refetch (specs/20260914-090029-edge-desktop-parity,
   * transport-seam §4). The daemon bumps a per-incident presence generation
   * on it so `room.events` pollers wake for a roster change that produced no
   * timeline entry.
   */
  onFrame?: () => void;
  /**
   * `voice.partial` — the live, still-being-spoken transcription hypothesis
   * (feature 048). Ephemeral: never mirrored, handed to a bounded ring the
   * `room.events` poller drains. Until 2026-09-14 the daemon had no handler
   * for it at all, so the shared surface's live caption could never have
   * rendered inside Edge (senior review, transport-seam §4).
   */
  onVoicePartial?: (partial: unknown) => void;
  log?: (message: string, error?: unknown) => void;
  now?: () => Date;
}

/**
 * ~4 s while disconnected.
 *
 * Not tuned for latency — a disconnected client is already outside SC-003's
 * 3-second budget by definition, and no poll interval brings it back. It is
 * tuned so that a whole team's laptops, all reconnecting behind one office NAT
 * after the same network blip, do not become the incident: the same reasoning
 * that fixed `auth.ts`'s ~1.5 s handoff poll at the value it has.
 */
export const DISCONNECTED_POLL_INTERVAL_MS = 4_000;

export class LiveRoom {
  private socket?: RoomSocket;
  private poll?: NodeJS.Timeout;
  private lastSeq = -1;
  private connection: ConnectionState = { connected: false, reason: 'not started' };
  private readonly now: () => Date;
  private stopped = false;

  constructor(private readonly options: LiveRoomOptions) {
    this.now = options.now ?? (() => new Date());
  }

  get connectionState(): ConnectionState {
    return this.connection;
  }

  /** When the mirror last successfully heard from the control plane, epoch ms.
   * `undefined` until the first successful sync — see `freshness.ts` on why
   * that is not the same as "a long time ago". */
  lastSyncedAtMs?: number;

  /**
   * Hydrate, then follow.
   *
   * Hydration comes FIRST and is awaited: US1 AS1 is that an investigator sees
   * current shared context on join, and a socket that starts pushing into an
   * un-hydrated mirror would show them the last thirty seconds of an incident
   * that has been running for forty minutes.
   *
   * A hydration that fails does NOT abort the start. FR-004 and US1 AS4 require
   * that joining with no connectivity yields last-known state marked stale
   * rather than an error — so the failure is recorded on the connection state,
   * the socket is still opened (it will connect when the network returns), and
   * the panel renders whatever the mirror already holds.
   */
  async start(): Promise<void> {
    this.stopped = false;
    try {
      const result = await this.options.reconciler.hydrate();
      this.lastSeq = result.asOfSeq;
      this.markSynced();
      this.options.onFrame?.();
    } catch (error) {
      this.setConnection({ connected: false, reason: describeFailure(error) });
      this.lastSeq = this.options.reconciler.head();
      this.options.log?.('hydration failed; serving the local mirror', error);
    }
    this.openSocket();
    this.startPolling();
  }

  stop(): void {
    this.stopped = true;
    if (this.poll) clearInterval(this.poll);
    this.poll = undefined;
    this.closeSocket();
    this.setConnection({ connected: false, reason: 'stopped' });
  }

  private openSocket(): void {
    const token = this.options.getAccessToken();
    if (!token) {
      this.setConnection({ connected: false, reason: 'not signed in' });
      return;
    }

    const socket = this.options.socketFactory({
      url: this.options.realtimeUrl,
      token,
      slug: this.options.slug,
    });
    this.socket = socket;

    socket.on('connect', () => {
      // (1) resync when we have a position, subscribe when we do not.
      if (this.lastSeq >= 0) {
        socket.emit('resync', { incidentId: this.options.incidentId, sinceSeq: this.lastSeq });
      } else {
        socket.emit('incident.subscribe', { incidentId: this.options.incidentId });
      }
      this.setConnection({ connected: true, lastConnectedAt: this.now().toISOString() });
      // (4) close the window where something landed while we were down. The
      // raw catch-up is idempotent, so running it on every connect — including
      // the very first, where it finds nothing — costs one request and removes
      // a whole class of "it was there but we never saw it".
      void this.catchUp();
    });

    const dropped = (reason: string) => (): void => {
      this.setConnection({ connected: false, reason });
    };
    socket.on('disconnect', dropped('socket disconnected'));
    socket.on('connect_error', dropped('cannot reach the control plane'));

    // (3) THE #1030 CASE. Transport-connected, room-rejected. Treated exactly
    // as a disconnect so the poll below engages, rather than sitting on a
    // socket that will never deliver anything.
    socket.on('error', (payload: unknown) => {
      const message = errorMessage(payload);
      this.setConnection({ connected: false, reason: `subscribe rejected: ${message}` });
      this.options.log?.(
        `realtime: subscribe rejected for ${this.options.slug}/${this.options.incidentId}: ${message}`,
      );
    });

    socket.on('incident.event', (payload: unknown) => {
      const event = payload as { incidentId?: string; seq?: number };
      if (!event) return;
      if (event.incidentId && event.incidentId !== this.options.incidentId) return;
      const applied = this.options.reconciler.applyEvent(event);
      // (2) `lastSeq` advances on ARRIVAL, not on application — a duplicate is
      // still evidence of where the stream is, and holding `lastSeq` back for
      // one would make the next `resync` re-request a window we already have.
      if (typeof event.seq === 'number' && event.seq > this.lastSeq) this.lastSeq = event.seq;
      this.markSynced();
      if (applied) this.options.onEntries?.(1);
    });

    // The ADDRESSED channel (T090). Handed straight to the delivery surface,
    // which owns WHEN to show it; nothing here inspects the tier, because the
    // moment this file branched on it there would be two places that decide how
    // loudly an update arrives.
    socket.on('incident.delivery', (payload: unknown) => {
      if (!payload || typeof payload !== 'object') return;
      this.options.onDelivery?.(payload);
    });

    // `presence.updated` is INVALIDATE-AND-REFETCH, NEVER AUTHORITATIVE
    // (`contracts/control-plane.md` §2, `realtime.publisher.ts:91-100`,
    // `useLiveRoom.ts:102-114`). Only `EdgeService.getPresence` knows how to
    // fall back to durable join/left identity when the live store is
    // unreachable, so a mirror that wrote this payload straight in would drift
    // from the server's view of who is present — which is FR-030's denominator.
    socket.on('presence.updated', (payload: unknown) => {
      const evt = payload as { incidentId?: string } | undefined;
      if (evt?.incidentId && evt.incidentId !== this.options.incidentId) return;
      void this.refreshFrame();
    });

    socket.on('voice.partial', (payload: unknown) => {
      const partial = payload as { incidentId?: string } | undefined;
      if (!partial || typeof partial !== 'object') return;
      if (partial.incidentId && partial.incidentId !== this.options.incidentId) return;
      this.options.onVoicePartial?.(partial);
    });
  }

  private closeSocket(): void {
    if (!this.socket) return;
    this.socket.removeAllListeners();
    this.socket.disconnect();
    this.socket = undefined;
  }

  private startPolling(): void {
    const interval = this.options.pollIntervalMs ?? DISCONNECTED_POLL_INTERVAL_MS;
    this.poll = setInterval(() => {
      if (this.stopped || this.connection.connected) return;
      void this.pollOnce();
    }, interval);
    // Never the reason a laptop stays awake or a process refuses to exit —
    // the same rule the retention reaper follows in `daemon/main.ts`.
    this.poll.unref?.();
  }

  /**
   * One disconnected poll: ask the delta whether anything changed, and
   * reconcile through the raw read if it did.
   *
   * Exported-by-visibility (not private) so a test can drive it deterministically
   * instead of waiting out an interval.
   */
  async pollOnce(): Promise<void> {
    try {
      const delta = await this.options.client.readDelta(
        this.options.slug,
        this.options.incidentId,
        this.options.reconciler.head(),
      );
      this.markSynced();
      const changed = delta.items.length > 0 || delta.routineCount > 0 || delta.toVersion > delta.sinceVersion;
      if (changed) await this.catchUp();
      // Reaching the control plane over REST while the socket is down is worth
      // reporting as connectivity: the panel can say "reads are working, push
      // is not", which is a materially different state from "offline" and the
      // one an investigator behind a websocket-blocking proxy is actually in.
      this.setConnection({
        connected: false,
        ...(this.connection.lastConnectedAt ? { lastConnectedAt: this.connection.lastConnectedAt } : {}),
        reason: 'push unavailable — polling',
      });
    } catch (error) {
      this.setConnection({ connected: false, reason: describeFailure(error) });
    }
  }

  private async catchUp(): Promise<void> {
    try {
      const applied = await this.options.reconciler.catchUp();
      this.lastSeq = Math.max(this.lastSeq, this.options.reconciler.head());
      this.markSynced();
      if (applied > 0) this.options.onEntries?.(applied);
    } catch (error) {
      this.options.log?.('catch-up read failed', error);
    }
  }

  private async refreshFrame(): Promise<void> {
    try {
      await this.options.reconciler.hydrate();
      this.markSynced();
      this.options.onFrame?.();
    } catch (error) {
      this.options.log?.('frame refresh failed', error);
    }
  }

  private markSynced(): void {
    this.lastSyncedAtMs = this.now().getTime();
  }

  private setConnection(next: ConnectionState): void {
    const changed =
      this.connection.connected !== next.connected || this.connection.reason !== next.reason;
    this.connection = next;
    if (changed) this.options.onConnectionChange?.(next);
  }
}

/** A short, non-sensitive reason string. Never the response body: a server
 * error message is untrusted text and this string is rendered in the panel. */
function describeFailure(error: unknown): string {
  if (error instanceof ControlPlaneUnreachableError) return 'control plane unreachable';
  if (error instanceof ControlPlaneHttpError) {
    if (error.status === 401 || error.status === 403) return 'session expired — sign in again';
    if (error.status === 404) return 'incident not found';
    if (error.status === 410) return 'join link already used or expired';
    return `control plane returned ${error.status}`;
  }
  return 'control plane unreachable';
}

function errorMessage(payload: unknown): string {
  const err = payload as { code?: unknown; message?: unknown } | undefined;
  if (typeof err?.message === 'string') return err.message.slice(0, 200);
  if (typeof err?.code === 'string') return err.code.slice(0, 200);
  return 'unknown reason';
}
