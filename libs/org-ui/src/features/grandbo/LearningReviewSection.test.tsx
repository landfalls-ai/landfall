// LearningReviewSection.test.tsx: the review of one incident, on its
// postmortem (feature 20261002-second-brain-learning-cycle, User Story 6).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import type { IncidentLearning, LearningReview } from '../../api';
import {
  LearningReviewSection,
  LearningReviewView,
  REVIEW_EMPTY,
  REVIEW_FAILED,
  REVIEW_FALLBACK_NOTE,
  REVIEW_NONE,
  REVIEW_PENDING,
  droppedNote,
} from './LearningReviewSection';
import { CANARY, INC_47, OLD_CANARY, POOL, REVIEW } from './learning.fixtures';

const review = REVIEW.review as LearningReview;
const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('<LearningReviewView> status handling', () => {
  it('none: the incident has not been resolved', () => {
    const html = renderToStaticMarkup(<LearningReviewView slug="acme" learning={{ status: 'none' }} />);
    expect(html).toContain('Learning review');
    expect(html).toContain(REVIEW_NONE);
    expect(html).toContain('data-status="none"');
  });

  it('pending: a short note that it is still learning', () => {
    const html = renderToStaticMarkup(<LearningReviewView slug="acme" learning={{ status: 'pending' }} />);
    expect(html).toContain(REVIEW_PENDING);
    expect(html).toContain('role="status"');
  });

  it('empty: the pass ran and had nothing admitted to learn from', () => {
    const html = renderToStaticMarkup(<LearningReviewView slug="acme" learning={{ status: 'empty' }} />);
    expect(html).toContain(REVIEW_EMPTY);
  });

  it('loading is a skeleton; a failure is one quiet line, never a raw code or a sign-in prompt', () => {
    expect(renderToStaticMarkup(<LearningReviewView slug="acme" isLoading />)).toContain('aria-hidden="true"');
    const failed = renderToStaticMarkup(<LearningReviewView slug="acme" error={new Error('authentication_failed')} />);
    expect(failed).toContain(REVIEW_FAILED);
    expect(failed).not.toContain('authentication_failed');
    expect(failed).not.toContain('Sign in');
  });

  it('complete with no review body reads as none rather than crashing', () => {
    expect(renderToStaticMarkup(<LearningReviewView slug="acme" learning={{ status: 'complete' }} />)).toContain(REVIEW_NONE);
  });
});

