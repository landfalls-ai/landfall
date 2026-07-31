import React, { useMemo, useState } from 'react';
import {
  appendIncidentEvent,
  createIncident,
  type Incident,
} from '../api';
import { useIncidentSocket } from './useIncidentSocket';
import { track } from '../analytics/client';

interface LiveIncidentProps {
  slug: string;
}

const EVENT_TYPES = [
  'incident.opened',
  'status.changed',
  'severity.changed',
] as const;
type EventType = (typeof EVENT_TYPES)[number];

// The single payload field maps to the key each event type folds over, so the
// projected state visibly reacts (see incident-events projection, US7).
const PAYLOAD_KEY: Record<EventType, string> = {
  'incident.opened': 'title',
  'status.changed': 'status',
  'severity.changed': 'severity',
};

const PAYLOAD_PLACEHOLDER: Record<EventType, string> = {
  'incident.opened': 'Incident title',
  'status.changed': 'e.g. mitigating, resolved',
  'severity.changed': 'e.g. sev1, sev2',
};

export function LiveIncident({ slug }: LiveIncidentProps): React.ReactElement {
  const [incident, setIncident] = useState<Incident | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [eventType, setEventType] = useState<EventType>('incident.opened');
  const [payloadValue, setPayloadValue] = useState('');
  const [appending, setAppending] = useState(false);
  const [appendError, setAppendError] = useState<string | null>(null);

  const incidentId = incident?.id ?? null;
  const { status, events, snapshot, error } = useIncidentSocket(
    slug,
    incidentId,
  );

  // Next free seq for optimistic concurrency: seqs are 0-based and contiguous,
  // so the next expected seq is one past the highest we've observed (live event
  // or snapshot throughSeq), or 0 before anything exists.
  const nextSeq = useMemo(() => {
    const maxEventSeq = events.reduce((m, e) => Math.max(m, e.seq), -1);
    const snapSeq = snapshot?.throughSeq ?? -1;
    return Math.max(maxEventSeq, snapSeq) + 1;
  }, [events, snapshot]);

  const projected = snapshot?.state ?? null;

  async function onCreate(): Promise<void> {
    setCreateError(null);
    setCreating(true);
    try {
      const created = await createIncident(slug);
      // This form is a manual, ad-hoc creation tool — never feature 036's
      // server-seeded first-run demo incident (which has no client-side
      // creation call site at all, so is_demo is always false here).
      track('incident.created', { source: 'manual', is_demo: false });
      setIncident(created);
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : 'Could not create incident',
      );
    } finally {
      setCreating(false);
    }
  }

  async function onAppend(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!incidentId) {
      return;
    }
    setAppendError(null);
    setAppending(true);
    try {
      await appendIncidentEvent(slug, incidentId, {
        type: eventType,
        expectedSeq: nextSeq,
        payload: { [PAYLOAD_KEY[eventType]]: payloadValue.trim() },
      });
      // The appended event arrives back over the socket; no local echo needed.
      setPayloadValue('');
    } catch (err) {
      setAppendError(
        err instanceof Error ? err.message : 'Could not append event',
      );
    } finally {
      setAppending(false);
    }
  }

  return (
    <div className="card">
      <h1>Live incident</h1>
      <p className="muted">
        A realtime slice of the conversation → canvas spine: append an event and
        watch the timeline and projected state update over the socket.
      </p>

      {!incident ? (
        <>
          {createError && <p className="error">{createError}</p>}
          <button
            type="button"
            className="button"
            disabled={creating}
            onClick={() => void onCreate()}
          >
            {creating ? 'Creating…' : 'New incident'}
          </button>
        </>
      ) : (
        <>
          <div className="incident-head">
            {/* Feature 031: show the human-readable id, never the raw uuid. */}
            <span className="incident-id">{incident.displayId ?? incident.title ?? `Incident ${incident.number ?? ''}`.trim()}</span>
            <span className={`ws-status ws-${status}`}>{status}</span>
          </div>

          <form onSubmit={(e) => void onAppend(e)}>
            <label htmlFor="incident-event-type">Event type</label>
            <select
              id="incident-event-type"
              value={eventType}
              onChange={(e) => setEventType(e.target.value as EventType)}
            >
              {EVENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            <label htmlFor="incident-payload">
              Payload ({PAYLOAD_KEY[eventType]})
            </label>
            <input
              id="incident-payload"
              type="text"
              required
              placeholder={PAYLOAD_PLACEHOLDER[eventType]}
              value={payloadValue}
              onChange={(e) => setPayloadValue(e.target.value)}
            />

            {appendError && <p className="error">{appendError}</p>}
            <button
              type="submit"
              disabled={appending || payloadValue.trim() === ''}
            >
              {appending ? 'Appending…' : `Append event (seq ${nextSeq})`}
            </button>
          </form>

          <div className="incident-state">
            <h2 className="section-title">Projected state</h2>
            {projected ? (
              <dl className="sso-details">
                {(['title', 'status', 'severity'] as const).map((key) => (
                  <div key={key} className="sso-detail">
                    <dt>{key}</dt>
                    <dd>{formatValue(projected[key])}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="muted small">
                Waiting for snapshot from the realtime gateway…
              </p>
            )}
          </div>

          <div className="incident-timeline">
            <h2 className="section-title">Live timeline</h2>
            {error && <p className="error">{error}</p>}
            {events.length === 0 ? (
              <p className="muted small">
                No events yet — append one above to see it stream in.
              </p>
            ) : (
              <ul className="timeline-items">
                {events.map((evt) => (
                  <li key={evt.seq} className="timeline-item">
                    <span className="timeline-seq">#{evt.seq}</span>
                    <div className="timeline-body">
                      <span className="timeline-type">{evt.type}</span>
                      <span className="timeline-payload">
                        {JSON.stringify(evt.payload ?? {})}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === '') {
    return '—';
  }
  return typeof value === 'string' ? value : JSON.stringify(value);
}
