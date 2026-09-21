// MemoryProposalCard.test.tsx — feature 20260921-101054-war-room-chat-context
// (FR-028, T053). String-render (react-dom/server), no jsdom — matches this
// repo's established convention for this workspace.
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryProposalCard, expiryToIso, type MemoryFact } from './MemoryProposalCard';

const FACTS: MemoryFact[] = [
  { key: 'f1', title: 'Redis TTL must stay under 60s', summary: 'A longer TTL caused a stampede.' },
  { key: 'f2', title: 'checkout-service owns the cache', summary: 'Confirmed via the architecture map.' },
];

function render(el: ReactElement): string {
  return renderToStaticMarkup(el);
}

describe('MemoryProposalCard (FR-028)', () => {
  it('renders the headline and every fact, with Accept/Edit/Reject and an expiry picker', () => {
    const html = render(<MemoryProposalCard facts={FACTS} onDecide={() => undefined} />);
    expect(html).toContain('Remember this?');
    expect(html).toContain('Redis TTL must stay under 60s');
    expect(html).toContain('checkout-service owns the cache');
    expect((html.match(/Accept/g) ?? []).length).toBe(2);
    expect((html.match(/Reject/g) ?? []).length).toBe(2);
    expect((html.match(/no expiry/g) ?? []).length).toBe(2);
    expect(html).toContain('7 days');
    expect(html).toContain('30 days');
    expect(html).toContain('90 days');
  });

  it('renders at most 3 facts even when more are given', () => {
    const four = [...FACTS, { key: 'f3', title: 'c', summary: 's' }, { key: 'f4', title: 'd', summary: 's' }];
    const html = render(<MemoryProposalCard facts={four} onDecide={() => undefined} />);
    expect((html.match(/data-testid="memory-fact"/g) ?? []).length).toBe(3);
  });

  it('a decided fact renders its outcome instead of the controls — accepted with no expiry', () => {
    const html = render(
      <MemoryProposalCard
        facts={FACTS}
        onDecide={() => undefined}
        decisions={new Map([['f1', { decision: 'accepted', displayName: 'Dana Ops' }]])}
      />,
    );
    expect(html).toContain('kept by Dana Ops');
    expect(html).not.toMatch(/Accept<\/button>[\s\S]*Redis TTL/); // no Accept button on the decided fact
  });

  it('an accepted fact WITH an expiry reads "kept until <date>", not "kept by"', () => {
    const html = render(
      <MemoryProposalCard
        facts={FACTS}
        decisions={
          new Map([
            ['f1', { decision: 'edited', displayName: 'Dana Ops', expiresAt: '2026-12-01T00:00:00.000Z' }],
          ])
        }
      />,
    );
    expect(html).toContain('kept until');
    expect(html).not.toContain('kept by');
  });

  it('a rejected fact reads "dismissed by <name>"', () => {
    const html = render(
      <MemoryProposalCard
        facts={FACTS}
        decisions={new Map([['f1', { decision: 'rejected', displayName: 'Ravi IC' }]])}
      />,
    );
    expect(html).toContain('dismissed by Ravi IC');
  });

  it('falls back to "a member" when the decision carries no displayName', () => {
    const html = render(
      <MemoryProposalCard facts={FACTS} decisions={new Map([['f1', { decision: 'rejected' }]])} />,
    );
    expect(html).toContain('dismissed by a member');
  });

  it('readOnly drops every control but keeps the fact content (FR-034)', () => {
    const html = render(<MemoryProposalCard facts={FACTS} onDecide={() => undefined} readOnly />);
    expect(html).toContain('Redis TTL must stay under 60s');
    expect(html).not.toContain('Accept');
    expect(html).not.toContain('Reject');
    expect(html).not.toContain('<select');
  });

  it('no onDecide (no write path wired) also drops the controls', () => {
    const html = render(<MemoryProposalCard facts={FACTS} />);
    expect(html).not.toContain('Accept');
  });
});

describe('expiryToIso', () => {
  const now = new Date('2026-01-01T00:00:00.000Z');
  it('no value (no expiry) is undefined', () => {
    expect(expiryToIso(undefined, now)).toBeUndefined();
    expect(expiryToIso('', now)).toBeUndefined();
  });
  it('"7" is 7 days from now', () => {
    expect(expiryToIso('7', now)).toBe('2026-01-08T00:00:00.000Z');
  });
  it('"30" and "90" advance by that many days', () => {
    expect(expiryToIso('30', now)).toBe('2026-01-31T00:00:00.000Z');
    expect(expiryToIso('90', now)).toBe('2026-04-01T00:00:00.000Z');
  });
  it('a non-numeric or non-positive value is undefined', () => {
    expect(expiryToIso('nonsense', now)).toBeUndefined();
    expect(expiryToIso('0', now)).toBeUndefined();
    expect(expiryToIso('-5', now)).toBeUndefined();
  });
});
