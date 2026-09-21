// cli-rooms-indicator.spec.tsx — the panel shows the CLI daemon's rooms and the
// person's own untold count (specs/20260922-local-room-daemon, FR-012, T036).
import { renderToStaticMarkup } from 'react-dom/server';

import type { CliDaemonRooms } from '../src/daemon/cli-daemon';
import { CliRoomsIndicator } from '../src/panel/ui/CliRoomsIndicator';
import { buildCliRoomsView } from '../src/panel/ui/cli-rooms-view';

const oneRoom: CliDaemonRooms = {
  available: true,
  socketPath: '/Users/alice/.local/state/landfall/run/daemon.sock',
  lastAnsweredAtMs: 1_789_950_000_000,
  rooms: [
    {
      roomKey: 'http://x/o/acme/inc-1',
      incidentId: 'inc-1',
      slug: 'acme',
      connection: 'live',
      maxSeq: 41,
      readers: [
        { name: 'claude-code:ws:1', kind: 'agent', host: 'claude-code', cursor: 41, connected: true },
        { name: 'claude-code:ws:2', kind: 'agent', host: 'claude-code', cursor: 36, connected: true },
        { name: 'terminal:ws', kind: 'terminal', host: '', cursor: 33, connected: true },
      ],
    },
  ],
};

describe('buildCliRoomsView', () => {
  it('is hidden when no daemon answered: the common case, not an error', () => {
    expect(buildCliRoomsView(undefined).hidden).toBe(true);
    expect(buildCliRoomsView({ available: false, socketPath: '/x/daemon.sock', rooms: [] }).hidden).toBe(true);
  });

  it("the pill carries the PERSON's count: the terminal reader's, not the agent's or a helper's", () => {
    const view = buildCliRoomsView(oneRoom);
    expect(view.hidden).toBe(false);
    expect(view.label).toBe('Terminal: #inc-1 · 8 new');
    expect(view.tone).toBe('success');
    expect(view.rooms[0]!.untoldForPerson).toBe(8);
    expect(view.rooms[0]!.readers.map((r) => [r.name, r.behind])).toEqual([
      ['claude-code:ws:1', 0],
      ['claude-code:ws:2', 5],
      ['terminal:ws', 8],
    ]);
  });

  it('a daemon with no room says so, and a reconnecting room changes the tone', () => {
    expect(buildCliRoomsView({ ...oneRoom, rooms: [] }).label).toBe('Terminal: no room');
    const view = buildCliRoomsView({
      ...oneRoom,
      rooms: [{ ...oneRoom.rooms[0]!, connection: 'reconnecting' }, { ...oneRoom.rooms[0]!, roomKey: 'k2', incidentId: 'inc-2', readers: [] }],
    });
    expect(view.label).toBe('Terminal: 2 rooms · 8 new · reconnecting');
    expect(view.tone).toBe('warning');
  });

  it('a reader that has never read (cursor -1) is behind by the whole room', () => {
    const view = buildCliRoomsView({
      ...oneRoom,
      rooms: [{ ...oneRoom.rooms[0]!, readers: [{ name: 'terminal:ws', kind: 'terminal', host: '', cursor: -1, connected: true }] }],
    });
    expect(view.rooms[0]!.untoldForPerson).toBe(42);
  });
});

describe('CliRoomsIndicator', () => {
  it('renders nothing without a daemon', () => {
    expect(renderToStaticMarkup(<CliRoomsIndicator rooms={undefined} />)).toBe('');
    expect(renderToStaticMarkup(<CliRoomsIndicator rooms={{ available: false, socketPath: '', rooms: [] }} />)).toBe('');
  });

  it('renders the pill with the room and the count, closed by default', () => {
    const html = renderToStaticMarkup(<CliRoomsIndicator rooms={oneRoom} />);
    expect(html).toContain('data-cli-rooms="1"');
    expect(html).toContain('Terminal: #inc-1 · 8 new');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('role="dialog"');
  });
});
