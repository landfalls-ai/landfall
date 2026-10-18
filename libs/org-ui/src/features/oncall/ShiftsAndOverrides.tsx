// ShiftsList and OverridesPanel — the next 14 days of one schedule and the
// one-off swaps on top of it (specs/20261017-130858-native-oncall, User Stories 1
// and 2). Shifts are shown on the schedule's wall clock with the viewer's own
// clock beside it when the two zones differ; a gap is shown, not hidden.
//
// specs/20261018-ui-overhaul (T059): the overrides intro is an InfoTip beside the
// heading, and errors and the gap count are Notices.
import React, { useState } from 'react';
import { Button, InfoTip, Notice } from '@landfall/warroom-ui';
import { SectionHeader } from '../shared/SectionHeader';
import type { OverrideView, ShiftSegment } from '../../api/nativeOnCall';
import type { OrgMember } from '../../api';
import { buildOverrideWindow } from './model';
import { formatInZone } from './zones';

export const NOBODY_ON_CALL = 'Nobody on call';
export const OVERRIDES_INFO = 'One person on call for a set time.';

export function ShiftsList({
  segments,
  scheduleZone,
  viewerZone,
  title = 'Next 14 days',
  quiet = false,
}: {
  segments: readonly ShiftSegment[];
  scheduleZone: string;
  viewerZone: string;
  title?: string;
  /** The caller already says the zone and counts the gaps (the schedule section does), so this list does not repeat them. */
  quiet?: boolean;
}): React.ReactElement {
  const both = viewerZone !== scheduleZone;
  const gaps = segments.filter((s) => s.source === 'gap').length;
  return (
    <section className="oc-section" aria-label={title} data-testid="oc-shifts">
      <h3 className="oc-h3">{title}</h3>
      {!quiet && (
        <p className="oc-intro">
          Times are in {scheduleZone}
          {both ? `, with your time (${viewerZone}) beside them` : ''}.
        </p>
      )}
      {!quiet && gaps > 0 && <Notice tone="warning">{gaps === 1 ? '1 gap' : `${gaps} gaps`} where nobody is on call.</Notice>}
      {segments.length === 0 ? (
        <p className="oc-hint">Nothing scheduled in this window.</p>
      ) : (
        <ul className="oc-shifts">
          {segments.map((s, i) => (
            <li key={`${s.start}-${i}`} className={`oc-shift${s.source === 'gap' ? ' oc-shift--gap' : ''}`} data-testid="oc-shift">
              <span className="oc-shift-who">
                {s.source === 'gap' ? NOBODY_ON_CALL : (s.displayName ?? 'Former member')}
                {s.source === 'override' && <span className="oc-tag">override</span>}
              </span>
              <span className="oc-shift-when">
                {formatInZone(s.start, scheduleZone)} to {formatInZone(s.end, scheduleZone)}
              </span>
              {both && (
                <span className="oc-shift-mine">
                  your time: {formatInZone(s.start, viewerZone)} to {formatInZone(s.end, viewerZone)}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export interface OverridesPanelProps {
  overrides: readonly OverrideView[];
  scheduleZone: string;
  members: readonly OrgMember[];
  isAdmin: boolean;
  /** The member the viewer is, when known; a non-admin can only cover for themselves. */
  selfUserId?: string;
  onAdd: (input: { userId: string; startsAt: string; endsAt: string }) => void;
  onRemove: (overrideId: string) => void;
  busy?: boolean;
  notice?: string;
  /** A window chosen on the timeline. It fills the form when the panel mounts, so the caller gives the panel a new `key` per pick. */
  prefill?: { start: string; end: string } | null;
}

export function OverridesPanel(props: OverridesPanelProps): React.ReactElement {
  const { overrides, scheduleZone, members, isAdmin, selfUserId, onAdd, onRemove, busy, notice, prefill } = props;
  const [who, setWho] = useState(selfUserId ?? '');
  const [start, setStart] = useState(prefill?.start ?? '');
  const [end, setEnd] = useState(prefill?.end ?? '');
  const [error, setError] = useState<string | undefined>();
  const candidates = isAdmin ? members : members.filter((m) => m.userId === selfUserId);
  const person = who || (!isAdmin ? (selfUserId ?? '') : '');
  const canAdd = isAdmin || Boolean(selfUserId);
  const submit = (): void => {
    if (!person) {
      setError('Choose who covers.');
      return;
    }
    const w = buildOverrideWindow(start, end, scheduleZone);
    if (!w.ok) {
      setError(w.error);
      return;
    }
    setError(undefined);
    onAdd({ userId: person, startsAt: w.startsAt, endsAt: w.endsAt });
    setStart('');
    setEnd('');
  };
  return (
    <section className="oc-section" aria-label="Overrides" data-testid="oc-overrides">
      <SectionHeader title="Overrides" info={<InfoTip label="About overrides">{OVERRIDES_INFO}</InfoTip>} />
      {overrides.length === 0 ? (
        <p className="oc-hint">No upcoming overrides.</p>
      ) : (
        <ul className="oc-overrides">
          {overrides.map((o) => (
            <li key={o.id} className="oc-override" data-testid="oc-override">
              <span className="oc-shift-who">{o.displayName}</span>
              <span className="oc-shift-when">
                {formatInZone(o.startsAt, scheduleZone)} to {formatInZone(o.endsAt, scheduleZone)}
              </span>
              {(isAdmin || o.mine) && (
                <Button small variant="ghost" disabled={busy} onClick={() => onRemove(o.id)}>
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canAdd ? (
        <div className="oc-row oc-add">
          {isAdmin ? (
            <label className="oc-field">
              <span className="oc-label">Who covers</span>
              <select className="oc-input" value={who} onChange={(e) => setWho(e.target.value)}>
                <option value="">Choose a person…</option>
                {candidates.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.displayName}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span className="oc-field">
              <span className="oc-label">Who covers</span>
              <span>You</span>
            </span>
          )}
          <label className="oc-field">
            <span className="oc-label">From ({scheduleZone})</span>
            <input className="oc-input" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label className="oc-field">
            <span className="oc-label">Until ({scheduleZone})</span>
            <input className="oc-input" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
          <Button small variant="primary" busy={busy} onClick={submit}>
            Add override
          </Button>
        </div>
      ) : (
        <p className="oc-hint">An admin can add an override for you.</p>
      )}
      {(error ?? notice) && <Notice tone="danger">{error ?? notice}</Notice>}
    </section>
  );
}