describe('<LearningReviewView> complete', () => {
  const html = renderToStaticMarkup(<LearningReviewView slug="acme" learning={REVIEW} />);

  it('tells how we got here, in order, with the findings quoted', () => {
    expect(html).toContain('How we got here');
    const first = html.indexOf('A canary build of checkout-api shipped without a database pool size.');
    const last = html.indexOf('The deploy was rolled back by hand and checkout recovered.');
    expect(first).toBeGreaterThan(-1);
    expect(first).toBeLessThan(last);
    expect(html).toMatch(/<ol class="lr-list">/);
    expect(html).toContain('“The canary build shipped with DB_POOL_SIZE unset, which the service reads as zero.”');
    // The seq is on the tooltip, not in the text.
    expect(html).toContain('title="Timeline entry #12"');
    expect(text(html)).not.toContain('#12');
  });

  it('lists contributing factors as a set and never says "root cause"', () => {
    expect(html).toContain('Contributing factors');
    expect(html).toContain('The service reads an unset pool size as zero.');
    expect(html).toContain('The canary gate reads the global error rate only.');
    expect(html).not.toMatch(/root cause/i);
  });

  it('says what went well', () => {
    expect(html).toContain('What went well');
    expect(html).toContain('checked the pool size first');
  });

  it('shows the four stage durations as compact figures, and a dash for one not recorded', () => {
    const timings = html.slice(html.indexOf('data-testid="review-timings"'));
    for (const stage of ['Acknowledge', 'Diagnose', 'Mitigate', 'Resolve']) expect(timings).toContain(`>${stage}<`);
    expect(timings).toContain('>2 min<');
    expect(timings).toContain('>11 min<');
    expect(timings).toContain('>27 min<');
    expect(timings).toMatch(/aria-label="not recorded"[^>]*>–</);
    expect((timings.match(/class="doc-meta-cell"/g) ?? []).length).toBe(4);
  });

  it('groups lessons by lens, each with its outcome, reasoning and quoted evidence, linking to its thought', () => {
    expect((html.match(/data-testid="review-lesson"/g) ?? []).length).toBe(2);
    const stability = html.indexOf('data-lens="stability"');
    const response = html.indexOf('data-lens="response"');
    expect(stability).toBeGreaterThan(-1);
    expect(stability).toBeLessThan(response);
    expect(html).toContain(`href="/?org=1&amp;slug=acme&amp;tab=grandbo&amp;thought=${POOL.id}"`);
    expect(html).toContain(`href="/?org=1&amp;slug=acme&amp;tab=grandbo&amp;thought=${CANARY.id}"`);
    expect(html).toContain('>refined<');
    expect(html).toContain('sb-pill sb-pill--contested');
    expect(html).toContain('This incident showed an unset pool size is read as zero, which sharpens the earlier lesson.');
    expect(html).toContain('about checkout-api');
    // What a lesson relates to, in words, linking to that thought.
    expect(text(html)).toContain(`It contradicts ${OLD_CANARY.title} : The gate let a regional failure through.`);
    expect(html).toContain(`thought=${OLD_CANARY.id}`);
  });

  it('says what the brain assumed about the architecture, new or already known, with the reasoning', () => {
    expect(html).toContain('What the brain assumed about the architecture');
    expect((html.match(/data-testid="review-element"/g) ?? []).length).toBe(2);
    expect((html.match(/data-testid="review-relationship"/g) ?? []).length).toBe(2);
    expect(text(html)).toContain('canary-gate depends on checkout-api');
    expect((html.match(/>new assumption</g) ?? []).length).toBe(2);
    expect((html.match(/>already known</g) ?? []).length).toBe(2);
    expect(html).toContain('The findings name a gate that decides whether a deploy continues.');
    expect(html).toContain('href="/?org=1&amp;slug=acme&amp;tab=grandbo&amp;view=architecture"');
  });

  it('lists recommendations and links to Improvements, saying Landfall never applies one', () => {
    expect((html.match(/data-testid="review-recommendation"/g) ?? []).length).toBe(2);
    expect(html).toContain('>Prevent<');
    expect(text(html)).toContain('Done when A deploy with DB_POOL_SIZE unset or zero fails validation before any pod starts.');
    expect(html).toContain('href="/?org=1&amp;slug=acme&amp;tab=grandbo&amp;view=improvements"');
    expect(html).toContain('Landfall never applies one.');
  });

  it('notes dropped items, and not the fallback when a model wrote the review', () => {
    expect(html).toContain(droppedNote(1));
    expect(droppedNote(1)).toBe('1 drafted item was dropped because no admitted finding supported it.');
    expect(droppedNote(3)).toBe('3 drafted items were dropped because no admitted finding supported them.');
    expect(html).not.toContain(REVIEW_FALLBACK_NOTE);
  });

  it('keeps the sections in reading order', () => {
    const order = ['How we got here', 'Contributing factors', 'What went well', 'How long each stage took', 'Lessons', 'What the brain assumed about the architecture', 'Recommendations'].map((h) =>
      html.indexOf(`>${h}</h3>`),
    );
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('carries no em dash and no arrow', () => {
    expect(html).not.toMatch(/[—→←]/);
  });
});

describe('<LearningReviewView> fallback and sparse reviews', () => {
  it('says when no model drew conclusions', () => {
    const fallback: IncidentLearning = { status: 'complete', review: { ...review, generatedBy: 'fallback', dropped: 0 } };
    const html = renderToStaticMarkup(<LearningReviewView slug="acme" learning={fallback} />);
    expect(html).toContain(REVIEW_FALLBACK_NOTE);
    expect(REVIEW_FALLBACK_NOTE).toBe('No model drew conclusions here; these are the findings as they were admitted.');
    expect(html).not.toContain('dropped because');
  });

  it('a review with only lessons leaves the empty sections out', () => {
    const sparse: IncidentLearning = {
      status: 'complete',
      review: {
        ...review,
        narrative: [],
        contributingFactors: [],
        wentWell: [],
        architecture: { elements: [], relationships: [] },
        recommendations: [],
        dropped: 0,
        timings: { acknowledgeMs: null, diagnoseMs: null, mitigateMs: null, resolveMs: null },
        lessons: [{ ...review.lessons[0], entryId: null }],
      },
    };
    const html = renderToStaticMarkup(<LearningReviewView slug="acme" learning={sparse} />);
    expect(html).not.toContain('How we got here');
    expect(html).not.toContain('Contributing factors');
    expect(html).not.toContain('What the brain assumed');
    expect(html).not.toContain('>Recommendations<');
    expect((html.match(/aria-label="not recorded"/g) ?? []).length).toBe(4);
    // A lesson that was not written (no entry) has a title and no link.
    expect(html).toContain(`<span class="lr-card-title">${POOL.title}</span>`);
  });
});

describe('<LearningReviewSection>', () => {
  it('draws the review the query holds', () => {
    const client = new QueryClient();
    client.setQueryData(['learning-review', 'acme', INC_47.incidentId], REVIEW);
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <LearningReviewSection slug="acme" incident={INC_47.incidentId} />
      </QueryClientProvider>,
    );
    expect(html).toContain('data-status="complete"');
    expect(html).toContain('How we got here');
  });
});
