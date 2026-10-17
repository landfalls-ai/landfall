// ScheduleList — every schedule with who is on call now and who is next
// (specs/20261017-130858-native-oncall, User Story 1). Pure.
import React from 'react';
import type { ScheduleSummary } from '../../api/nativeOnCall';
import { formatInZone } from './zones';

export const NO_SCHEDULES = 'No schedules yet.';
export const GAP_NOW = 'Nobody is on call right now.';

export function ScheduleList({
  schedules,
  selectedId,
  onSelect,
}: {
  schedules: readonly ScheduleSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}): React.ReactElement {
  if (schedules.length === 0) return <p className="oc-hint" data-testid="oc-no-schedules">{NO_SCHEDULES}</p>;
  return (
    <ul className="oc-schedules" aria-label="Schedules">
      {schedules.map((s) => (
        <li key={s.id}>
          <button
            type="button"
            className={`oc-schedule${s.id === selectedId ? ' oc-schedule--on' : ''}`}
            aria-pressed={s.id === selectedId}
            data-testid="oc-schedule"
            onClick={() => onSelect(s.id)}
          >
            <span className="oc-schedule-name">{s.name}</span>
            <span className="oc-schedule-zone">{s.timeZone}</span>
            {s.now ? (
              <span className="oc-schedule-now">
                On call now: {s.now.displayName}, until {formatInZone(s.now.until, s.timeZone)}
              </span>
            ) : (
              <span className="oc-schedule-gap" role="status">
                {GAP_NOW}
              </span>
            )}
            {s.next ? (
              <span className="oc-schedule-next">
                Next: {s.next.displayName}, until {formatInZone(s.next.until, s.timeZone)}
              </span>
            ) : (
              <span className="oc-schedule-next">Nobody is scheduled after this.</span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}
