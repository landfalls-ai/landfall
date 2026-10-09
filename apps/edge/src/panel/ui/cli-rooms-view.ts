// cli-rooms-view.ts — what the panel says about the `landfall` CLI's room
// daemon (feature 20260922-local-room-daemon, US5 / FR-012). Pure, so the
// sentence is testable without React.
//
// FR-012 asks that the panel show THE SAME room and THE SAME untold count the
// person's terminal shows, from the same source. The count the terminal shows
// is the terminal reader's: `maxSeq - cursor` for the reader named
// `terminal:<workspaceKey>`. Every other reader (the agent, a helper) is shown
// too, because the point of the daemon is that those cursors are separate and
// a person may want to see that a helper has read what they have not.
import type { CliDaemonReader, CliDaemonRoom, CliDaemonRooms } from '../../daemon/cli-daemon';

export type CliRoomsTone = 'neutral' | 'success' | 'warning';

export interface CliRoomReaderView {
  name: string;
  kind: string;
  /** Events past this reader's cursor: what it has not been shown. */
  behind: number;
  connected: boolean;
}

export interface CliRoomView {
  roomKey: string;
  incidentId: string;
  slug: string;
  connection: string;
  /** The person's own count, the one the terminal status line shows. */
  untoldForPerson: number;
  readers: CliRoomReaderView[];
}

export interface CliRoomsView {
  /** Nothing to render: no daemon on this machine, the common case. */
  hidden: boolean;
  label: string;
  tone: CliRoomsTone;
  /** Where the daemon was looked for, so a person can check. */
  socketPath: string;
  rooms: CliRoomView[];
}

const TERMINAL_PREFIX = 'terminal:';

function behind(room: CliDaemonRoom, reader: CliDaemonReader): number {
  return Math.max(0, room.maxSeq - Math.max(reader.cursor, -1));
}

function personUntold(room: CliDaemonRoom): number {
  const terminals = room.readers.filter((r) => r.kind === 'terminal' || r.name.startsWith(TERMINAL_PREFIX));
  if (terminals.length === 0) return 0;
  return Math.max(...terminals.map((r) => behind(room, r)));
}

export function buildCliRoomsView(state: CliDaemonRooms | undefined): CliRoomsView {
  if (!state || !state.available) {
    return { hidden: true, label: '', tone: 'neutral', socketPath: state?.socketPath ?? '', rooms: [] };
  }
  const rooms: CliRoomView[] = state.rooms.map((room) => ({
    roomKey: room.roomKey,
    incidentId: room.incidentId,
    slug: room.slug,
    connection: room.connection,
    untoldForPerson: personUntold(room),
    readers: room.readers.map((r) => ({ name: r.name, kind: r.kind, behind: behind(room, r), connected: r.connected })),
  }));
  if (rooms.length === 0) {
    return { hidden: false, label: 'Terminal: no room', tone: 'neutral', socketPath: state.socketPath, rooms };
  }
  const untold = rooms.reduce((sum, r) => sum + r.untoldForPerson, 0);
  const disconnected = rooms.some((r) => r.connection !== 'live');
  const roomWord = rooms.length === 1 ? 'room' : 'rooms';
  let label = rooms.length === 1 ? `Terminal: #${rooms[0]!.incidentId}` : `Terminal: ${rooms.length} ${roomWord}`;
  if (untold > 0) label += ` · ${untold} new`;
  if (disconnected) label += ' · reconnecting';
  return { hidden: false, label, tone: disconnected ? 'warning' : 'success', socketPath: state.socketPath, rooms };
}
