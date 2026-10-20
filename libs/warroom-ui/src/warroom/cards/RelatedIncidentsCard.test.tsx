// RelatedIncidentsCard.test.tsx — feature 20260921-101054-war-room-chat-context
// (FR-029, T053/T054). String-render, no jsdom. `jest.setup.ts` configures a
// test host whose `href.warroom` builds the `?warroom=1&slug=…&incident=…`
// query-string link the spec calls for.
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { configureWarRoomUi, warRoomHost } from '../../host';
import { RelatedIncidentsCard, beliefTrust, type RelatedCandidate } from './RelatedIncidentsCard';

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

// Feature 20261002-second-brain-learning-cycle (FR-025): when a room opens
// incident memory offers up to three lessons it already holds, on this same card.
describe('RelatedIncidentsCard: lessons incident memory offers (contracts/rest.md section 5)', () => {
  const BELIEFS = [
    { entryId: 'e-pool', title: 'A connection pool of zero crash-loops checkout-api', summary: 'Readiness fails until the setting is reverted.', maturity: 'established', corroborations: 3 },
    { entryId: 'e-canary', title: 'The canary gate only checks global 5xx', summary: 'A regional failure passes.', maturity: 'seedling', corroborations: 1 },
  ];

  it('lists each offered lesson with how far incident memory trusts it', () => {
    const html = render(<RelatedIncidentsCard candidates={CANDIDATES} beliefs={BELIEFS} orgSlug="acme" />);
    expect((html.match(/data-testid="offered-belief"/g) ?? []).length).toBe(2);
    expect(html).toContain('What incident memory already holds that may apply. Check it against this incident.');
    expect(html).toContain('A connection pool of zero crash-loops checkout-api');
    expect(html).toContain('>established, 3 incidents<');
    expect(html).toContain('>seedling, 1 incident<');
    expect(html).toContain('Readiness fails until the setting is reverted.');
  });

  it('links a lesson to its thought when the host has a incident memory', () => {
    const host = warRoomHost();
    configureWarRoomUi({ ...host, href: { ...host.href, grandbo: (slug) => `/?org=1&slug=${slug}&tab=grandbo` } });
    const html = render(<RelatedIncidentsCard candidates={[]} beliefs={BELIEFS} orgSlug="acme" />);
    configureWarRoomUi(host);
    expect(html).toContain('href="/?org=1&amp;slug=acme&amp;tab=grandbo&amp;thought=e-pool"');
  });

  it('shows at most three, and nothing at all when none were offered', () => {
    const four = [...BELIEFS, { ...BELIEFS[0], entryId: 'e3' }, { ...BELIEFS[0], entryId: 'e4' }];
    expect((render(<RelatedIncidentsCard candidates={[]} beliefs={four} />).match(/data-testid="offered-belief"/g) ?? []).length).toBe(3);
    expect(render(<RelatedIncidentsCard candidates={CANDIDATES} orgSlug="acme" />)).not.toContain('offered-beliefs');
  });

  it('beliefTrust reads as words', () => {
    expect(beliefTrust({ maturity: 'growing', corroborations: 2 })).toBe('growing, 2 incidents');
    expect(beliefTrust({ maturity: 'unknown', corroborations: 0 })).toBe('');
  });
});

describe('RelatedIncidentsCard open follow-ups (jira-follow-ups)', () => {
  const withFollowUps: RelatedCandidate[] = [
    {
      incidentId: 'inc-1',
      displayId: '1042',
      title: 'checkout 5xx spike',
      score: 0.8,
      openFollowUps: [
        { description: 'Raise the pool limit', ownerName: 'Sam', status: 'in-progress', issueKey: 'OPS-12', issueUrl: 'https://acme.atlassian.net/browse/OPS-12' },
        { description: 'Add a saturation alert', status: 'open' },
      ],
    },
    { incidentId: 'inc-2', displayId: '1039', title: 'cache stampede', score: 0.7 },
  ];

  it('lists what is still open from that incident, with owner, status and the Jira link', () => {
    const html = render(<RelatedIncidentsCard candidates={withFollowUps} orgSlug="acme" />);
    expect(html).toContain('Still open from then');
    expect(html).toContain('Raise the pool limit');
    expect(html).toContain('Sam');
    expect(html).toContain('in progress');
    expect(html).toContain('href="https://acme.atlassian.net/browse/OPS-12"');
    expect(html).toContain('Add a saturation alert');
    expect((html.match(/data-testid="related-open-followups"/g) ?? []).length).toBe(1);
  });

  it('shows nothing extra when a candidate has none, and never links a non-http address', () => {
    expect(render(<RelatedIncidentsCard candidates={[withFollowUps[1]]} />)).not.toContain('Still open from then');
    const bad: RelatedCandidate[] = [{ ...withFollowUps[1], openFollowUps: [{ description: 'x', status: 'open', issueKey: 'A-1', issueUrl: 'javascript:alert(1)' }] }];
    const html = render(<RelatedIncidentsCard candidates={bad} />);
    expect(html).not.toContain('javascript:');
    expect(html).toContain('A-1');
  });
});
