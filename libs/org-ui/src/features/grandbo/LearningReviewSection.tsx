// LearningReviewSection: what incident memory learned from one incident, on
// that incident's postmortem (feature 20261002-second-brain-learning-cycle,
// User Story 6, FR-003 and FR-024).
//
// The review is written by the learning pass that runs when an incident is
// resolved. This section only reads it: how we got here, the contributing
// factors (a set; this section never names a single cause), what went well,
// how long each stage took, the lessons through four lenses, what incident memory
// assumed about the architecture, and the recommendations. Every lesson links
// to its thought in incident memory and every recommendation to Improvements,
// so a reader is two clicks from why incident memory holds something.
//
// `LearningReviewView` is pure, for the string-rendered tests.
import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { handleLinkClick, href, orgHost } from '../../host';
import { Button } from '@landfall/warroom-ui';
import {
  getIncidentLearningReview,
  type EvidenceRef,
  type IncidentLearning,
  type LearningEmptyReason,
  type LearningReview,
  type Lens,
  type ReviewLesson,
  type ReviewStatement,
} from '../../api';
import { SkeletonLines } from '../org/apiErrors';
import { PICTURE_TYPE_LABEL, pictureType } from './architectureLayout';
import {
  IMPROVEMENT_KIND_LABEL,
  LENS_LABEL,
  LENS_MEANING,
  LENS_ORDER,
  LESSON_OUTCOME_LABEL,
  LESSON_OUTCOME_MEANING,
  PRIORITY_LABEL,
  formatDuration,
  relationWords,
  withQuery,
} from './belief';
import './second-brain.css';

// specs/20261018-ui-overhaul T077: one short line, the room is already known not to be resolved.
export const REVIEW_NONE = 'Learns once resolved.';
export const REVIEW_PENDING = 'Incident memory is still learning from this incident. It usually takes a couple of minutes; this section fills in by itself.';
/** Asked for a while and still not done: a quiet line and a way to ask again. */
export const REVIEW_STALLED = 'Incident memory has not finished learning from this incident yet.';

/** Why a closed incident taught nothing, by the reason the server gives. Absent reads as nothing admitted. */
export const REVIEW_EMPTY_COPY: Record<LearningEmptyReason, string> = {
  demo: 'Incident memory does not learn from demo rooms.',
  disabled: 'Learning is switched off for this deployment.',
  'before-feature': 'This incident was closed before incident memory started learning by itself.',
  'nothing-admitted': 'Nothing was admitted in this room, so there was nothing to learn from.',
};

export function emptyCopy(reason: LearningEmptyReason | string | null | undefined): string {
  return (reason && REVIEW_EMPTY_COPY[reason as LearningEmptyReason]) || REVIEW_EMPTY_COPY['nothing-admitted'];
}
export const REVIEW_FAILED = 'The learning review could not be loaded.';
export const REVIEW_FALLBACK_NOTE = 'No model drew conclusions here; these are the findings as they were admitted.';

/** "1 drafted item was dropped because no admitted finding supported it." */
export function droppedNote(dropped: number): string {
  return dropped === 1
    ? '1 drafted item was dropped because no admitted finding supported it.'
    : `${dropped} drafted items were dropped because no admitted finding supported them.`;
}

const STAGES: ReadonlyArray<{ key: keyof LearningReview['timings']; label: string }> = [
  { key: 'acknowledgeMs', label: 'Acknowledge' },
  { key: 'diagnoseMs', label: 'Diagnose' },
  { key: 'mitigateMs', label: 'Mitigate' },
  { key: 'resolveMs', label: 'Resolve' },
];

function Quotes({ evidence }: { evidence: readonly EvidenceRef[] }): React.ReactElement | null {
  if (!evidence || evidence.length === 0) return null;
  return (
    <ul className="sb-quotes lr-quotes">
      {evidence.map((ev) => (
        // The seq stays out of the text, like the rest of this record; it is on
        // the tooltip for whoever needs to find the finding on the timeline.
        <li key={ev.seq}>
          <figure className="sb-quote" title={`Timeline entry #${ev.seq}`}>
            <blockquote>“{ev.quote}”</blockquote>
          </figure>
        </li>
      ))}
    </ul>
  );
}

function Statements({ items, ordered = false }: { items: readonly ReviewStatement[]; ordered?: boolean }): React.ReactElement {
  const List = ordered ? 'ol' : 'ul';
  return (
    <List className="lr-list">
      {items.map((s, i) => (
        <li key={i}>
          {s.text}
          <Quotes evidence={s.evidence} />
        </li>
      ))}
    </List>
  );
}

