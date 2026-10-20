// LearningReviewSection.test.tsx: the review of one incident, on its
// postmortem (feature 20261002-second-brain-learning-cycle, User Story 6).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { getVaultTree, type IncidentLearning, type LearningReview } from '../../api';
import { orgHost } from '../../host';
import {
  LearningReviewSection,
  LearningReviewView,
  REVIEW_EMPTY_COPY,
  REVIEW_FAILED,
  REVIEW_FALLBACK_NOTE,
  REVIEW_NONE,
  REVIEW_PENDING,
  REVIEW_PENDING_REFETCH_MS,
  REVIEW_POLL_WINDOW_MS,
  REVIEW_STALLED,
  droppedNote,
  emptyCopy,
  pollInterval,
  reviewWikiHref,
} from './LearningReviewSection';
import { CANARY, INC_47, OLD_CANARY, POOL, REVIEW } from './learning.fixtures';

// The real module, with the one read this section must never make watched.
jest.mock('../../api', () => {
  const actual = jest.requireActual('../../api');
  return { ...actual, getVaultTree: jest.fn(actual.getVaultTree) };
});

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

  it('empty: says why, from the reason the server gives', () => {
    const say = (reason?: 'demo' | 'disabled' | 'before-feature' | 'nothing-admitted'): string =>
      renderToStaticMarkup(<LearningReviewView slug="acme" learning={{ status: 'empty', reason }} />);
    expect(say('demo')).toContain('Incident memory does not learn from demo rooms.');
    expect(say('disabled')).toContain('Learning is switched off for this deployment.');
    expect(say('before-feature')).toContain('This incident was closed before incident memory started learning by itself.');
    expect(say('nothing-admitted')).toContain('Nothing was admitted in this room, so there was nothing to learn from.');
    // A server that sends no reason, or one this page does not know: nothing admitted.
    expect(say()).toContain(REVIEW_EMPTY_COPY['nothing-admitted']);
    expect(emptyCopy('something-new')).toBe(REVIEW_EMPTY_COPY['nothing-admitted']);
    expect(emptyCopy(null)).toBe(REVIEW_EMPTY_COPY['nothing-admitted']);
  });

  it('pending past the polling window: a quiet line and a "Check again" button', () => {
    const html = renderToStaticMarkup(<LearningReviewView slug="acme" learning={{ status: 'pending' }} stalled onCheckAgain={() => undefined} />);
    expect(html).toContain(REVIEW_STALLED);
    expect(html).toMatch(/<button[^>]*>Check again<\/button>/);
    // It no longer claims to fill in by itself.
    expect(html).not.toContain(REVIEW_PENDING);
    // While the ask is in flight the button says so and cannot be pressed twice.
    const checking = renderToStaticMarkup(<LearningReviewView slug="acme" learning={{ status: 'pending' }} stalled onCheckAgain={() => undefined} checking />);
    expect(checking).toMatch(/<button[^>]*disabled=""[^>]*>Checking<\/button>/);
    // A review that arrived is shown, stalled or not.
    expect(renderToStaticMarkup(<LearningReviewView slug="acme" learning={REVIEW} stalled />)).toContain('How we got here');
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
    expect(timings).toMatch(/aria-label="not recorded"[^>]*>-</);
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

  it('says what incident memory assumed about the architecture, new or already known, with the reasoning', () => {
    expect(html).toContain('What incident memory assumed about the architecture');
    expect((html.match(/data-testid="review-element"/g) ?? []).length).toBe(2);
    expect((html.match(/data-testid="review-relationship"/g) ?? []).length).toBe(2);
    expect(text(html)).toContain('canary-gate depends on checkout-api');
    expect((html.match(/>new assumption</g) ?? []).length).toBe(2);
    expect((html.match(/>already known</g) ?? []).length).toBe(2);
    expect(html).toContain('The findings name a gate that decides whether a deploy continues.');
    // specs/20261018-ui-overhaul: the picture is on the Architecture page, not a view of incident memory.
    expect(html).toContain('href="/?org=1&amp;slug=acme&amp;tab=architecture"');
    expect(html).not.toContain('view=architecture');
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
    const order = ['How we got here', 'Contributing factors', 'What went well', 'How long each stage took', 'Lessons', 'What incident memory assumed about the architecture', 'Recommendations'].map((h) =>
      html.indexOf(`>${h}</h3>`),
    );
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('carries no em dash and no arrow', () => {
    expect(html).not.toMatch(/[\u2013\u2014\u2190\u2192]/);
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
    expect(html).not.toContain('What incident memory assumed');
    expect(html).not.toContain('>Recommendations<');
    expect((html.match(/aria-label="not recorded"/g) ?? []).length).toBe(4);
    // A lesson that was not written (no entry) has a title and no link.
    expect(html).toContain(`<span class="lr-card-title">${POOL.title}</span>`);
  });
});

describe('pollInterval (the polling is capped)', () => {
  const start = 1_000_000;
  const deadline = start + REVIEW_POLL_WINDOW_MS;

  it('asks again every 15 seconds while pending, for five minutes', () => {
    expect(REVIEW_POLL_WINDOW_MS).toBe(5 * 60_000);
    expect(pollInterval('pending', start, deadline)).toBe(REVIEW_PENDING_REFETCH_MS);
    expect(pollInterval('pending', deadline - 1, deadline)).toBe(REVIEW_PENDING_REFETCH_MS);
  });

  it('stops at the end of the window, however long the review stays pending', () => {
    expect(pollInterval('pending', deadline, deadline)).toBe(false);
    expect(pollInterval('pending', deadline + 60 * 60_000, deadline)).toBe(false);
  });

  it('never polls a review that is not pending', () => {
    for (const status of ['none', 'empty', 'complete', undefined] as const) expect(pollInterval(status, start, deadline)).toBe(false);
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
    // This host has no organization session, as a guest reading the record has none: no link to the wiki.
    expect(html).not.toContain('Open in the wiki');
  });

  it('links to the incident\'s page in the wiki by the incident\'s id, without reading the vault (feature 20261002-second-brain-vault)', async () => {
    const session = jest.spyOn(orgHost(), 'sessionAvailable').mockReturnValue(true);
    const client = new QueryClient();
    client.setQueryData(['learning-review', 'acme', INC_47.incidentId], REVIEW);
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <LearningReviewSection slug="acme" incident={INC_47.incidentId} />
      </QueryClientProvider>,
    );
    expect(html).toContain(`<a class="sb-link" href="/?org=1&amp;slug=acme&amp;tab=grandbo&amp;view=wiki&amp;incident=${INC_47.incidentId}">Open in the wiki</a>`);
    expect(html.indexOf('Open in the wiki')).toBeLessThan(html.indexOf('How we got here'));
    // Asking for the tree renders the organization's whole vault. A postmortem
    // must not cost that: no such query exists, and the read is never made.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(getVaultTree).not.toHaveBeenCalled();
    expect(client.getQueryCache().find({ queryKey: ['vault-tree', 'acme'] })).toBeUndefined();
    session.mockRestore();
  });

  it('builds the link only for a complete review and only with an organization session', () => {
    const expected = `/?org=1&slug=acme&tab=grandbo&view=wiki&incident=${INC_47.incidentId}`;
    expect(reviewWikiHref('acme', REVIEW, true)).toBe(expected);
    // A guest reading the record has no organization session, so cannot open the wiki.
    expect(reviewWikiHref('acme', REVIEW, false)).toBeUndefined();
    for (const learning of [undefined, { status: 'pending' }, { status: 'none' }, { status: 'empty', reason: 'demo' }, { status: 'complete' }] as Array<IncidentLearning | undefined>) {
      expect(reviewWikiHref('acme', learning, true)).toBeUndefined();
    }
    expect(renderToStaticMarkup(<LearningReviewView slug="acme" learning={{ status: 'pending' }} wikiHref="/x" />)).not.toContain('Open in the wiki');
  });
});
