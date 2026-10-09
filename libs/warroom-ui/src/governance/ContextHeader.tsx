// ContextHeader.tsx — one line above the ledger (spec 20260929-201526,
// FR-021, FR-022): the counts, how many agents are up to date (opening the
// roster), and "+ Propose" (opening the composer).
import React from 'react';

import { Button } from '../ds';
import type { ClaimClass } from '../api/admission';
import type { GovernanceStatus, RosterEntry } from '../api/governance';
import { relativeTime } from './format';
import { ProposeForm } from './ProposeForm';
import { PullRoster, syncSummary } from './PullRoster';

export function ContextHeader({
  status,
  roster,
  now,
  canPropose,
  onStage,
  initialOpen,
}: {
  status: GovernanceStatus;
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
        <div className="gov-status" data-testid="governance-status">
          <span>
            <b>{status.inContext}</b> in context · <b>{status.waiting}</b> waiting ·{' '}
            <b>{status.removed}</b> removed
          </span>
          <span className="gov-utc">
            {status.lastChangeAt ? `changed ${relativeTime(status.lastChangeAt, now)} · ` : ''}times
            in UTC
          </span>
        </div>
        <span className="gov-head-actions">
          <button
            type="button"
            className="gov-pill"
            aria-expanded={open === 'roster'}
            data-testid="sync-pill"
            onClick={() => toggle('roster')}
          >
            <span
              className={`gov-pill-dot${sync.total === 0 || sync.current < sync.total ? ' gov-pill-dot--behind' : ''}`}
              aria-hidden="true"
            />
            {sync.total === 0
              ? 'No agents joined'
              : `${sync.current} of ${sync.total} agents up to date`}
          </button>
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
