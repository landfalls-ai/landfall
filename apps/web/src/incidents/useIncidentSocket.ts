// Realtime incident subscription hook (US8, T078).
//
// Connects to the NestJS Socket.IO realtime gateway, subscribes to one
// incident, and exposes the live-ordered timeline plus the latest projected
// state snapshot. On reconnect it replays via `resync {incidentId, sinceSeq}`
// using the last seq it has observed, so no events are lost across drops
// (per contracts/realtime-ws.md, FR-033–FR-035).
//
// Connects to the gateway's `/realtime` Socket.IO namespace, sending the bearer
// token and workspace slug via `handshake.auth` ({ token, slug }). Host is
// overridable via `VITE_WS_BASE` and the engine.io path via `VITE_WS_PATH`.
import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { API_BASE, getAccessToken } from '../api';

const WS_BASE: string =
  (import.meta.env.VITE_WS_BASE as string | undefined) ?? API_BASE;
const WS_PATH: string | undefined = import.meta.env.VITE_WS_PATH as
  | string
  | undefined;

export interface IncidentTimelineEvent {
  incidentId?: string;
  seq: number;
  type: string;
  actorType?: string;
  actorId?: string;
  payload?: Record<string, unknown>;
  occurredAt?: string;
}

export interface IncidentSnapshot {
  incidentId: string;
  throughSeq: number;
  state: Record<string, unknown>;
}

export type ConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'error';

export interface UseIncidentSocketResult {
  status: ConnectionStatus;
  events: IncidentTimelineEvent[];
  snapshot: IncidentSnapshot | null;
  error: string | null;
}

/**
 * Subscribe to an incident's realtime stream. Pass `incidentId = null` to stay
 * disconnected (e.g. before an incident has been created). The socket is torn
 * down on unmount and whenever `slug`/`incidentId` change.
 */
export function useIncidentSocket(
  slug: string,
  incidentId: string | null,
): UseIncidentSocketResult {
  const [status, setStatus] = useState<ConnectionStatus>('idle');
  const [events, setEvents] = useState<IncidentTimelineEvent[]>([]);
  const [snapshot, setSnapshot] = useState<IncidentSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Highest seq observed so far (snapshot.throughSeq or an event seq); used to
  // drive `resync` after a reconnect. -1 means "nothing seen yet".
  const lastSeqRef = useRef<number>(-1);

  useEffect(() => {
    if (!incidentId) {
      setStatus('idle');
      return;
    }

    // Fresh subscription: reset accumulated state.
    lastSeqRef.current = -1;
    setEvents([]);
    setSnapshot(null);
    setError(null);
    setStatus('connecting');

    // The gateway registers a single Socket.IO namespace `/realtime`; the
    // workspace slug is carried in the handshake auth (not the URL path) so the
    // Redis adapter can fan out room broadcasts across instances.
    const url = `${WS_BASE}/realtime`;
    const socket: Socket = io(url, {
      transports: ['websocket'],
      auth: { token: getAccessToken() ?? '', slug },
      ...(WS_PATH ? { path: WS_PATH } : {}),
    });

    socket.on('connect', () => {
      setStatus('connected');
      setError(null);
      if (lastSeqRef.current >= 0) {
        // Reconnect: replay everything after the last seq we saw.
        socket.emit('resync', {
          incidentId,
          sinceSeq: lastSeqRef.current,
        });
      } else {
        // First connect: subscribe; server replies with a snapshot.
        socket.emit('incident.subscribe', { incidentId });
      }
    });

    socket.on('incident.snapshot', (snap: IncidentSnapshot) => {
      if (snap.incidentId && snap.incidentId !== incidentId) {
        return;
      }
      setSnapshot(snap);
      if (
        typeof snap.throughSeq === 'number' &&
        snap.throughSeq > lastSeqRef.current
      ) {
        lastSeqRef.current = snap.throughSeq;
      }
    });

    socket.on('incident.event', (evt: IncidentTimelineEvent) => {
      if (evt.incidentId && evt.incidentId !== incidentId) {
        return;
      }
      if (typeof evt.seq === 'number' && evt.seq > lastSeqRef.current) {
        lastSeqRef.current = evt.seq;
      }
      setEvents((prev) => {
        // Dedupe by seq (ordering guarantee) and keep ascending order.
        if (prev.some((e) => e.seq === evt.seq)) {
          return prev;
        }
        return [...prev, evt].sort((a, b) => a.seq - b.seq);
      });
    });

    socket.on('error', (payload: { code?: string; message?: string }) => {
      setError(payload?.message ?? 'Realtime error');
    });

    socket.on('connect_error', (err: Error) => {
      setStatus('error');
      setError(err.message || 'Could not connect to realtime gateway');
    });

    socket.on('disconnect', () => {
      setStatus('disconnected');
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [slug, incidentId]);

  return { status, events, snapshot, error };
}
