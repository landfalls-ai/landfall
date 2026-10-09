// useRoomSources — the roster's Sources group (feature 20260921-101054,
// research R16). One read, `GET …/context/sources`, instead of three client
// calls (memory, integrations, repo mappings). Polled every 30 s and
// invalidated by `useLiveRoom` on the same `edge.*` / `presence.updated`
// pushes that refresh presence, so an agent that joins with a repo mapping
// shows up in Sources as soon as it shows up in People.
import { useQuery } from '@tanstack/react-query';
import { getRoomSources, type RoomSources } from '../../api/warroom';

export const ROOM_SOURCES_POLL_MS = 30_000;

export function roomSourcesKey(slug: string, incident: string): readonly unknown[] {
  return ['room-sources', slug, incident] as const;
}

export function useRoomSources(slug: string, incident: string): RoomSources | undefined {
  const q = useQuery({
    queryKey: roomSourcesKey(slug, incident),
    queryFn: () => getRoomSources(slug, incident),
    refetchInterval: ROOM_SOURCES_POLL_MS,
  });
  return q.data;
}
