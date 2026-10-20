// RelatedIncidentsCard — feature 20260921-101054-war-room-chat-context
// (FR-029, T053/T054). The BODY of a `related.suggested` row: the caller
// (messageRenderers.tsx) wraps it in `AgentRow`, same shared anatomy as
// MemoryProposalCard/ChangeCard (FR-032). Up to three past incidents, framed
// as something to test — never as a conclusion — with Related / Not related
// controls; a candidate a later `related.judged` already covers shows its
// verdict instead. No controls for a read-only viewer (FR-034); the link to
// each incident's room stays, since it is navigation, not a mutation.
//
// Feature 20261002-second-brain-learning-cycle (FR-025, contracts/rest.md
// section 5): the same event may carry up to three `beliefs`, lessons
// incident memory already holds that look relevant here. They are listed under
// the incidents, each with how far incident memory trusts it, and link to the
// thought so a responder can read why it is held. Offered, never asserted.
import React from 'react';
import { warRoomHost } from '../../host';
import { handleLinkClick, href } from '../../navigation';

export interface RelatedCandidate {
  incidentId: string;
  displayId: string;
  title: string;
  score: number;
  entryIds?: string[];
  /** Follow-ups that were still open on that incident when this was suggested
   * (feature 20261017-120818-jira-follow-ups). A snapshot; at most five. */
  openFollowUps?: OpenFollowUp[];
}

export interface OpenFollowUp {
  description: string;
  ownerName?: string;
  status: 'open' | 'in-progress';
  issueKey?: string;
  issueUrl?: string;
}

const FOLLOW_UP_STATUS: Record<OpenFollowUp['status'], string> = { open: 'open', 'in-progress': 'in progress' };

/** A lesson incident memory offers when a room opens (`related.suggested.beliefs`). */
export interface OfferedBelief {
  entryId: string;
  title: string;
  summary: string;
  maturity: string;
  corroborations: number;
}

const MATURITY_WORD: Record<string, string> = {
  seedling: 'seedling',
  growing: 'growing',
  established: 'established',
  retired: 'retired',
};

/** "established, 3 incidents": how far to trust an offered lesson. */
export function beliefTrust(belief: Pick<OfferedBelief, 'maturity' | 'corroborations'>): string {
  const n = typeof belief.corroborations === 'number' && belief.corroborations > 0 ? Math.floor(belief.corroborations) : 0;
  const word = MATURITY_WORD[belief.maturity] ?? '';
  const incidents = n > 0 ? `${n} ${n === 1 ? 'incident' : 'incidents'}` : '';
  return [word, incidents].filter(Boolean).join(', ');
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
          {judgment.verdict === 'related' ? '✓ related' : '✕ not related'}, marked by{' '}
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
      <OpenFollowUps items={candidate.openFollowUps} />
    </div>
  );
}

/** What was promised after that incident and is still not done: if the same thing
 * is happening again, this is the first place to look. Text only. */
function OpenFollowUps({ items }: { items?: OpenFollowUp[] }): React.ReactElement | null {
  const shown = (items ?? []).filter((f) => f && typeof f.description === 'string').slice(0, 5);
  if (shown.length === 0) return null;
  return (
    <div className="wr-card-followups" data-testid="related-open-followups">
      <div className="wr-card-followups-label">Still open from then</div>
      <ul className="wr-card-followups-list">
        {shown.map((f, i) => (
          <li key={i} data-testid="related-open-followup">
            {f.description}
            <span className="wr-card-followups-meta">
              {f.ownerName ? ` · ${f.ownerName}` : ''} · {FOLLOW_UP_STATUS[f.status] ?? f.status}
              {f.issueKey ? ' · ' : ''}
              {f.issueKey &&
                (f.issueUrl && /^https?:\/\//i.test(f.issueUrl) ? (
                  <a href={f.issueUrl} target="_blank" rel="noreferrer noopener" title="Open this ticket in Jira">
                    {f.issueKey}
                  </a>
                ) : (
                  f.issueKey
                ))}
            </span>
          </li>
        ))}
      </ul>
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
  /** Up to 3 lessons incident memory already holds (feature 20261002). */
  beliefs?: OfferedBelief[];
}

export function RelatedIncidentsCard({
  candidates,
  orgSlug,
  judgments,
  onJudge,
  readOnly,
  beliefs,
}: RelatedIncidentsCardProps): React.ReactElement {
  const offered = (beliefs ?? []).filter((b) => b && typeof b.title === 'string').slice(0, 3);
  const brain = orgSlug ? warRoomHost().href.grandbo?.(orgSlug) : undefined;
  return (
    <div className="wr-card wr-card--related" data-testid="related-incidents-card">
      <div className="wr-headline">We have seen this before</div>
      <div className="wr-card-subtitle">
        Something to test, not a conclusion, worth ten minutes before treating it as new.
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
      {offered.length > 0 && (
        <div className="wr-card-beliefs" data-testid="offered-beliefs">
          <div className="wr-card-subtitle">What incident memory already holds that may apply. Check it against this incident.</div>
          <ul className="wr-card-learned-list">
            {offered.map((b) => {
              const to = brain && b.entryId ? `${brain}${brain.includes('?') ? '&' : '?'}thought=${encodeURIComponent(b.entryId)}` : undefined;
              const trust = beliefTrust(b);
              return (
                <li key={b.entryId} className="wr-card-learned-row" data-testid="offered-belief">
                  {to ? (
                    <a className="wr-card-related-link" href={to} onClick={(e) => handleLinkClick(e, to)} title="Open this lesson to see why incident memory holds it">
                      {b.title}
                    </a>
                  ) : (
                    <span className="wr-card-learned-title">{b.title}</span>
                  )}
                  {trust && <span className="wr-card-learned-outcome">{trust}</span>}
                  {b.summary && <span className="wr-card-belief-summary">{b.summary}</span>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
