// ImprovementsList.test.tsx: what the reviews recommend, tracked and never
// applied (feature 20261002-second-brain-learning-cycle, User Story 5).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { IMPROVEMENTS_LEAD, ImprovementsList, ImprovementsListView, groupByPriority, validLinkUrl } from './ImprovementsList';
import { IMPROVEMENTS, IMPROVEMENT_DONE, INC_47, POOL } from './learning.fixtures';

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('<ImprovementsListView> open', () => {
  const html = renderToStaticMarkup(<ImprovementsListView slug="acme" status="open" items={IMPROVEMENTS} onUpdate={async () => undefined} />);

  it('says Landfall tracks these and never applies a change', () => {
    expect(html).toContain(IMPROVEMENTS_LEAD);
    expect(IMPROVEMENTS_LEAD).toContain('never applies a change');
  });

  it('groups by priority, highest first, with a count', () => {
    const p1 = html.indexOf('aria-label="Priority 1"');
    const p2 = html.indexOf('aria-label="Priority 2"');
    const p3 = html.indexOf('aria-label="Priority 3"');
    expect(p1).toBeGreaterThan(-1);
    expect(p1).toBeLessThan(p2);
    expect(p2).toBeLessThan(p3);
    expect((html.match(/data-testid="improvement"/g) ?? []).length).toBe(4);
  });

  it('each one shows its kind, title, end state, source incident and source lesson', () => {
    expect(html).toContain('>Prevent<');
    expect(html).toContain('Refuse to start checkout-api with a pool size of zero');
    expect(text(html)).toContain('Done when A deploy with DB_POOL_SIZE unset or zero fails validation before any pod starts.');
    expect(html).toContain(`incident=${INC_47.incidentId}`);
    expect(html).toContain('>ACME-47</a>');
    // The lesson links to its thought on the second brain page.
    expect(html).toContain(`href="/?org=1&amp;slug=acme&amp;tab=grandbo&amp;thought=${POOL.id}"`);
    expect(html).toContain(POOL.title);
  });

  it('shows the owner and the tracker link, or says there is none yet', () => {
    expect(text(html)).toContain('Owner Checkout team');
    expect(html).toContain('href="https://tracker.example.com/CHK-812" target="_blank" rel="noopener noreferrer"');
    expect(text(html)).toContain('Owner nobody yet');
    expect(html).toContain('no link yet');
  });

  it('offers Mark done and Dismiss, and nothing that applies a change', () => {
    expect((html.match(/>Mark done</g) ?? []).length).toBe(4);
    expect((html.match(/>Dismiss</g) ?? []).length).toBe(4);
    expect(html).not.toMatch(/>(Apply|Run|Execute|Approve)[ <]/);
  });

  it('has the open, done, dismissed filter with open pressed', () => {
    expect(html).toContain('aria-label="Which improvements to show"');
    expect(html).toMatch(/aria-pressed="true">Open</);
    expect(html).toMatch(/aria-pressed="false">Done</);
    expect(html).toMatch(/aria-pressed="false">Dismissed</);
  });

  it('carries no em dash and no arrow', () => {
    expect(html).not.toMatch(/[\u2013\u2014\u2190\u2192]/);
  });
});

describe('<ImprovementsListView> other states', () => {
  it('the inline edit has owner, tracker link and priority', () => {
    const html = renderToStaticMarkup(<ImprovementsListView slug="acme" status="open" items={IMPROVEMENTS} onUpdate={async () => undefined} initialEditingId="imp-1" />);
    expect(html).toContain('value="Checkout team"');
    expect(html).toContain('value="https://tracker.example.com/CHK-812"');
    expect(html).toContain('Link to your tracker');
    expect(html).toContain('>Priority 2</option>');
    expect(html).toContain('>Save<');
  });

  it('a done improvement says who marked it and when, and can be reopened', () => {
    const html = renderToStaticMarkup(<ImprovementsListView slug="acme" status="done" items={[IMPROVEMENT_DONE]} onUpdate={async () => undefined} />);
    expect(html).toContain('Marked done by Dana Ops on ');
    expect(html).toContain('>Reopen<');
    expect(html).not.toContain('>Mark done<');
  });

  it('without a way to update there are no buttons', () => {
    const html = renderToStaticMarkup(<ImprovementsListView slug="acme" status="open" items={IMPROVEMENTS} />);
    expect(html).not.toContain('>Mark done<');
    expect(html).not.toContain('>Edit<');
  });

  it('empty, per filter', () => {
    expect(renderToStaticMarkup(<ImprovementsListView slug="acme" status="open" items={[]} />)).toContain('No open improvements. One appears here when a learning review recommends it.');
    expect(renderToStaticMarkup(<ImprovementsListView slug="acme" status="done" items={[]} />)).toContain('Nothing marked done yet.');
    expect(renderToStaticMarkup(<ImprovementsListView slug="acme" status="dismissed" items={[]} />)).toContain('Nothing dismissed.');
  });

  it('loading and failure', () => {
    expect(renderToStaticMarkup(<ImprovementsListView slug="acme" status="open" isLoading />)).toContain('aria-hidden="true"');
    const failed = renderToStaticMarkup(<ImprovementsListView slug="acme" status="open" error={new Error('forbidden')} />);
    expect(failed).toContain('You do not have access to this.');
    // The lead stays, so the page still says what this list is.
    expect(failed).toContain(IMPROVEMENTS_LEAD);
  });
});

describe('<ImprovementsList>', () => {
  it('draws the open improvements the query holds', () => {
    const client = new QueryClient();
    client.setQueryData(['improvements', 'acme', 'open'], IMPROVEMENTS);
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <ImprovementsList slug="acme" />
      </QueryClientProvider>,
    );
    expect((html.match(/data-testid="improvement"/g) ?? []).length).toBe(4);
  });
});

describe('helpers', () => {
  it('a tracker link has to be http or https; empty clears it', () => {
    expect(validLinkUrl('https://tracker.example.com/1')).toBe(true);
    expect(validLinkUrl('http://tracker.example.com/1')).toBe(true);
    expect(validLinkUrl('')).toBe(true);
    expect(validLinkUrl('javascript:alert(1)')).toBe(false);
    expect(validLinkUrl('tracker.example.com/1')).toBe(false);
  });

  it('groups by priority and leaves out empty groups', () => {
    const groups = groupByPriority(IMPROVEMENTS.filter((i) => i.priority !== 'p2'));
    expect(groups.map((g) => g.priority)).toEqual(['p1', 'p3']);
    expect(groups[0].items).toHaveLength(2);
  });
});
