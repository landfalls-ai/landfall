// StagedPlaceholder — feature 20260921-101054-war-room-chat-context (FR-031,
// T056). A muted, one-line placeholder for a `claim.staged` row the admission
// gate has not yet let into shared context: it names the agent and offers
// "review" (the Context tab), rather than the finding vanishing outright the
// way an un-admitted claim used to. Once `claim.admitted` lands for the same
// seq, the caller (messageRenderers.tsx) renders the full row instead — this
// component never sees the admitted case. Deliberately NOT the AgentRow
// anatomy (FR-032 lists remediation/memory/related/change, not this one): a
// held finding is quieter than a rendered one on purpose.
import React from 'react';

export interface StagedPlaceholderProps {
  /** The finding's author, as displayed ("Beacon", or an external agent's
   * owner name) — never a raw id. */
  agentName: string;
  time?: string;
  /** FR-034: omitted for a read-only viewer — "review" then reads as plain
   * text, not a control. */
  onReview?: () => void;
}

export function StagedPlaceholder({
  agentName,
  time,
  onReview,
}: StagedPlaceholderProps): React.ReactElement {
  return (
    <div
      className="wr-staged-placeholder"
      data-testid="staged-placeholder"
      title="Held by the admission gate until the room admits it"
    >
      <span className="wr-staged-dot" aria-hidden="true" />
      <span>
        1 finding from <b>{agentName}</b> is waiting for admission
      </span>
      {' · '}
      {onReview ? (
        <button type="button" className="wr-staged-review" onClick={onReview}>
          review
        </button>
      ) : (
        <span className="wr-staged-review wr-staged-review--static">review</span>
      )}
      {time ? <span className="wr-staged-time"> · {time}</span> : null}
    </div>
  );
}