function Lesson({ slug, lesson }: { slug: string; lesson: ReviewLesson }): React.ReactElement {
  const to = lesson.entryId ? withQuery(href.grandbo(slug), { thought: lesson.entryId }) : undefined;
  const related = lesson.relatesTo;
  const relatedTo = related ? withQuery(href.grandbo(slug), { thought: related.entryId }) : undefined;
  return (
    <li className="lr-card" data-testid="review-lesson">
      <div className="lr-card-head">
        {to ? (
          <a className="sb-link lr-card-title" href={to} onClick={(e) => handleLinkClick(e, to)} title="Open this thought in incident memory">
            {lesson.title}
          </a>
        ) : (
          <span className="lr-card-title">{lesson.title}</span>
        )}
        <span className={`sb-pill${lesson.outcome === 'contested' ? ' sb-pill--contested' : ''}`} title={LESSON_OUTCOME_MEANING[lesson.outcome]}>
          {LESSON_OUTCOME_LABEL[lesson.outcome] ?? lesson.outcome}
        </span>
        {lesson.subject?.label && <span className="lr-card-subject">about {lesson.subject.label}</span>}
      </div>
      <p className="lr-card-text">{lesson.statement}</p>
      {lesson.reasoning && (
        <p className="lr-card-reason">
          <span className="sb-imp-label">Why</span> {lesson.reasoning}
        </p>
      )}
      <Quotes evidence={lesson.evidence} />
      {related && relatedTo && (
        <p className="lr-card-reason">
          It {relationWords(related.relation, 'out')}{' '}
          <a className="sb-link" href={relatedTo} onClick={(e) => handleLinkClick(e, relatedTo)}>
            {related.title}
          </a>
          {related.reason ? `: ${related.reason}` : '.'}
        </p>
      )}
    </li>
  );
}

