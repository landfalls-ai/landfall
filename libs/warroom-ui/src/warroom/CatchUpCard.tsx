// CatchUpCard: the late-join "catch up" card between the room bar and the chat
// (handoff brief, research R7). Shows what is known, what was tried and what is
// pending. Hidden when there is nothing to say, the incident is not open, or
// the read fails: a missing card is never worse than a wrong one. Dismissal is
// per browser; a compact "Catch up" control brings it back.
import React from 'react';
import { fmtTime } from '../lib/format';
import { useCatchUp } from './hooks/useCatchUp';
import { CatchUpSections } from './CatchUpSections';
import { clearCatchUpDismissed, readCatchUpDismissed, writeCatchUpDismissed } from './state/catchUpDismissed';
import './cards.css';

export function CatchUpCard({
  slug,
  incidentId,
  headSeq,
  incidentOpen,
}: {
  slug: string;
  incidentId: string;
  headSeq: number;
  incidentOpen?: boolean;
}): React.ReactElement | null {
  const open = incidentOpen !== false;
  const [dismissed, setDismissed] = React.useState<boolean>(() => readCatchUpDismissed(incidentId) !== null);
  const { view, isError } = useCatchUp(slug, incidentId, headSeq, open && !dismissed);

  if (!open || isError) return null;

  if (dismissed) {
    return (
      <div className="wr-catchup wr-catchup--compact">
        <button
          type="button"
          className="wr-card-btn"
          onClick={() => {
            clearCatchUpDismissed(incidentId);
            setDismissed(false);
          }}
        >
          Catch up
        </button>
      </div>
    );
  }

  if (!view || view.empty) return null;

  const time = fmtTime(view.asOf);
  return (
    <section className="wr-catchup" aria-label="Catch up">
      <div className="wr-catchup-head">
        <span className="wr-catchup-title">Catch up{time ? ` · as of ${time}` : ''}</span>
        <button
          type="button"
          className="wr-card-btn"
          aria-label="Dismiss catch up"
          onClick={() => {
            writeCatchUpDismissed(incidentId, view.asOfSeq);
            setDismissed(true);
          }}
        >
          Dismiss
        </button>
      </div>
      <CatchUpSections view={view} />
    </section>
  );
}
