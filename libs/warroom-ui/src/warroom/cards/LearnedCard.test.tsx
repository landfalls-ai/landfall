// LearnedCard.test.tsx: feature 20261002-second-brain-learning-cycle (FR-008).
// String-render (react-dom/server), no jsdom.
import { renderToStaticMarkup } from 'react-dom/server';
import { configureWarRoomUi, warRoomHost } from '../../host';
import { LEARNED_FALLBACK_NOTE, LEARNED_HEADLINE, LEARNED_NOTHING, LearnedCard, learnedCountsSentence, type MemoryLearnedPayload } from './LearnedCard';

/** The payload exactly as contracts/rest.md section 5 gives it. */
const PAYLOAD: MemoryLearnedPayload = {
  closeSeq: 64,
  reviewId: 'rev-47',
  generatedBy: 'model',
  lessons: [
    { entryId: 'e-pool', title: 'A connection pool of zero crash-loops checkout-api', lens: 'stability', outcome: 'refined' },
    { entryId: 'e-canary', title: 'The canary gate only checks global 5xx', lens: 'response', outcome: 'contested' },
    { entryId: 'e-new', title: 'An unset pool size is read as zero', lens: 'stability', outcome: 'new' },
  ],
  architecture: { elements: 1, relationships: 2 },
  improvements: 2,
};

describe('LearnedCard with a host that has a second brain', () => {
  const host = warRoomHost();
  beforeAll(() => configureWarRoomUi({ ...host, href: { ...host.href, grandbo: (slug) => `/?org=1&slug=${slug}&tab=grandbo` } }));
  afterAll(() => configureWarRoomUi(host));

  const html = (): string => renderToStaticMarkup(<LearnedCard payload={PAYLOAD} orgSlug="acme" incidentId="inc-47" />);

  it('says the second brain learned from this incident', () => {
    expect(html()).toContain(`<div class="wr-headline">${LEARNED_HEADLINE}</div>`);
    expect(LEARNED_HEADLINE).toBe('The second brain learned from this incident');
  });

  it('lists each lesson with its outcome word', () => {
    const out = html();
    expect((out.match(/data-testid="learned-lesson"/g) ?? []).length).toBe(3);
    expect(out).toMatch(/A connection pool of zero crash-loops checkout-api<\/a><span class="wr-card-learned-outcome wr-card-learned-outcome--refined"[^>]*>refined</);
    expect(out).toMatch(/wr-card-learned-outcome--contested"[^>]*>contested</);
    expect(out).toMatch(/wr-card-learned-outcome--new"[^>]*>new</);
  });

  it('counts the architecture assumptions and the improvements', () => {
    expect(html()).toContain('It assumed 1 resource and 2 dependencies in the architecture and recommended 2 improvements.');
  });

  it('links each lesson to its thought, and to the second brain and the learning review', () => {
    const out = html();
    expect(out).toContain('href="/?org=1&amp;slug=acme&amp;tab=grandbo&amp;thought=e-pool"');
    expect(out).toContain('href="/?org=1&amp;slug=acme&amp;tab=grandbo">Open the second brain</a>');
    expect(out).toContain('href="/?postmortem=1&amp;slug=acme&amp;incident=inc-47">Read the learning review</a>');
  });

  it('has no button: nothing here approves anything', () => {
    const out = html();
    expect(out).not.toContain('<button');
    expect(out).not.toContain('wr-card-btn');
    expect(out).not.toMatch(/>(Accept|Reject|Approve|Edit)</);
  });

  it('carries no em dash and no arrow', () => {
    expect(html()).not.toMatch(/[\u2013\u2014\u2190\u2192]/);
  });
});

describe('LearnedCard in other states', () => {
  it('a host without organization pages: lessons as text, the review link only', () => {
    const out = renderToStaticMarkup(<LearnedCard payload={PAYLOAD} orgSlug="acme" incidentId="inc-47" />);
    expect(out).toContain('<span class="wr-card-learned-title">A connection pool of zero crash-loops checkout-api</span>');
    expect(out).not.toContain('Open the second brain');
    expect(out).toContain('Read the learning review');
  });

  it('with no slug there are no links at all', () => {
    const out = renderToStaticMarkup(<LearnedCard payload={PAYLOAD} />);
    expect(out).not.toContain('<a ');
    expect(out).toContain('The canary gate only checks global 5xx');
  });

  it('says when no model drew conclusions', () => {
    const out = renderToStaticMarkup(<LearnedCard payload={{ ...PAYLOAD, generatedBy: 'fallback' }} />);
    expect(out).toContain(LEARNED_FALLBACK_NOTE);
    expect(renderToStaticMarkup(<LearnedCard payload={PAYLOAD} />)).not.toContain(LEARNED_FALLBACK_NOTE);
  });

  it('nothing learned: says so instead of an empty list', () => {
    const out = renderToStaticMarkup(<LearnedCard payload={{ lessons: [], architecture: { elements: 0, relationships: 0 }, improvements: 0 }} />);
    expect(out).toContain(LEARNED_NOTHING);
    expect(out).not.toContain('<ul');
  });

  it('shows at most 8 lessons and tolerates a payload with fields missing', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ entryId: `e${i}`, title: `Lesson ${i}`, outcome: 'new' }));
    const out = renderToStaticMarkup(<LearnedCard payload={{ lessons: many }} />);
    expect((out.match(/data-testid="learned-lesson"/g) ?? []).length).toBe(8);
    expect(renderToStaticMarkup(<LearnedCard payload={{}} />)).toContain(LEARNED_NOTHING);
  });
});

describe('learnedCountsSentence', () => {
  it('names only what there is', () => {
    expect(learnedCountsSentence({ architecture: { elements: 2, relationships: 0 }, improvements: 0 })).toBe('It assumed 2 resources in the architecture.');
    expect(learnedCountsSentence({ architecture: { elements: 0, relationships: 1 }, improvements: 1 })).toBe('It assumed 1 dependency in the architecture and recommended 1 improvement.');
    expect(learnedCountsSentence({ improvements: 3 })).toBe('It recommended 3 improvements.');
    expect(learnedCountsSentence({})).toBe('');
  });
});
