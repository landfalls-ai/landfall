// ItemPanel.tsx — an open ledger row (spec 20260929-201526, FR-009 to
// FR-011): the full statement, its facts, its whole story, and what the viewer
// can do. The second and last level of disclosure.
import React from 'react';

import type { ContextItem } from '../api/governance';
import { FindingText } from '../findingText/FindingText';
import { ItemActionBar, type ActionMode } from './actions';
import type { OpenChallenge } from './needs';
import { Story } from './ItemStory';
import type { StoryStep } from './story';
import { ruleEngineText } from './story';
import type { ItemActions } from './votes';

function confidence(c: number): string {
  return `${Math.round(c * 100)}%`;
}

export interface ItemPanelProps {
  item: ContextItem;
  steps: readonly StoryStep[];
  actions: ItemActions;
  canVote: boolean;
  viewerHumanActorId?: string;
  viewerIsAdmin?: boolean;
  adminAdmitEnabled?: boolean;
  pending?: boolean;
  challenge?: OpenChallenge | null;
  itemLink?: string;
  now: string;
  /** Test seam: open one of the action bar's disclosures. */
  initialMode?: ActionMode;
}

export function ItemPanel(p: ItemPanelProps): React.ReactElement {
  const { item } = p;
  return (
    <div className="gov-detail" data-testid="row-detail">
      {/* Spec 20260929-230000: the statement as a brief with a linked
          timeline; the text as written when the server kept it. */}
      <FindingText text={item.statementText || item.statement} dateHint={item.proposedAt} />
      <div className="gov-facts">
        <span className="gov-tag" title={ruleEngineText(item.bar)}>
          {item.kind === 'proposal' ? 'Proposal' : 'Finding'}
        </span>
        {item.claimClass && <span className="gov-tag">{item.claimClass}</span>}
        {item.statedConfidence !== undefined && (
          <span className="gov-tag" title="The confidence its proposer stated. Not a vote and not a level.">
            stated {confidence(item.statedConfidence)}
          </span>
        )}
        {item.derivedLevel && (
          <span className="gov-tag" title="The level the evidence supports, worked out by the platform">
            level: {item.derivedLevel}
          </span>
        )}
        {item.subject && <span className="gov-tag">about {item.subject}</span>}
        {item.taintedByToolError && (
          <span className="gov-tag gov-tag--danger" title="It cites a finding derived from a failed tool call and cannot be accepted while that stands">
            cites a failed tool call
          </span>
        )}
      </div>
      <Story steps={p.steps} now={p.now} />
      <ItemActionBar
        item={item}
        actions={p.actions}
        canVote={p.canVote}
        viewerHumanActorId={p.viewerHumanActorId}
        viewerIsAdmin={p.viewerIsAdmin}
        adminAdmitEnabled={p.adminAdmitEnabled}
        pending={p.pending}
        challenge={p.challenge}
        itemLink={p.itemLink}
        initialMode={p.initialMode}
      />
    </div>
  );
}
