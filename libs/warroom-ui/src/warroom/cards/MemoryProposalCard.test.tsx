// MemoryProposalCard.test.tsx — string-render (react-dom/server), no jsdom,
// this workspace's convention.
//
// The card is READ-ONLY since feature 20261002-second-brain-learning-cycle:
// the second brain learns by itself, proposals are no longer emitted, and a
// past room's proposal stays readable with the decisions recorded at the time.
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryProposalCard, PROPOSAL_HEADLINE, PROPOSAL_REPLACED_NOTE, decisionOutcome, type MemoryFact } from './MemoryProposalCard';

const FACTS: MemoryFact[] = [
  { key: 'f1', title: 'Redis TTL must stay under 60s', summary: 'A longer TTL caused a stampede.' },
  { key: 'f2', title: 'checkout-service owns the cache', summary: 'Confirmed via the architecture map.' },
];

function render(el: ReactElement): string {
  return renderToStaticMarkup(el);
}

describe('MemoryProposalCard (read-only record of a past proposal)', () => {
  it('renders the headline, the note that proposals were replaced, and every fact', () => {
    const html = render(<MemoryProposalCard facts={FACTS} />);
    expect(html).toContain(PROPOSAL_HEADLINE);
    expect(html).toContain(PROPOSAL_REPLACED_NOTE);
    expect(PROPOSAL_REPLACED_NOTE).toContain('Proposals were replaced by self-learning');
    expect(html).toContain('Redis TTL must stay under 60s');
    expect(html).toContain('A longer TTL caused a stampede.');
    expect(html).toContain('checkout-service owns the cache');
  });

  it('has no accept, edit or reject control, no expiry picker, no button at all', () => {
    const html = render(
      <MemoryProposalCard facts={FACTS} decisions={new Map([['f1', { decision: 'accepted', displayName: 'Dana Ops' }]])} />,
    );
    expect(html).not.toContain('<button');
    expect(html).not.toContain('<select');
    expect(html).not.toContain('<input');
    expect(html).not.toContain('<textarea');
    expect(html).not.toContain('wr-card-btn');
    expect(html).not.toContain('wr-card-fact-actions');
    expect(html).not.toMatch(/>(Accept|Reject|Edit|Save edit)</);
  });

  it('renders at most 3 facts even when more are given', () => {
    const four = [...FACTS, { key: 'f3', title: 'c', summary: 's' }, { key: 'f4', title: 'd', summary: 's' }];
    const html = render(<MemoryProposalCard facts={four} />);
    expect((html.match(/data-testid="memory-fact"/g) ?? []).length).toBe(3);
  });

  it('keeps a decided fact\'s outcome visible: accepted with no expiry', () => {
    const html = render(
      <MemoryProposalCard facts={FACTS} decisions={new Map([['f1', { decision: 'accepted', displayName: 'Dana Ops' }]])} />,
    );
    expect(html).toContain('kept by Dana Ops');
    expect(html).toContain('wr-card-fact--decided');
    // The other fact never got a decision, and says so.
    expect((html.match(/left undecided/g) ?? []).length).toBe(1);
  });

  it('an accepted fact WITH an expiry reads "kept until <date>", not "kept by"', () => {
    const html = render(
      <MemoryProposalCard
        facts={FACTS}
        decisions={new Map([['f1', { decision: 'edited', displayName: 'Dana Ops', expiresAt: '2026-12-01T00:00:00.000Z' }]])}
      />,
    );
    expect(html).toContain('kept until');
    expect(html).not.toContain('kept by');
  });

  it('an edited fact shows the words it was kept with', () => {
    const html = render(
      <MemoryProposalCard
        facts={FACTS}
        decisions={new Map([['f1', { decision: 'edited', displayName: 'Dana Ops', edited: { title: 'Redis TTL must stay under 30s' } }]])}
      />,
    );
    expect(html).toContain('Redis TTL must stay under 30s');
    expect(html).not.toContain('Redis TTL must stay under 60s');
    // The summary was not edited, so the proposed one stands.
    expect(html).toContain('A longer TTL caused a stampede.');
  });

  it('a rejected fact reads "dismissed by <name>"', () => {
    const html = render(<MemoryProposalCard facts={FACTS} decisions={new Map([['f1', { decision: 'rejected', displayName: 'Ravi IC' }]])} />);
    expect(html).toContain('dismissed by Ravi IC');
  });

  it('falls back to "a member" when the decision carries no displayName', () => {
    const html = render(<MemoryProposalCard facts={FACTS} decisions={new Map([['f1', { decision: 'rejected' }]])} />);
    expect(html).toContain('dismissed by a member');
  });
});

describe('decisionOutcome', () => {
  it('says what became of a fact', () => {
    expect(decisionOutcome(undefined)).toBe('left undecided');
    expect(decisionOutcome({ decision: 'accepted', displayName: 'dana@acme.com' })).toBe('kept by dana');
    expect(decisionOutcome({ decision: 'rejected', displayName: 'Ravi IC' })).toBe('dismissed by Ravi IC');
    expect(decisionOutcome({ decision: 'accepted', expiresAt: 'nonsense' })).toBe('kept by a member');
  });
});