function ReviewBody({ slug, review }: { slug: string; review: LearningReview }): React.ReactElement {
  const byLens = LENS_ORDER.map((lens) => ({ lens, lessons: review.lessons.filter((l) => l.lens === lens) })).filter((g) => g.lessons.length > 0);
  // A lens this page does not know still shows its lessons, at the end.
  const known = new Set<string>(LENS_ORDER);
  const other = review.lessons.filter((l) => !known.has(l.lens));
  const elements = review.architecture?.elements ?? [];
  const relationships = review.architecture?.relationships ?? [];
  // specs/20261018-ui-overhaul (T075): the architecture picture is on the Architecture page now.
  const toPicture = href.architecture(slug);
  const toImprovements = withQuery(href.grandbo(slug), { view: 'improvements' });
  const newOrKnown = (isNew: boolean): React.ReactElement =>
    isNew ? (
      <span className="sb-pill sb-pill--seedling" title="Incident memory did not hold this before. It is an assumption until a cloud account or a document confirms it.">
        new assumption
      </span>
    ) : (
      <span className="sb-pill" title="Incident memory already held this. The incident was added as evidence and nothing else about it changed.">
        already known
      </span>
    );

  return (
    <>
      {(review.generatedBy === 'fallback' || review.dropped > 0) && (
        <div className="lr-notes">
          {review.generatedBy === 'fallback' && <p className="lr-note">{REVIEW_FALLBACK_NOTE}</p>}
          {review.dropped > 0 && <p className="lr-note">{droppedNote(review.dropped)}</p>}
        </div>
      )}

      {review.narrative.length > 0 && (
        <div className="lr-block">
          <h3 className="lr-heading">How we got here</h3>
          <Statements items={review.narrative} ordered />
        </div>
      )}

      {review.contributingFactors.length > 0 && (
        <div className="lr-block">
          <h3 className="lr-heading">Contributing factors</h3>
          <p className="sb-note">Several things came together. None of them alone is the whole story.</p>
          <Statements items={review.contributingFactors} />
        </div>
      )}

      {review.wentWell.length > 0 && (
        <div className="lr-block">
          <h3 className="lr-heading">What went well</h3>
          <Statements items={review.wentWell} />
        </div>
      )}

      <div className="lr-block">
        <h3 className="lr-heading">How long each stage took</h3>
        <div className="doc-meta" data-testid="review-timings">
          {STAGES.map((stage) => {
            const figure = formatDuration(review.timings?.[stage.key]);
            return (
              <div key={stage.key} className="doc-meta-cell">
                <span className="ds-label">{stage.label}</span>
                {figure ? (
                  <div className="doc-meta-value">{figure}</div>
                ) : (
                  <div className="doc-meta-value lr-missing" aria-label="not recorded" title="Not recorded for this incident">
                    -
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="lr-block">
        <h3 className="lr-heading">Lessons</h3>
        {review.lessons.length === 0 ? (
          <p className="sb-note">No lesson came out of this incident.</p>
        ) : (
          <>
            {byLens.map((group) => (
              <div key={group.lens} className="lr-lens" data-lens={group.lens}>
                <div className="lr-lens-head">
                  <span className="sb-pill sb-pill--lens">{LENS_LABEL[group.lens as Lens]}</span>
                  <span className="sb-note">{LENS_MEANING[group.lens as Lens]}</span>
                </div>
                <ul className="lr-cards">
                  {group.lessons.map((lesson, i) => (
                    <Lesson key={`${lesson.entryId ?? lesson.title}:${i}`} slug={slug} lesson={lesson} />
                  ))}
                </ul>
              </div>
            ))}
            {other.length > 0 && (
              <ul className="lr-cards">
                {other.map((lesson, i) => (
                  <Lesson key={`${lesson.entryId ?? lesson.title}:${i}`} slug={slug} lesson={lesson} />
                ))}
              </ul>
            )}
          </>
        )}
      </div>

      {(elements.length > 0 || relationships.length > 0) && (
        <div className="lr-block">
          <h3 className="lr-heading">What incident memory assumed about the architecture</h3>
          <ul className="lr-cards">
            {elements.map((el, i) => (
              <li key={`el:${el.key}:${i}`} className="lr-card" data-testid="review-element">
                <div className="lr-card-head">
                  <span className="lr-card-title">{el.title}</span>
                  <span className="sb-pill sb-pill--lens">{PICTURE_TYPE_LABEL[pictureType(el.type)]}</span>
                  {newOrKnown(el.isNew)}
                </div>
                {el.reasoning && (
                  <p className="lr-card-reason">
                    <span className="sb-imp-label">Why</span> {el.reasoning}
                  </p>
                )}
                <Quotes evidence={el.evidence} />
              </li>
            ))}
            {relationships.map((rel, i) => (
              <li key={`rel:${rel.fromTitle}:${rel.toTitle}:${i}`} className="lr-card" data-testid="review-relationship">
                <div className="lr-card-head">
                  <span className="lr-card-title">
                    {rel.fromTitle} depends on {rel.toTitle}
                  </span>
                  <span className="sb-pill sb-pill--lens">Dependency</span>
                  {newOrKnown(rel.isNew)}
                </div>
                {rel.reasoning && (
                  <p className="lr-card-reason">
                    <span className="sb-imp-label">Why</span> {rel.reasoning}
                  </p>
                )}
                <Quotes evidence={rel.evidence} />
              </li>
            ))}
          </ul>
          <p className="sb-note">
            <a className="sb-link" href={toPicture} onClick={(e) => handleLinkClick(e, toPicture)}>
              See the whole architecture picture
            </a>
          </p>
        </div>
      )}

      {review.recommendations.length > 0 && (
        <div className="lr-block">
          <h3 className="lr-heading">Recommendations</h3>
          <ul className="lr-cards">
            {review.recommendations.map((rec, i) => (
              <li key={`${rec.improvementId ?? rec.title}:${i}`} className="lr-card" data-testid="review-recommendation">
                <div className="lr-card-head">
                  <span className="sb-pill sb-pill--lens">{IMPROVEMENT_KIND_LABEL[rec.kind] ?? rec.kind}</span>
                  <span className="lr-card-title">{rec.title}</span>
                  <span className="lr-card-subject">{PRIORITY_LABEL[rec.priority] ?? rec.priority}</span>
                </div>
                <p className="lr-card-reason">
                  <span className="sb-imp-label">Done when</span> {rec.endState}
                </p>
              </li>
            ))}
          </ul>
          <p className="sb-note">
            These are tracked in{' '}
            <a className="sb-link" href={toImprovements} onClick={(e) => handleLinkClick(e, toImprovements)}>
              Improvements
            </a>
            , where they get an owner and are marked done. Landfall never applies one.
          </p>
        </div>
      )}
    </>
  );
}

export interface LearningReviewViewProps {
  slug: string;
  learning?: IncidentLearning;
  isLoading?: boolean;
  error?: unknown;
  /** Still pending after the polling window: stop saying it fills in by itself. */
  stalled?: boolean;
  /** Ask once more and start a new polling window. Without it the stalled line has no button. */
  onCheckAgain?: () => void;
  /** True while that ask is in flight. */
  checking?: boolean;
  /** The address of this incident's page in incident memory's Wiki view, when the wiki has one. */
  wikiHref?: string;
}

export function LearningReviewView({ slug, learning, isLoading = false, error, stalled = false, onCheckAgain, checking = false, wikiHref }: LearningReviewViewProps): React.ReactElement {
  const status = learning?.status;
  return (
    <section className="lr" aria-label="Learning review" data-testid="learning-review" data-status={status ?? (isLoading ? 'loading' : error ? 'failed' : 'none')}>
      <div className="doc-section-title">
        Learning review{' '}
        <span className="ds-muted" style={{ fontSize: 12, fontWeight: 400 }}>
          · what incident memory learned from this incident
        </span>
      </div>
      {isLoading ? (
        <SkeletonLines count={2} />
      ) : error ? (
        // A quiet line, never the session notice: a guest reading the record has
        // no organization session to renew, and the rest of the page stands.
        <p className="doc-prose">{REVIEW_FAILED}</p>
      ) : status === 'complete' && learning?.review ? (
        <>
          {wikiHref && (
            <p className="sb-note" data-testid="review-wiki-link">
              Incident memory keeps a page for this incident, with each finding it quotes.{' '}
              <a className="sb-link" href={wikiHref} onClick={(e) => handleLinkClick(e, wikiHref)}>
                Open in the wiki
              </a>
            </p>
          )}
          <ReviewBody slug={slug} review={learning.review} />
        </>
      ) : status === 'pending' && stalled ? (
        <div className="lr-stalled">
          <p className="doc-prose">{REVIEW_STALLED}</p>
          {onCheckAgain && (
            <Button small busy={checking} onClick={onCheckAgain}>
              {checking ? 'Checking' : 'Check again'}
            </Button>
          )}
        </div>
      ) : status === 'pending' ? (
        <p className="doc-prose" role="status">
          {REVIEW_PENDING}
        </p>
      ) : status === 'empty' ? (
        <p className="doc-prose">{emptyCopy(learning?.reason)}</p>
      ) : (
        <p className="doc-prose">{REVIEW_NONE}</p>
      )}
    </section>
  );
}

/** How often a pending review is asked for again. */
export const REVIEW_PENDING_REFETCH_MS = 15_000;
/** How long a pending review is polled before the section stops and offers "Check again". */
export const REVIEW_POLL_WINDOW_MS = 5 * 60_000;

/**
 * The polling rule, as a pure function: ask again only while the review is
 * pending AND the window is still open. A pass that never finishes (a worker
 * that was down at the close, a deployment with learning off) must not leave an
 * open postmortem asking every 15 seconds for as long as the tab lives.
 */
export function pollInterval(status: IncidentLearning['status'] | undefined, now: number, deadline: number): number | false {
  return status === 'pending' && now < deadline ? REVIEW_PENDING_REFETCH_MS : false;
}

/**
 * Where "Open in the wiki" points for a postmortem, or undefined when there
 * is nothing to offer: no complete review, or no organization session.
 */
export function reviewWikiHref(slug: string, learning: IncidentLearning | undefined, sessionAvailable: boolean): string | undefined {
  const incidentId = learning?.status === 'complete' ? learning.review?.incidentId : undefined;
  // `incident=<id>`: the Wiki view opens the incident's page, or says the wiki has none.
  return incidentId && sessionAvailable ? withQuery(href.grandbo(slug), { view: 'wiki', incident: incidentId }) : undefined;
}

/** Loads the incident's learning review and draws {@link LearningReviewView}. */
export function LearningReviewSection({ slug, incident }: { slug: string; incident: string }): React.ReactElement {
  // The window opens at mount and again on "Check again".
  const [deadline, setDeadline] = useState(() => Date.now() + REVIEW_POLL_WINDOW_MS);
  const [stalled, setStalled] = useState(false);
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['learning-review', slug, incident],
    queryFn: () => getIncidentLearningReview(slug, incident),
    // The pass takes a couple of minutes after a close: keep asking while it runs, for at most the window.
    refetchInterval: (query) => pollInterval(query.state.data?.status, Date.now(), deadline),
    retry: false,
  });
  const pending = data?.status === 'pending';

  // The incident's page in the wiki. The link is built from the incident's id
  // alone: the Wiki view finds the page in the tree it reads anyway, and says
  // so when there is none. Nothing is asked of the server here, because asking
  // for the tree renders the organization's whole vault, and a postmortem must
  // not cost that only to learn whether one page exists. Offered only with an
  // organization session: a guest reading the record cannot open the wiki.
  const wikiHref = reviewWikiHref(slug, data, orgHost().sessionAvailable());

  // An unchanged "pending" answer does not re-render, so the end of the window
  // is its own timer: when it fires, the section says so and offers the button.
  useEffect(() => {
    if (!pending) return undefined;
    const left = deadline - Date.now();
    if (left <= 0) {
      setStalled(true);
      return undefined;
    }
    setStalled(false);
    const timer = setTimeout(() => setStalled(true), left);
    return () => clearTimeout(timer);
  }, [pending, deadline]);

  const checkAgain = (): void => {
    setDeadline(Date.now() + REVIEW_POLL_WINDOW_MS);
    setStalled(false);
    void refetch();
  };

  return <LearningReviewView slug={slug} learning={data} isLoading={isLoading} error={error} stalled={pending && stalled} onCheckAgain={checkAgain} checking={isFetching} wikiHref={wikiHref} />;
}
