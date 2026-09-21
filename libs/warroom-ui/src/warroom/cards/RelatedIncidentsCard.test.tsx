// RelatedIncidentsCard.test.tsx — feature 20260921-101054-war-room-chat-context
// (FR-029, T053/T054). String-render, no jsdom. `jest.setup.ts` configures a
// test host whose `href.warroom` builds the `?warroom=1&slug=…&incident=…`
// query-string link the spec calls for.
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RelatedIncidentsCard, type RelatedCandidate } from './RelatedIncidentsCard';

const CANDIDATES: RelatedCandidate[] = [
  { incidentId: 'inc-1', displayId: '1042', title: 'checkout 5xx spike', score: 0.82, entryIds: ['e1'] },
  { incidentId: 'inc-2', displayId: '1039', title: 'cache stampede', score: 0.71, entryIds: [] },
];

function render(el: ReactElement): string {
  return renderToStaticMarkup(el);
}

describe('RelatedIncidentsCard (FR-029)', () => {
  it('renders the headline, the "something to test" framing, and up to 3 candidates with links and controls', () => {
    const html = render(
      <RelatedIncidentsCard candidates={CANDIDATES} orgSlug="acme" onJudge={() => undefined} />,
    );
    expect(html).toContain('We have seen this before');
    expect(html).toContain('Something to test');
    expect(html).toContain('not a conclusion');
    expect(html).toContain('1042');
    expect(html).toContain('checkout 5xx spike');
    expect(html).toContain('1039');
    expect(html).toContain('?warroom=1');
    expect(html).toContain('slug=acme');
    expect(html).toContain('incident=inc-1');
    expect((html.match(/>Related</g) ?? []).length).toBe(2);
    expect((html.match(/Not related/g) ?? []).length).toBe(2);
  });

  it('caps at 3 candidates', () => {
    const four = [...CANDIDATES, { incidentId: 'inc-3', displayId: '1', title: 'x', score: 0.1 }, { incidentId: 'inc-4', displayId: '2', title: 'y', score: 0.1 }];
    const html = render(<RelatedIncidentsCard candidates={four} onJudge={() => undefined} />);
    expect((html.match(/data-testid="related-candidate"/g) ?? []).length).toBe(3);
  });

  it('renders no link when orgSlug is not given, but still shows the title', () => {
    const html = render(<RelatedIncidentsCard candidates={CANDIDATES} onJudge={() => undefined} />);
    expect(html).not.toContain('<a ');
    expect(html).toContain('checkout 5xx spike');
  });

  it('a judged candidate shows its verdict instead of the controls', () => {
    const html = render(
      <RelatedIncidentsCard
        candidates={CANDIDATES}
        orgSlug="acme"
        onJudge={() => undefined}
        judgments={new Map([['inc-1', { verdict: 'related', displayName: 'Dana Ops' }]])}
      />,
    );
    expect(html).toContain('marked by Dana Ops');
    expect(html).toContain('✓ related');
    // The other, un-judged candidate still offers the controls.
    expect((html.match(/>Related</g) ?? []).length).toBe(1);
  });

  it('a "not related" verdict reads distinctly', () => {
    const html = render(
      <RelatedIncidentsCard
        candidates={CANDIDATES}
        judgments={new Map([['inc-1', { verdict: 'not_related' }]])}
      />,
    );
    expect(html).toContain('✕ not related');
    expect(html).toContain('marked by a member');
  });

  it('readOnly drops the controls but keeps the candidates and links (FR-034)', () => {
    const html = render(
      <RelatedIncidentsCard candidates={CANDIDATES} orgSlug="acme" onJudge={() => undefined} readOnly />,
    );
    expect(html).toContain('checkout 5xx spike');
    expect(html).toContain('?warroom=1');
    expect(html).not.toContain('Related</button>');
    expect(html).not.toContain('Not related');
  });
});
