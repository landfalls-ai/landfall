// NotifiedMatchesInbox — specs/20260825-vendor-status-watch (epic #2029), T037.
// FR-012: a notification offers a SINGLE action to declare the incident.
import React from 'react';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import { useVendorStatusMatches } from './useVendorStatus';

export function NotifiedMatchesInbox({ slug }: { slug: string }): React.ReactElement {
  const { matches, isLoading, error, declare, declaring } = useVendorStatusMatches(slug);

  if (error) {
    return <ApiErrorNotice error={error} fallback="Could not load vendor status notifications." what="vendor status notifications" />;
  }
  if (isLoading) return <SkeletonLines count={2} />;
  if (matches.length === 0) return <p style={{ color: 'var(--muted, #888)' }}>No unresolved vendor status notifications.</p>;

  return (
    <div>
      {matches.map((m) => (
        <div key={m.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '12px 0', borderBottom: '1px solid var(--border, #e5e5e5)' }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 600 }}>{m.matchedElementTitle} — external, {m.provider}</div>
            <div>
              {m.advisoryTitle} ({m.impact}) ·{' '}
              <a href={m.advisoryUrl} target="_blank" rel="noreferrer">
                provider's own advisory
              </a>
            </div>
            <div style={{ color: 'var(--muted, #888)', fontSize: 12 }}>
              {m.elementConfidence === 'unconfirmed' ? 'Inferred dependency' : 'Confirmed dependency'} — {m.matchReasoning}
            </div>
          </div>
          {/* FR-012: one action. */}
          <button type="button" disabled={declaring} onClick={() => void declare(m.id)}>
            Declare incident
          </button>
        </div>
      ))}
    </div>
  );
}
