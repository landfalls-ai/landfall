// OnCallPanelBody (story #212/#213, epic #193 P0-3) — the pure presentational
// half of OnCallPanel, deliberately in its OWN file with no import of
// `useOnCallSchedule`/`api/oncall` as a VALUE (type-only import erases at
// compile time). `OnCallPanel.tsx` imports `../../../api/oncall` (which uses
// `import.meta` for its base URL), and this project's test convention cannot
// import that at all — apps/web/jest.config.ts runs plain CommonJS, and
// `import.meta` is a syntax error there. Splitting the file is what lets
// `OnCallPanel.test.tsx` render this component via `renderToStaticMarkup`
// without pulling that chain in.
import React from 'react';
import { Badge, Card, SectionLabel } from '../../ds';
import { handoffWarningDisplay, panelDisplay, type OnCallShiftDisplay } from './onCallDisplay';
import type { OnCallScheduleView } from '../../api/oncall';

function ShiftRow({ label, shift }: { label: string; shift: OnCallShiftDisplay }): React.ReactElement {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <span className="ds-muted" style={{ fontSize: 12, minWidth: 48 }}>
        {label}
      </span>
      {shift.responders.map((r) => (
        <Badge key={r.displayName} small tone="neutral" title={r.displayName}>
          {r.initials} {r.displayName}
        </Badge>
      ))}
    </div>
  );
}

/**
 * Pure presentational body — takes an already-fetched view and renders it, or
 * `null` when there is nothing to show (US1 AC3, FR-008).
 */
export function OnCallPanelBody({ view, nowMs }: { view: OnCallScheduleView | undefined; nowMs: number }): React.ReactElement | null {
  if (!view) return null;
  const display = panelDisplay(view.resolution);
  // No coverage / lookup-failed with nothing to show, or no PagerDuty data at
  // all for this org — this surface does not exist (US1 AC3).
  if (!display || (!display.current && !display.next)) return null;

  const warning = view.handoffWarning ? handoffWarningDisplay(view.handoffWarning, nowMs) : null;

  return (
    <Card className="wr-oncall" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <SectionLabel>On-call</SectionLabel>
        {display.outcome === 'no-coverage' && (
          <Badge small tone="warning">
            no one currently on call
          </Badge>
        )}
      </div>

      {display.current && <ShiftRow label="now" shift={display.current} />}
      {display.next && <ShiftRow label="next" shift={display.next} />}

      {warning && (
        <div className="ds-muted" style={{ fontSize: 12 }}>
          {warning.outgoing.displayName} hands off to {warning.incoming.displayName} in {warning.minutesUntil} min
        </div>
      )}
    </Card>
  );
}
