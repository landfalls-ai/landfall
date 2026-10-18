// RecoveredAlertNotice — specs/20261018-ui-overhaul (T043, research R5). When the
// alert provider reports a recovery and the room is still open, the room says so
// in one line at the top of the canvas. The line used to live only on the
// Status tab (`alert-recovered-line`), which merged into Comms; it is a Notice
// because it must stay visible: the room does NOT close itself on a recovery, a
// person resolves it, and a responder who reads "recovered" must not assume it did.
//
// Pure over the timeline, so the canvas renders it and the header's state popover
// can render the same component from the same events.
import React from 'react';
import { Notice } from '../ds';
import type { IncidentEvent } from '../api/incidents';
import { fmtTime } from '../lib/format';
import { providerLabel } from './messageRenderers';

export interface RecoveredAlert {
  at: string;
  /** "Datadog", "PagerDuty": who reported it. */
  by: string;
}

/**
 * The latest provider follow-up, when it is a recovery. A repeat after a
 * recovery (`trigger.repeated`) means the alert fired again, so it clears the line.
 */
export function recoveredAlert(events: readonly IncidentEvent[]): RecoveredAlert | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i];
    if (e.type === 'trigger.repeated') return null;
    if (e.type === 'trigger.recovered') {
      if (!e.occurredAt) return null;
      const source = String((e.payload as Record<string, unknown> | undefined)?.source ?? '');
      return { at: e.occurredAt, by: source ? providerLabel(source) : 'The alert provider' };
    }
  }
  return null;
}

/** The sentence, with the one fact a responder needs next: the room is still open. */
export function recoveredAlertText(r: RecoveredAlert): string {
  const when = fmtTime(r.at);
  return `${r.by} reports the alert recovered${when ? ` at ${when}` : ''}. The room is still open.`;
}

export function RecoveredAlertNotice({ events, open = true }: { events: readonly IncidentEvent[]; open?: boolean }): React.ReactElement | null {
  if (!open) return null;
  const r = recoveredAlert(events);
  if (!r) return null;
  return (
    <div className="wr-recovered-notice" data-testid="alert-recovered-line">
      <Notice tone="info">{recoveredAlertText(r)}</Notice>
    </div>
  );
}
