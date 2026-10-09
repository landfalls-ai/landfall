// incidents-entry.tsx — the root of the switchboard frame, `ui://landfall/incidents.html`
// (specs/20261008-150000-edge-components FR-10), drawn for `list_incidents`.
//
// Like the canvas frame it makes no network request and holds no credential. Its two
// actions go through the host: "Show the room" calls `get_room` with the card's
// display id and draws the answer in place, and "Open in Landfall" asks the host to
// open the organization's incidents page, a URL the frame builds itself.
import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../ds/base.css';
import '../ds/tokens.css';
import '../ds/ds.css';
import './mcp-app.css';
import {
  connectHost,
  INCIDENTS_META_KEY,
  metaOfResult,
  payloadOf,
  readIncidents,
  readRoom,
  ROOM_META_KEY,
  type HostBridge,
  type IncidentsPayload,
  type RoomPayload,
} from './bridge';
import { IncidentsView, RoomView } from './frames';

export function IncidentsApp(): React.ReactElement {
  const [bridge, setBridge] = useState<HostBridge | null>(null);
  const [list, setList] = useState<IncidentsPayload | null>(null);
  const [room, setRoom] = useState<RoomPayload | null>(null);
  const [loading, setLoading] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    const b = connectHost({
      onToolResult: (msg) => setList(readIncidents(payloadOf(msg, INCIDENTS_META_KEY)) ?? { org: '', incidents: [] }),
    });
    setBridge(b);
    return () => b.teardown();
  }, []);

  const showRoom = useCallback(
    (incident: string) => {
      if (!bridge) return;
      setLoading(incident);
      setError(undefined);
      bridge
        .callTool('get_room', incident)
        .then((result) => {
          const next = readRoom(metaOfResult(result, ROOM_META_KEY));
          if (next) setRoom(next);
          else setError(`Could not read the room for ${incident}.`);
        })
        .catch(() => setError(`Could not read the room for ${incident}. Try again.`))
        .finally(() => setLoading(undefined));
    },
    [bridge],
  );

  if (room) {
    return (
      <RoomView
        room={room}
        refreshing={loading === room.incident}
        error={error}
        onBack={() => {
          setRoom(null);
          setError(undefined);
        }}
        onRefresh={() => showRoom(room.incident)}
        onOpen={(url) => bridge?.openLink(url)}
      />
    );
  }
  return <IncidentsView payload={list} loading={loading} error={error} onShowRoom={showRoom} onOpen={(url) => bridge?.openLink(url)} />;
}

const el = typeof document !== 'undefined' ? document.getElementById('root') : null;
if (el) createRoot(el).render(<IncidentsApp />);
