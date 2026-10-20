// NotifiedMatchesInbox — specs/20260825-vendor-status-watch (epic #2029), T037.
// FR-012: a notification offers a SINGLE action to declare the incident.
//
// specs/20261018-ui-overhaul (T058): the inbox is the "Needs attention" list at
// the top of the Vendor Status Watch detail, and it renders nothing at zero (the
// "No unresolved vendor status notifications." line is gone). The same count is
// the badge on the provider's catalog card. "Inferred dependency" versus
// "Confirmed dependency" stays visible, because it is how much to trust the match.
import React from 'react';
import { Badge, Button, SectionLabel } from '@landfall/warroom-ui';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import { useMyRole } from '../../hooks/useMyRole';
import { useVendorStatusMatches } from './useVendorStatus';
import type { VendorStatusMatchView } from '../../api';

export function NeedsAttentionList({
  matches,
  declaring,
  onDeclare,
  readOnly = false,
}: {
  matches: VendorStatusMatchView[];
  declaring: boolean;
  onDeclare: (matchId: string) => void;
  /** A viewer reads the notification and declares nothing (landfalls-ai/landfall#2408). */
  readOnly?: boolean;
}): React.ReactElement | null {
  if (matches.length === 0) return null;
  return (
    <section className="integ-section integ-vs-attention" data-testid="vendor-attention" aria-label="Needs attention">
      <div className="integ-label-row">
        <SectionLabel>Needs attention</SectionLabel>
        <Badge tone="warning" small>
          {matches.length}
        </Badge>
      </div>
      <ul className="integ-vs-matches">
        {matches.map((m) => (
          <li key={m.id} className="integ-vs-match">
            <div className="integ-vs-match-body">
              <div className="integ-vs-match-title">
                {m.matchedElementTitle} <span className="integ-vs-match-meta">(external, {m.provider})</span>
              </div>
              <div>
                {m.advisoryTitle} ({m.impact}){' '}
                <a href={m.advisoryUrl} target="_blank" rel="noreferrer">
                  provider&apos;s own advisory
                </a>
              </div>
              <div className="integ-vs-match-why">
                <Badge tone={m.elementConfidence === 'unconfirmed' ? 'warning' : 'success'} small>
                  {m.elementConfidence === 'unconfirmed' ? 'Inferred dependency' : 'Confirmed dependency'}
                </Badge>{' '}
                {m.matchReasoning}
              </div>
            </div>
            {/* FR-012: one action. In flight it is busy (keeps its look, refuses a second press), not unavailable. */}
            {!readOnly && (
              <Button variant="outline" small busy={declaring} onClick={() => onDeclare(m.id)}>
                Declare incident
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function NotifiedMatchesInbox({ slug }: { slug: string }): React.ReactElement | null {
  const { matches, isLoading, error, declare, declaring } = useVendorStatusMatches(slug);
  const role = useMyRole(slug);

  if (error) {
    return <ApiErrorNotice error={error} fallback="Could not load vendor status notifications." what="vendor status notifications" />;
  }
  if (isLoading) return <SkeletonLines count={2} />;
  return <NeedsAttentionList matches={matches} declaring={declaring} onDeclare={(id) => void declare(id)} readOnly={role.isReadOnly} />;
}
