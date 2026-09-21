// RelatedIncidentsCard — feature 20260921-101054-war-room-chat-context
// (FR-029, T053/T054). The BODY of a `related.suggested` row: the caller
// (messageRenderers.tsx) wraps it in `AgentRow`, same shared anatomy as
// MemoryProposalCard/ChangeCard (FR-032). Up to three past incidents, framed
// as something to test — never as a conclusion — with Related / Not related
// controls; a candidate a later `related.judged` already covers shows its
// verdict instead. No controls for a read-only viewer (FR-034); the link to
// each incident's room stays, since it is navigation, not a mutation.
import React from 'react';
import { handleLinkClick, href } from '../../navigation';

export interface RelatedCandidate {
  incidentId: string;
  displayId: string;
  title: string;
  score: number;
  entryIds?: string[];
}

export interface RelatedJudgmentInfo {
  verdict: 'related' | 'not_related';
  displayName?: string;
}

export interface RelatedJudgeInput {
  incidentId: string;
  verdict: 'related' | 'not_related';
}

/** Local copy — see MemoryProposalCard's own doc comment for why (no import
 * from messageRenderers.tsx, which renders this card). */
function friendlyName(name: string | undefined): string {
  const t = (name ?? '').trim();
  if (!t) return 'a member';
  const at = t.indexOf('@');
  return at > 0 && !/\s/.test(t) ? t.slice(0, at) : t;
}

function CandidateRow({
  candidate,
  orgSlug,
  judgment,
  onJudge,
  readOnly,
}: {
  candidate: RelatedCandidate;
  orgSlug?: string;
  judgment?: RelatedJudgmentInfo;
  onJudge?: (input: RelatedJudgeInput) => void;
  readOnly?: boolean;
}): React.ReactElement {
  const link = orgSlug ? href.warroom(orgSlug, candidate.incidentId) : undefined;
  const title = (
    <span className="wr-card-related-title">
      <span className="wr-mono">#{candidate.displayId}</span> {candidate.title}
    </span>
  );
  return (
    <div className="wr-card-related-row" data-testid="related-candidate">
      {link ? (
        <a
          className="wr-card-related-link"
          href={link}
          onClick={(e) => handleLinkClick(e, link)}
          title="Open this incident's room"
        >
          {title}
        </a>
      ) : (
        title
      )}
      {judgment ? (
        <span className="wr-card-related-verdict">
          {judgment.verdict === 'related' ? '✓ related' : '✕ not related'} — marked by{' '}
          {friendlyName(judgment.displayName)}
        </span>
      ) : !readOnly && onJudge ? (
        <div className="wr-card-fact-actions">
          <button
            type="button"
            className="wr-card-btn wr-card-btn--accept"
            onClick={() => onJudge({ incidentId: candidate.incidentId, verdict: 'related' })}
          >
            Related
          </button>
          <button
            type="button"
            className="wr-card-btn wr-card-btn--reject"
            onClick={() => onJudge({ incidentId: candidate.incidentId, verdict: 'not_related' })}
          >
            Not related
          </button>
        </div>
      ) : null}
    </div>
  );
}

export interface RelatedIncidentsCardProps {
  /** Up to 3, per contracts/events.md's `RelatedSuggestedPayload`. */
  candidates: RelatedCandidate[];
  /** The current org's slug, to build each candidate's room link. */
  orgSlug?: string;
  /** incidentId → the judgment already recorded for it. */
  judgments?: Map<string, RelatedJudgmentInfo>;
  onJudge?: (input: RelatedJudgeInput) => void;
  /** FR-034: a read-only viewer sees the card and its links, never the
   * Related / Not related controls. */
  readOnly?: boolean;
}

export function RelatedIncidentsCard({
  candidates,
  orgSlug,
  judgments,
  onJudge,
  readOnly,
}: RelatedIncidentsCardProps): React.ReactElement {
  return (
    <div className="wr-card wr-card--related" data-testid="related-incidents-card">
      <div className="wr-headline">We have seen this before</div>
      <div className="wr-card-subtitle">
        Something to test, not a conclusion — worth ten minutes before treating it as new.
      </div>
      <div className="wr-card-related-rows">
        {candidates.slice(0, 3).map((c) => (
          <CandidateRow
            key={c.incidentId}
            candidate={c}
            orgSlug={orgSlug}
            judgment={judgments?.get(c.incidentId)}
            onJudge={onJudge}
            readOnly={readOnly}
          />
        ))}
      </div>
    </div>
  );
}
