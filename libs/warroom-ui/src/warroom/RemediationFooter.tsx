// RemediationFooter — the footer of the Remediation canvas widget (feature
// 20260903-223324, user story 1; contracts/chat-feed.md "Remediation widget
// footer"). One row per suggestion the room holds, and the ONE place the
// "Mark applied externally" control exists. Landfall never approves or runs a
// remediation: a human applies it outside Landfall and records that here.
import React, { useMemo } from 'react';
import type { IncidentEvent } from '../api/incidents';
import { AGENT_NAME } from '../lib/format';
import { deriveAppliedExternally, deriveRemediationStatus } from './remediationStatus';
import { deriveSuggestions, TRACK_LABEL, type Suggestion } from './suggestions';

export interface RemediationFooterProps {
  events: IncidentEvent[];
  /** Whether the incident is still open; a closed room offers no control. */
  incidentOpen?: boolean;
  /** Record that a suggestion was applied outside Landfall (human only). */
  onMarkApplied?: (sourceSeq: number, remediationId?: string) => void;
}

function fmtTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function stateLabel(s: Suggestion): React.ReactNode {
  switch (s.state) {
    case 'applied-externally':
      return (
        <span className="wr-applied-externally">
          ✓ applied externally{s.applied ? <> by <b>{s.applied.by}</b></> : null}
          {s.applied?.note ? `: ${s.applied.note}` : ''}
          {s.applied?.at ? ` · ${fmtTime(s.applied.at)}` : ''}
        </span>
      );
    case 'no-action':
      return <span className="ds-muted">nothing evidence-backed to suggest yet</span>;
    case 'executed':
      return <span className="ds-muted">executed (historical record)</span>;
    case 'failed':
      return <span className="ds-muted">execution failed (historical record)</span>;
    default:
      return null;
  }
}

export function RemediationFooter({ events, incidentOpen = true, onMarkApplied }: RemediationFooterProps): React.ReactElement | null {
  const suggestions = useMemo(
    () => deriveSuggestions(events, deriveAppliedExternally(events), deriveRemediationStatus(events), AGENT_NAME),
    [events],
  );
  if (suggestions.length === 0) return null;
  return (
    <div className="wg-footer" data-testid="remediation-footer">
      <div className="wg-footer-title">Suggestions · apply outside Landfall, then record it here</div>
      {suggestions.map((s) => {
        const canMark = s.state === 'open' && incidentOpen && Boolean(onMarkApplied);
        return (
          <div key={`${s.track}-${s.seq}`} className="wg-suggestion-row" data-suggestion-seq={s.seq}>
            <div className="wg-suggestion-main">
              <span className="wg-suggestion-track">{TRACK_LABEL[s.track]}</span>
              <span className="wg-suggestion-text">{s.description}</span>
              <span className="ds-muted"> — {s.by}</span>
            </div>
            {(s.blastRadius || s.undo) && (
              <div className="wg-suggestion-meta ds-muted">
                {s.blastRadius ? <>Blast radius: {s.blastRadius}</> : null}
                {s.blastRadius && s.undo ? ' · ' : ''}
                {s.undo ? <>Undo: {s.undo}</> : null}
              </div>
            )}
            <div className="wg-suggestion-state">
              {stateLabel(s)}
              {canMark && (
                <button
                  type="button"
                  className="wr-mark-applied"
                  onClick={() => onMarkApplied?.(s.seq, s.remediationId)}
                  title="Record that this was applied outside Landfall (for example by hand, or with another tool)"
                >
                  Mark applied externally
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
