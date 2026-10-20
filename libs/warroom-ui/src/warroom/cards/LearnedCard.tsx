// LearnedCard: feature 20261002-second-brain-learning-cycle (FR-008,
// contracts/rest.md section 5). The BODY of a `memory.learned` row: one per
// close of an incident, appended by the server once the learning pass has
// written what the incident taught into incident memory.
//
// INFORMATIONAL, AND NOTHING ELSE. Incident memory learns by itself; nobody accepts
// or rejects anything here, so this card has no buttons at all. It lists the
// lessons with what happened to each (new, corroborated, refined, contested,
// superseded), counts the architecture assumptions and the improvements, and
// links to where a person can look into all of it: incident memory, and this
// incident's learning review on its postmortem.
//
// The caller (messageRenderers.tsx) wraps it in `AgentRow`, the same anatomy
// every other card uses (FR-032 of feature 20260921-101054).
import React from 'react';
import { warRoomHost } from '../../host';
import { handleLinkClick, href } from '../../navigation';

export type LearnedOutcome = 'new' | 'corroborated' | 'refined' | 'contested' | 'superseded';

export interface LearnedLesson {
  entryId: string;
  title: string;
  lens?: string;
  outcome: LearnedOutcome | string;
}

/** The `memory.learned` payload (contracts/rest.md section 5). */
export interface MemoryLearnedPayload {
  closeSeq?: number;
  reviewId?: string;
  generatedBy?: 'model' | 'fallback';
  /** At most 8. */
  lessons?: LearnedLesson[];
  /** Counts of new assumptions. */
  architecture?: { elements?: number; relationships?: number };
  improvements?: number;
}

export const LEARNED_HEADLINE = 'Incident memory learned from this incident';
export const LEARNED_NOTHING = 'Nothing new came out of this incident. The review says why.';
export const LEARNED_FALLBACK_NOTE = 'No model drew conclusions here; these are the findings as they were admitted.';

const OUTCOME_MEANING: Record<string, string> = {
  new: 'Incident memory did not hold this before.',
  corroborated: 'An earlier lesson said the same. This incident was added to it as evidence.',
  refined: 'An earlier lesson was sharpened. Its previous text is kept in its history.',
  contested: 'This disagrees with an earlier lesson. Both stay readable and are linked.',
  superseded: 'This replaced an earlier lesson that only one incident supported.',
};

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** "It also assumed 2 resources and 1 dependency, and recommended 2 improvements." Empty when there is nothing to count. */
export function learnedCountsSentence(payload: MemoryLearnedPayload): string {
  const elements = count(payload.architecture?.elements);
  const relationships = count(payload.architecture?.relationships);
  const improvements = count(payload.improvements);
  const assumed = [elements > 0 ? plural(elements, 'resource', 'resources') : '', relationships > 0 ? plural(relationships, 'dependency', 'dependencies') : ''].filter(Boolean).join(' and ');
  const parts = [assumed ? `assumed ${assumed} in the architecture` : '', improvements > 0 ? `recommended ${plural(improvements, 'improvement', 'improvements')}` : ''].filter(Boolean);
  if (parts.length === 0) return '';
  return `It ${parts.join(' and ')}.`;
}

/** Page state appended to a host route, the way the incident memory page reads it. */
function withThought(base: string, entryId: string): string {
  return `${base}${base.includes('?') ? '&' : '?'}thought=${encodeURIComponent(entryId)}`;
}

export interface LearnedCardProps {
  payload: MemoryLearnedPayload;
  /** The current org's slug and this incident, to build the two links. Without them the card is text only. */
  orgSlug?: string;
  incidentId?: string;
}

export function LearnedCard({ payload, orgSlug, incidentId }: LearnedCardProps): React.ReactElement {
  const lessons = (Array.isArray(payload.lessons) ? payload.lessons : []).filter((l) => l && typeof l.title === 'string').slice(0, 8);
  const counts = learnedCountsSentence(payload);
  // A host without organization pages (none today) supplies no incident memory
  // route; the lessons then read as plain text and only the review link shows.
  const brain = orgSlug ? warRoomHost().href.grandbo?.(orgSlug) : undefined;
  const review = orgSlug && incidentId ? href.postmortem(orgSlug, incidentId) : undefined;

  return (
    <div className="wr-card wr-card--learned" data-testid="learned-card">
      <div className="wr-headline">{LEARNED_HEADLINE}</div>
      {lessons.length === 0 && !counts ? (
        <div className="wr-card-subtitle">{LEARNED_NOTHING}</div>
      ) : (
        <>
          {lessons.length > 0 && (
            <ul className="wr-card-learned-list">
              {lessons.map((lesson, i) => {
                const to = brain && lesson.entryId ? withThought(brain, lesson.entryId) : undefined;
                return (
                  <li key={`${lesson.entryId}:${i}`} className="wr-card-learned-row" data-testid="learned-lesson">
                    {to ? (
                      <a className="wr-card-related-link" href={to} onClick={(e) => handleLinkClick(e, to)} title="Open this lesson in incident memory">
                        {lesson.title}
                      </a>
                    ) : (
                      <span className="wr-card-learned-title">{lesson.title}</span>
                    )}
                    <span className={`wr-card-learned-outcome wr-card-learned-outcome--${String(lesson.outcome)}`} title={OUTCOME_MEANING[String(lesson.outcome)]}>
                      {String(lesson.outcome)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {counts && <div className="wr-card-learned-counts">{counts}</div>}
        </>
      )}
      {payload.generatedBy === 'fallback' && <div className="wr-card-subtitle">{LEARNED_FALLBACK_NOTE}</div>}
      {(brain || review) && (
        <div className="wr-card-learned-links">
          {review && (
            <a className="wr-card-learned-link" href={review} onClick={(e) => handleLinkClick(e, review)}>
              Read the learning review
            </a>
          )}
          {brain && (
            <a className="wr-card-learned-link" href={brain} onClick={(e) => handleLinkClick(e, brain)}>
              Open incident memory
            </a>
          )}
        </div>
      )}
    </div>
  );
}
