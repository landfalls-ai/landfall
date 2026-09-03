// TimelineStrip.test.tsx — Main-Context Governance T054 (US5, FR-022/FR-023).
import { renderToStaticMarkup } from 'react-dom/server';

import type { GovernanceStatus, Transition } from '../api/governance';
import { TimelineStrip, elapsedLabel, sameRef } from './TimelineStrip';

const status: GovernanceStatus = {
  inContext: 2,
  waiting: 1,
  removed: 1,
  lastChangeAt: '2026-09-03T10:40:00.000Z',
  lastChangeSeq: 40,
  gateMode: 'on',
  declaredAt: '2026-09-03T10:00:00.000Z',
  stage: 'converging',
};

const transitions: Transition[] = [
  { seq: 1, at: '2026-09-03T10:00:00.000Z', kind: 'declared', label: 'Incident declared' },
  { seq: 9, at: '2026-09-03T10:05:00.000Z', kind: 'entered', item: { kind: 'finding', seq: 7 }, label: 'Entered: origin latency' },
  { seq: 12, at: '2026-09-03T10:10:00.000Z', kind: 'stage', label: 'Stage: converging' },
  { seq: 20, at: '2026-09-03T10:20:00.000Z', kind: 'entered', item: { kind: 'proposal', proposalId: 'p-1', openedAtSeq: 15, decidedAtSeq: 20 }, label: 'Entered: cdn-edge-1' },
  { seq: 30, at: '2026-09-03T10:30:00.000Z', kind: 'entered', item: { kind: 'finding', seq: 25 }, label: 'Entered: dns' },
  { seq: 40, at: '2026-09-03T10:40:00.000Z', kind: 'removed', item: { kind: 'finding', seq: 7 }, label: 'Removed: origin latency' },
];

describe('TimelineStrip', () => {
  it('shows declaration, stage, elapsed time and every transition in seq order', () => {
    const html = renderToStaticMarkup(<TimelineStrip status={status} transitions={[...transitions].reverse()} now="2026-09-03T11:00:00.000Z" />);
    expect(html).toContain('Declared 10:00Z');
    expect(html).toContain('Stage: converging');
    expect(html).toContain('Elapsed 1h');
    const order = [...html.matchAll(/data-transition="([a-z]+)"/g)].map((m) => m[1]);
    expect(order).toEqual(['declared', 'entered', 'stage', 'entered', 'entered', 'removed']);
  });

  it('renders item transitions as buttons and non-item points as plain spans; the selected item is pressed', () => {
    const html = renderToStaticMarkup(
      <TimelineStrip status={status} transitions={transitions} now="2026-09-03T11:00:00.000Z" selected={{ kind: 'finding', seq: 7 }} onSelect={() => undefined} />,
    );
    expect((html.match(/<button/g) ?? []).length).toBe(4);
    expect((html.match(/aria-pressed="true"/g) ?? []).length).toBe(2); // entered + removed for finding 7
    expect(html).toContain('data-seq="1"');
  });

  it('renders a 40-transition strip inside its own scrolling container', () => {
    const many: Transition[] = Array.from({ length: 40 }, (_, i) => ({
      seq: i + 1,
      at: new Date(Date.parse('2026-09-03T10:00:00.000Z') + i * 60_000).toISOString(),
      kind: i % 2 ? 'entered' : 'removed',
      item: { kind: 'finding', seq: i + 1 },
      label: `t${i}`,
    }));
    const html = renderToStaticMarkup(<TimelineStrip status={status} transitions={many} now="2026-09-03T12:00:00.000Z" onSelect={() => undefined} />);
    expect((html.match(/role="listitem"/g) ?? []).length).toBe(40);
    expect(html).toContain('overflow-x:auto');
  });

  it('elapsedLabel and sameRef are stable helpers', () => {
    expect(elapsedLabel('2026-09-03T10:00:00.000Z', '2026-09-03T10:00:30.000Z')).toBe('just now');
    expect(elapsedLabel('2026-09-03T10:00:00.000Z', '2026-09-03T12:05:00.000Z')).toBe('2h 5m');
    expect(elapsedLabel(undefined, '2026-09-03T12:05:00.000Z')).toBe('');
    expect(sameRef({ kind: 'finding', seq: 1 }, { kind: 'finding', seq: 1 })).toBe(true);
    expect(sameRef({ kind: 'finding', seq: 1 }, { kind: 'proposal', proposalId: 'p', openedAtSeq: 1 })).toBe(false);
  });
});
