// CliRoomsIndicator.tsx — the rooms the `landfall` CLI's daemon holds on this
// machine, and how far each reader is behind (feature
// 20260922-local-room-daemon, US5 / FR-012).
//
// Same chrome as `GuardrailIndicator`: one always-visible pill in the status
// bar, the detail one click away in a popover. Rendered ONLY when a daemon
// answered the last poll: a machine with no daemon (no agent has joined a room
// from it, or the daemon idled out) is the common case and gets nothing here
// rather than an "unavailable" pill nobody can act on. A daemon that is
// running with no room open IS shown ("Terminal: no room"), because that is a
// state a person can act on: the daemon lives a minute past its last reader.
//
// The count in the pill is the person's own: the terminal reader's, the same
// number `landfall status` prints in their prompt. The popover lists every
// reader of every room with what it has not been shown, which is the whole
// point of per-reader cursors: a helper reading ahead does not make the
// person's count drop, and here they can see both.
import { useEffect, useRef, useState, type JSX } from 'react';

import { StatusDot } from '@landfall/warroom-ui';

import type { CliDaemonRooms } from '../../daemon/cli-daemon';
import { buildCliRoomsView } from './cli-rooms-view';

export interface CliRoomsIndicatorProps {
  rooms: CliDaemonRooms | undefined;
}

export function CliRoomsIndicator({ rooms }: CliRoomsIndicatorProps): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const view = buildCliRoomsView(rooms);

  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent): void => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  if (view.hidden) return null;

  return (
    <div className="edge-cli-rooms" ref={ref} data-cli-rooms={view.rooms.length}>
      <button
        type="button"
        className="edge-cli-rooms__trigger"
        aria-expanded={open}
        aria-label={`Terminal rooms: ${view.label}. Click for details.`}
        onClick={() => setOpen((v) => !v)}
      >
        <StatusDot tone={view.tone} />
        <span>{view.label}</span>
      </button>
      {open ? (
        <div className="edge-cli-rooms__popover" role="dialog" aria-label="Terminal rooms">
          <p className="edge-cli-rooms__lede">
            Rooms the <code>landfall</code> CLI holds open on this machine, and what each reader has not been shown yet.
            The count in the pill is yours: the same number your terminal's status line prints.
          </p>
          {view.rooms.length === 0 ? <p className="edge-cli-rooms__empty">The daemon is running with no room open.</p> : null}
          {view.rooms.map((room) => (
            <section className="edge-cli-rooms__room" key={room.roomKey}>
              <h3 className="edge-cli-rooms__title">
                #{room.incidentId}
                {room.slug ? <span className="edge-cli-rooms__slug"> {room.slug}</span> : null}
                {room.connection !== 'live' ? <span className="edge-cli-rooms__conn"> · {room.connection}</span> : null}
              </h3>
              <ul className="edge-cli-rooms__readers">
                {room.readers.map((reader) => (
                  <li key={reader.name} className="edge-cli-rooms__reader" data-reader-kind={reader.kind}>
                    <span className="edge-cli-rooms__reader-name">{reader.name}</span>
                    <span className="edge-cli-rooms__reader-behind">
                      {reader.behind === 0 ? 'up to date' : `${reader.behind} unread`}
                      {reader.connected ? '' : ' · away'}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <p className="edge-cli-rooms__where">
            <code>landfall rooms</code> prints the same table. Socket: <code>{view.socketPath}</code>
          </p>
        </div>
      ) : null}
    </div>
  );
}
