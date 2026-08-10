// channel-mirror.spec.ts (T019, US2) — channel status builder + de-dupe gate
// (FR-010).
import { buildChannelStatus, statusHash, shouldRefresh } from '../src';
import type { InvestigationStatus, JoinState } from '../src';

const status: InvestigationStatus = {
  phase: 'hypothesis formed',
  findings: 3,
  hypothesis: 'origin rollback caused 5xx',
  proposal: 'roll forward origin config',
  open: true,
};

const joins: JoinState[] = [
  { responderId: 'PUSER1', displayName: 'Dana Ops', role: 'primary', join: 'joined-present', initials: 'DO' },
  { responderId: 'PUSER2', displayName: 'Ravi On', role: 'secondary', join: 'not-joined', initials: 'RO' },
];

describe('buildChannelStatus (FR-010 / FR-014)', () => {
  it('renders phase, findings, hypothesis, proposal + who is joined', () => {
    const text = buildChannelStatus(status, joins);
    expect(text).toContain('Phase: hypothesis formed');
    expect(text).toContain('Findings so far: 3');
    expect(text).toContain('origin rollback caused 5xx');
    expect(text).toContain('roll forward origin config');
    expect(text).toContain('Dana Ops (primary, joined)');
    expect(text).toContain('Ravi On (secondary, not joined)');
  });

  // #453: an acknowledged responder used to fall through the label chain and be
  // mirrored into the customer's Slack channel as "not joined" — i.e. as silence
  // from someone who had actually answered the page.
  it('names an acknowledged responder as acknowledged, not as "not joined"', () => {
    const acked: JoinState[] = [
      { responderId: 'PUSER2', displayName: 'Ravi On', role: 'secondary', join: 'acknowledged', initials: 'RO' },
    ];
    const text = buildChannelStatus(status, acked);
    expect(text).toContain('Ravi On (secondary, acknowledged, not yet joined)');
    expect(text).not.toContain('Ravi On (secondary, not joined)');
  });

  it('a closed incident renders the final marker (freeze-on-close)', () => {
    const text = buildChannelStatus({ ...status, open: false }, joins);
    expect(text).toContain('RESOLVED');
  });

  it('escapes untrusted hypothesis/proposal text (FR-014)', () => {
    const text = buildChannelStatus({ ...status, hypothesis: '<b>x</b> & y' }, joins);
    expect(text).not.toContain('<b>');
    expect(text).toContain('&lt;b&gt;x&lt;/b&gt; &amp; y');
  });
});

describe('statusHash / shouldRefresh (FR-010 de-dupe)', () => {
  it('statusHash is stable for identical content', () => {
    const a = buildChannelStatus(status, joins);
    const b = buildChannelStatus(status, joins);
    expect(statusHash(a)).toBe(statusHash(b));
  });

  it('shouldRefresh is false on unchanged content, true on change', () => {
    const text = buildChannelStatus(status, joins);
    const h = statusHash(text);
    expect(shouldRefresh(h, text)).toBe(false);
    const changed = buildChannelStatus({ ...status, findings: 4 }, joins);
    expect(shouldRefresh(h, changed)).toBe(true);
  });

  it('first-ever mirror (no prior hash) always refreshes', () => {
    expect(shouldRefresh(undefined, buildChannelStatus(status, joins))).toBe(true);
  });
});
