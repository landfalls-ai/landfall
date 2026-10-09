// frames.tsx — the switchboard and the room card, as Landfall's MCP Apps draw them
// inside somebody else's chat window (specs/20261008-150000-edge-components FR-10).
//
// Presentational only: every prop is already narrowed by `bridge.ts`, every string is
// rendered as text, and the only actions are callbacks the entry wires to the host
// bridge (a fixed read tool, or an https link the frame built itself). Kept apart from
// the widget renderers so these two frames do not carry the canvas's chart code.
import React from 'react';
import { Badge, severityTone } from '../ds/Badge';
import { Brand } from '../ds/Brand';
import type { IncidentCard, IncidentsPayload, RoomPayload, RoomPerson } from './bridge';

/** Words for a claim's standing, from the connector's confidence basis. */
const STANDING: Record<string, string> = {
  'admitted-claim': 'admitted',
  'verified-observation': 'verified',
  'recorded-fact': 'on record',
  'staged-claim': 'staged',
  'agent-hypothesis': 'theory',
  'gate-disabled': 'not checked',
};

export function standingOf(basis: string | undefined, confidence?: string): string | undefined {
  if (basis && STANDING[basis]) return STANDING[basis];
  if (confidence === 'established') return 'established';
  if (confidence === 'working-theory') return 'not established';
  return undefined;
}

