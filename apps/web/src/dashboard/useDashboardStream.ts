// useDashboardStream.ts — live dashboard updates in the browser (feature 003,
// US4/T044). Subscribes to the incident's realtime room (feature-001 gateway) and
// re-renders the canvas when a `dashboard.version.created` event arrives, and
// applies per-widget data updates. Dashboard events ride the same `incident.event`
// stream as everything else, so no new transport is needed.
import { useEffect, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { RenderableWidget } from './types';

interface IncidentEvent {
  type: string;
  payload: Record<string, unknown>;
}

export interface DashboardStreamState {
  version: number;
  widgets: RenderableWidget[];
}

/**
 * Connects to `/realtime`, subscribes to the incident, and keeps a live dashboard
 * projection. Returns the current version + widgets; updates arrive without a
 * reload. A failed refresh flips a widget to stale-with-error (US4/FR-015).
 */
export function useDashboardStream(baseUrl: string, token: string, slug: string, incidentId: string): DashboardStreamState {
  const [state, setState] = useState<DashboardStreamState>({ version: 0, widgets: [] });

  useEffect(() => {
    const socket: Socket = io(`${baseUrl}/realtime`, {
      auth: { token, slug },
      transports: ['websocket'],
      reconnection: true,
      forceNew: true,
    });

    socket.on('connect', () => socket.emit('incident.subscribe', { incidentId }));

    const applyEvent = (event: IncidentEvent) => {
      if (event.type === 'dashboard.version.created') {
        const p = event.payload as unknown as DashboardStreamState & { widgets: RenderableWidget[] };
        setState({ version: p.version, widgets: p.widgets ?? [] });
      } else if (event.type === 'dashboard.widget.data') {
        const { widgetId, data, stale, error } = event.payload as {
          widgetId: string;
          data?: RenderableWidget['data'];
          stale?: boolean;
          error?: string;
        };
        setState((s) => ({
          ...s,
          widgets: s.widgets.map((w) => (w.id === widgetId ? { ...w, data: data ?? w.data, stale, error } : w)),
        }));
      }
    };

    socket.on('incident.snapshot', (snap: { events?: IncidentEvent[] }) => (snap.events ?? []).forEach(applyEvent));
    socket.on('incident.event', applyEvent);

    return () => {
      socket.disconnect();
    };
  }, [baseUrl, token, slug, incidentId]);

  return state;
}
