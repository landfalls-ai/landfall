// NeedsYouStrip.tsx — the waiting items the viewer's vote can decide, above
// the ledger (spec 20260929-201526, FR-024). Oldest-first reading puts new
// items at the bottom; this keeps anything that needs the viewer on the first
// screen, with the vote one click away.
import React from 'react';

import { Button } from '../ds';
import type { ContextItem } from '../api/governance';
import { Actor } from './ActorMark';
import { WaitingVoteButtons } from './actions';
import { hhmm, needText } from './itemView';
import { refKey } from './format';
import type { ItemActions } from './votes';

export function NeedsYouStrip({
  items,
  actions,
  canVote,
  viewerHumanActorId,
  pending,
  onJump,
}: {
  items: readonly ContextItem[];
  actions: ItemActions;
  canVote: boolean;
  viewerHumanActorId?: string;
  pending?: boolean;
  onJump: (key: string) => void;
}): React.ReactElement | null {
  if (!viewerHumanActorId || items.length === 0) return null;
  return (
    <section className="gov-needs" data-testid="needs-you" aria-label="Needs your vote">
      <div className="gov-needs-title">
        <span className="gov-mark gov-mark--you" aria-hidden="true" />
        Needs your vote
      </div>
      <ul className="gov-needs-list">
        {items.map((item) => {
          const key = refKey(item.ref);
          return (
            <li key={key} className="gov-needs-row" data-needs-item={key}>
              <div style={{ minWidth: 0 }}>
                <div className="gov-needs-text" title={item.statement}>
                  {item.statement}
                </div>
                <div className="gov-needs-by">
                  <Actor actor={item.proposer} small />
                  <span>
                    · {hhmm(item.proposedAt)} · {needText(item)}
                  </span>
                </div>
              </div>
              <div className="gov-needs-vote">
                <WaitingVoteButtons item={item} actions={actions} canVote={canVote} viewerHumanActorId={viewerHumanActorId} pending={pending} />
                <Button variant="ghost" small onClick={() => onJump(key)}>
                  Details
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