function initials(name: string): string {
  const parts = name.trim().split(/[\s._@-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.trim().slice(0, 2).toUpperCase() || '?';
}

/** "HH:MMZ" from an ISO time, or nothing. */
export function clock(at: string | undefined): string {
  return at && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(at) ? `${at.slice(11, 16)}Z` : '';
}

export function peopleLine(n: number | undefined): string | undefined {
  if (n === undefined) return undefined;
  if (n === 0) return 'Nobody in the room yet';
  return n === 1 ? '1 person in the room' : `${n} people in the room`;
}

function stripeTone(severity: string | undefined): string {
  if (!severity) return 'none';
  return severityTone(severity);
}

function Head({ title, count }: { title: string; count?: string }): React.ReactElement {
  return (
    <header className="lf-head">
      <Brand size={15} />
      <span className="lf-head-title">{title}</span>
      {count ? <span className="lf-pill">{count}</span> : null}
    </header>
  );
}

function Avatar({ name, presence }: { name: string; presence?: 'here' | 'away' }): React.ReactElement {
  return (
    <span className={`lf-av${presence ? ` lf-av--${presence}` : ''}`} title={name} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

// ---------------------------------------------------------------------------
// The switchboard
// ---------------------------------------------------------------------------

export interface IncidentsViewProps {
  payload: IncidentsPayload | null;
  onShowRoom?: (incident: string) => void;
  onOpen?: (url: string) => void;
  /** The incident whose room is being fetched. */
  loading?: string;
  error?: string;
}

function IncidentRow({ card, onShowRoom, loading }: { card: IncidentCard; onShowRoom?: (i: string) => void; loading?: string }): React.ReactElement {
  const people = peopleLine(card.people);
  return (
    <li className={`lf-card lf-inc lf-sev--${stripeTone(card.severity)}`}>
      <div className="lf-inc-main">
        <div className="lf-row">
          <b className="lf-inc-name">
            {card.incident} <span className="lf-inc-title">{card.title}</span>
          </b>
        </div>
        <div className="lf-row lf-meta">
          {card.severity ? <Badge tone={severityTone(card.severity)} small>{card.severity}</Badge> : null}
          {card.status ? <span className="lf-pill">{card.status}</span> : null}
          {card.elapsed ? <span>open {card.elapsed}</span> : null}
          {people ? <span>{people}</span> : null}
        </div>
      </div>
      {onShowRoom ? (
        <button
          type="button"
          className="ds-btn ds-btn--outline ds-btn--sm"
          disabled={loading !== undefined}
          onClick={() => onShowRoom(card.incident)}
        >
          {loading === card.incident ? 'Loading the room' : 'Show the room'}
        </button>
      ) : null}
    </li>
  );
}

export function IncidentsView({ payload, onShowRoom, onOpen, loading, error }: IncidentsViewProps): React.ReactElement {
  if (!payload) return <div className="lf-empty">Waiting for the incident list.</div>;
  const n = payload.incidents.length;
  return (
    <div className="lf-app">
      <Head title="Open incidents" count={payload.org ? `${payload.org} · ${n}` : String(n)} />
      {error ? <p className="lf-error" role="status">{error}</p> : null}
      {n === 0 ? (
        <p className="lf-empty">No incident is open right now.</p>
      ) : (
        <ul className="lf-list">
          {payload.incidents.map((card) => (
            <IncidentRow key={card.incident} card={card} onShowRoom={onShowRoom} loading={loading} />
          ))}
        </ul>
      )}
      {payload.openUrl && onOpen ? (
        <footer className="lf-foot">
          <a
            className="ds-btn ds-btn--primary ds-btn--sm"
            href={payload.openUrl}
            onClick={(e) => {
              // The host owns navigation; a frame cannot open a top-level window.
              e.preventDefault();
              onOpen(payload.openUrl as string);
            }}
          >
            Open in Landfall
          </a>
        </footer>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The room card
// ---------------------------------------------------------------------------

export interface RoomViewProps {
  room: RoomPayload | null;
  onRefresh?: () => void;
  onOpen?: (url: string) => void;
  /** Present when the card is drawn inside the switchboard. */
  onBack?: () => void;
  refreshing?: boolean;
  error?: string;
}

function PersonRow({ p }: { p: RoomPerson }): React.ReactElement {
  const standing = p.latest ? standingOf(p.latest.basis, p.latest.confidence) : undefined;
  const sub = [p.via, p.doing].filter(Boolean).join(' · ');
  return (
    <li className="lf-person">
      <Avatar name={p.name} presence={p.presence} />
      <div className="lf-person-main">
        <div className="lf-row">
          <b>{p.name}</b>
          {p.presence === 'here' ? <span className="lf-here">here</span> : null}
          {p.presence === 'away' ? <span className="lf-away">away</span> : null}
        </div>
        {sub ? <div className="lf-sub">{sub}</div> : null}
        {p.latest ? (
          <div className="lf-latest">
            {standing ? <span className="lf-pill">{standing}</span> : null}
            <q>{p.latest.text}</q>
          </div>
        ) : (
          <div className="lf-sub">Nothing shared yet</div>
        )}
      </div>
    </li>
  );
}

export function RoomView({ room, onRefresh, onOpen, onBack, refreshing, error }: RoomViewProps): React.ReactElement {
  if (!room) return <div className="lf-empty">Waiting for the room.</div>;
  const opened = [room.elapsed ? `open ${room.elapsed}` : '', room.phase ?? ''].filter(Boolean).join(' · ');
  return (
    <div className={`lf-app lf-room lf-sev--${stripeTone(room.severity)}`}>
      <Head title="War room" />
      <section className="lf-card lf-room-head">
        <div className="lf-row lf-between">
          <b className="lf-inc-name">
            {room.incident} <span className="lf-inc-title">{room.title}</span>
          </b>
          <span className="lf-row">
            {room.severity ? <Badge tone={severityTone(room.severity)} small>{room.severity}</Badge> : null}
            {room.status ? <span className="lf-pill">{room.status}</span> : null}
          </span>
        </div>
        {opened ? <div className="lf-sub">{opened}</div> : null}
        {room.focus ? (
          <div className="lf-sub">
            Focus: {room.focus.text}
            {room.focus.by ? `, set by ${room.focus.by}` : ''}
          </div>
        ) : null}
      </section>
      {error ? <p className="lf-error" role="status">{error}</p> : null}

      <div className="lf-grid2">
        <section className="lf-card">
          <h2 className="lf-h">
            Established <span className="lf-count">{room.established.length}</span>
          </h2>
          {room.established.length ? (
            <ul className="lf-claims">
              {room.established.map((c, i) => (
                <li key={i}>{c.statement}</li>
              ))}
            </ul>
          ) : (
            <p className="lf-sub">Nothing is established yet.</p>
          )}
        </section>
        <section className="lf-card">
          <h2 className="lf-h">
            Open <span className="lf-count">{room.open.length}</span>
          </h2>
          {room.open.length ? (
            <ul className="lf-claims lf-claims--open">
              {room.open.map((c, i) => (
                <li key={i}>
                  {c.statement}
                  {standingOf(c.basis) ? <span className="lf-pill">{standingOf(c.basis)}</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="lf-sub">No open questions on record.</p>
          )}
          {room.open.length ? <p className="lf-note">Open items are not established. Do not treat them as the cause.</p> : null}
        </section>
      </div>

      <section className="lf-card">
        <h2 className="lf-h">
          In the room <span className="lf-count">{room.people.length}</span>
        </h2>
        {room.people.length ? (
          <ul className="lf-people">
            {room.people.map((p) => (
              <PersonRow key={p.name} p={p} />
            ))}
          </ul>
        ) : (
          <p className="lf-sub">Nobody has joined from an editor or written in the room yet.</p>
        )}
      </section>

      {room.timeline.length ? (
        <section className="lf-card">
          <h2 className="lf-h">Latest in the room</h2>
          <ol className="lf-timeline">
            {room.timeline.map((e, i) => (
              <li key={i}>
                <span className="lf-time">{clock(e.at)}</span>
                <b>{e.who}</b> <span>{e.text}</span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <footer className="lf-foot">
        {onBack ? (
          <button type="button" className="ds-btn ds-btn--ghost ds-btn--sm" onClick={onBack}>
            Back to incidents
          </button>
        ) : null}
        {onRefresh ? (
          <button type="button" className="ds-btn ds-btn--outline ds-btn--sm" disabled={refreshing} onClick={onRefresh}>
            {refreshing ? 'Refreshing' : 'Refresh'}
          </button>
        ) : null}
        {room.openUrl && onOpen ? (
          <a
            className="ds-btn ds-btn--primary ds-btn--sm"
            href={room.openUrl}
            onClick={(e) => {
              e.preventDefault();
              onOpen(room.openUrl as string);
            }}
          >
            Open in Landfall
          </a>
        ) : null}
      </footer>
    </div>
  );
}
