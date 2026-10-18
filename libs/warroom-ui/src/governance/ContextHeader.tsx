// ContextHeader.tsx — one line above the ledger (spec 20260929-201526,
// FR-021, FR-022): how many agents are up to date (opening the roster), and
// "+ Propose" (opening the composer).
//
// specs/20261018-ui-overhaul (T045): it used to lead with a counts line ("3 in
// context · 3 waiting · 1 removed · times in UTC"), which the filter chips just
// below it repeat with the same numbers. The line is gone. "times in UTC" is the
// ledger's visible time column header (LedgerView), and "No agents joined" is the
// room bar's people popover ("Nobody has joined yet"), so the sync pill appears
// only when there is a roster to be up to date with.
import React from 'react';

import { Button } from '../ds';
import type { ClaimClass } from '../api/admission';
import type { RosterEntry } from '../api/governance';
import { ProposeForm } from './ProposeForm';
import { PullRoster, syncSummary } from './PullRoster';

export function ContextHeader({
  roster,
  now,
  canPropose,
  onStage,
  initialOpen,
}: {
  roster: RosterEntry[];
  now: string;
  canPropose: boolean;
  onStage: (statement: string, claimClass: ClaimClass, confidence?: number) => void;
  /** Test seam. */
  initialOpen?: 'roster' | 'propose';
}): React.ReactElement {
  const [open, setOpen] = React.useState<'roster' | 'propose' | null>(initialOpen ?? null);
  const sync = syncSummary(roster);
  const toggle = (which: 'roster' | 'propose'): void =>
    setOpen((cur) => (cur === which ? null : which));
  return (
    <>
      <div className="gov-head">
        <span className="gov-head-actions">
          {sync.total > 0 && (
            <button
              type="button"
              className="gov-pill"
              aria-expanded={open === 'roster'}
              data-testid="sync-pill"
              onClick={() => toggle('roster')}
            >
              <span
                className={`gov-pill-dot${sync.current < sync.total ? ' gov-pill-dot--behind' : ''}`}
                aria-hidden="true"
              />
              {`${sync.current} of ${sync.total} agents up to date`}
            </button>
          )}
          {canPropose && (
            <Button small aria-expanded={open === 'propose'} onClick={() => toggle('propose')}>
              + Propose
            </Button>
          )}
        </span>
      </div>
      {open === 'roster' && (
        <div data-testid="context-people">
          <PullRoster roster={roster} now={now} />
        </div>
      )}
      {open === 'propose' && canPropose && (
        <div data-testid="context-propose" className="gov-panel">
          <ProposeForm onStage={onStage} onDone={() => setOpen(null)} />
        </div>
      )}
    </>
  );
}
