// ChangeCard.test.tsx — feature 20260921-101054-war-room-chat-context
// (FR-030, T053/T055). String-render, no jsdom.
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChangeCard, type ChangeCommit, type ChangePull } from './ChangeCard';

const COMMITS: ChangeCommit[] = [
  { sha: 'abc1234567', message: 'fix cache TTL', author: 'dana', url: 'https://github.com/acme/checkout/commit/abc1234567' },
];
const PULLS: ChangePull[] = [
  { number: 42, title: 'Roll back TTL change', author: 'dana', url: 'https://github.com/acme/checkout/pull/42' },
];

function render(el: ReactElement): string {
  return renderToStaticMarkup(el);
}

describe('ChangeCard (FR-030)', () => {
  it('renders the "N merges to owner/repo in the window" headline and links out to commits and PRs', () => {
    const html = render(
      <ChangeCard owner="acme" repo="checkout" commits={COMMITS} pulls={PULLS} mappingStatus="attached" />,
    );
    expect(html).toContain('1 merge to');
    expect(html).toContain('acme/checkout');
    expect(html).toContain('in the window');
    expect(html).toContain('#42 Roll back TTL change');
    expect(html).toContain('https://github.com/acme/checkout/pull/42');
    expect(html).toContain('>abc1234<'); // the VISIBLE text is the short (7-char) sha
    expect(html).not.toContain('>abc1234567<'); // never the full sha as visible text
    expect(html).toContain('fix cache TTL');
    expect(html).toContain('https://github.com/acme/checkout/commit/abc1234567');
  });

  it('pluralizes "merges" for more than one, and for zero', () => {
    expect(render(<ChangeCard owner="a" repo="b" commits={[]} pulls={[...PULLS, { ...PULLS[0], number: 43 }]} mappingStatus="attached" />)).toContain('2 merges to');
    expect(render(<ChangeCard owner="a" repo="b" commits={[]} pulls={[]} mappingStatus="attached" />)).toContain('0 merges to');
  });

  it('a pending-confirmation mapping (with its service, always present on the wire) offers "confirm mapping"', () => {
    const html = render(
      <ChangeCard
        owner="acme"
        repo="checkout"
        service="checkout-service"
        commits={[]}
        pulls={[]}
        mappingStatus="pending-confirmation"
        onConfirmMapping={() => undefined}
      />,
    );
    expect(html).toContain('confirm mapping');
    expect(html).not.toContain('mapping confirmed');
  });

  it('a pending-confirmation mapping with no service (a malformed payload) offers no button — never a request that would 400', () => {
    const html = render(
      <ChangeCard owner="acme" repo="checkout" commits={[]} pulls={[]} mappingStatus="pending-confirmation" onConfirmMapping={() => undefined} />,
    );
    expect(html).not.toContain('confirm mapping');
  });

  it('once a matching repo.mapping.confirmed exists, shows "mapping confirmed" instead of the button', () => {
    const html = render(
      <ChangeCard
        owner="acme"
        repo="checkout"
        service="checkout-service"
        commits={[]}
        pulls={[]}
        mappingStatus="pending-confirmation"
        onConfirmMapping={() => undefined}
        confirmations={[{ owner: 'acme', repo: 'checkout', service: 'checkout-service', displayName: 'Dana' }]}
      />,
    );
    expect(html).toContain('mapping confirmed');
    expect(html).not.toContain('confirm mapping');
  });

  it('a confirmation for a DIFFERENT repo does not mark this one confirmed', () => {
    const html = render(
      <ChangeCard
        owner="acme"
        repo="checkout"
        service="checkout-service"
        commits={[]}
        pulls={[]}
        mappingStatus="pending-confirmation"
        onConfirmMapping={() => undefined}
        confirmations={[{ owner: 'acme', repo: 'other-service' }]}
      />,
    );
    expect(html).toContain('confirm mapping');
  });

  it('an already-confirmed/manual/attached mapping shows neither the button nor the confirmed line', () => {
    const html = render(
      <ChangeCard owner="acme" repo="checkout" commits={[]} pulls={[]} mappingStatus="confirmed" onConfirmMapping={() => undefined} />,
    );
    expect(html).not.toContain('confirm mapping');
    expect(html).not.toContain('mapping confirmed');
  });

  it('readOnly drops the confirm button but keeps the commit/PR links (FR-034)', () => {
    const html = render(
      <ChangeCard
        owner="acme"
        repo="checkout"
        commits={COMMITS}
        pulls={PULLS}
        mappingStatus="pending-confirmation"
        onConfirmMapping={() => undefined}
        readOnly
      />,
    );
    expect(html).toContain('#42 Roll back TTL change');
    expect(html).not.toContain('confirm mapping');
  });
});
