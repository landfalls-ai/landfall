// room-entry.tsx — the root of the room frame, `ui://landfall/room.html`
// (specs/20261008-150000-edge-components FR-10), drawn for `get_room`.
//
// No network, no credential. Refresh calls `get_room` again through the host with the
// room's display id; "Open in Landfall" asks the host to open the organization's
// incidents page, a URL the frame builds itself.
import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../ds/base.css';
import '../ds/tokens.css';
import '../ds/ds.css';
import './mcp-app.css';
import { connectHost, metaOfResult, payloadOf, readRoom, ROOM_META_KEY, type HostBridge, type RoomPayload } from './bridge';
import { RoomView } from './frames';

export function RoomApp(): React.ReactElement {
  const [bridge, setBridge] = useState<HostBridge | null>(null);
  const [room, setRoom] = useState<RoomPayload | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    const b = connectHost({ onToolResult: (msg) => setRoom(readRoom(payloadOf(msg, ROOM_META_KEY))) });
    setBridge(b);
    return () => b.teardown();
  }, []);

  const refresh = useCallback(() => {
    if (!bridge || !room) return;
    setRefreshing(true);
    setError(undefined);
    bridge
      .callTool('get_room', room.incident)
      .then((result) => {
        const next = readRoom(metaOfResult(result, ROOM_META_KEY));
        if (next) setRoom(next);
        else setError('Could not refresh the room.');
      })
      .catch(() => setError('Could not refresh the room. Try again.'))
      .finally(() => setRefreshing(false));
  }, [bridge, room]);

  return <RoomView room={room} refreshing={refreshing} error={error} onRefresh={refresh} onOpen={(url) => bridge?.openLink(url)} />;
}

const el = typeof document !== 'undefined' ? document.getElementById('root') : null;
if (el) createRoot(el).render(<RoomApp />);
