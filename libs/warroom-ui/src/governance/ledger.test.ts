// ledger.test.ts — the Context tab's reading order (spec 20260929-201526,
// FR-001, FR-004, FR-005, FR-025).
import { buildLedger, filterCounts, filterLedger, stageName, type PinLine } from './ledger';
import { view } from './fixtures';

describe('buildLedger', () => {
  const lines = buildLedger(view);

  it('is oldest first, one line per item, at its proposal time (FR-001)', () => {
    const keys = lines.filter((l) => l.kind !== 'quiet').map((l) => l.key);
    expect(keys).toEqual([
      'declared:1',
      'finding:3',
      'finding:7',
      'finding:25',
      'finding:5',
      'finding:12',
      'proposal:p-1',
      'proposal:p-0',
      'proposal:p-9',
      'finding:11',
    ]);
  });

  it('gives an item that entered, was removed and was restored exactly one line (SC-003)', () => {
    expect(lines.filter((l) => l.key === 'finding:3')).toHaveLength(1);
    // The transitions for that item (entered, removed, restored) are not lines.
    expect(lines.some((l) => l.kind === 'divider' && /rollback/i.test(l.label))).toBe(false);
  });

  it('draws a withdrawn item as a bare line with no statement, at the withdrawal time (FR-005, review finding 12)', () => {
    const w = lines.find((l) => l.key === 'finding:11');
    expect(w).toEqual(expect.objectContaining({ kind: 'withdrawn', at: '2026-09-03T10:45:00.000Z', seq: 44, by: expect.objectContaining({ displayName: 'Dana Ops' }) }));
    expect(JSON.stringify(w)).not.toContain('statement');
  });

  it('marks a quiet stretch of ten minutes or more (FR-004)', () => {
    const i = lines.findIndex((l) => l.key === 'finding:11');
    expect(lines[i - 1]).toEqual(expect.objectContaining({ kind: 'quiet', minutes: 30 }));
    // Five minutes between declared and the first item: no marker.
    expect(lines[1]).toEqual(expect.objectContaining({ key: 'finding:3' }));
  });

  it('turns stage transitions into dividers named by the stage', () => {
    const withStage = buildLedger({ ...view, transitions: [...view.transitions, { seq: 26, at: '2026-09-03T10:12:00.000Z', kind: 'stage', label: 'Stage: mitigating' }] });
    expect(withStage.find((l) => l.key === 'stage:26')).toEqual(expect.objectContaining({ kind: 'divider', label: 'Mitigating', milestone: 'stage' }));
  });

  it('places pins by their own time', () => {
    const pin: PinLine = { kind: 'pin', key: 'pinned:9', at: '2026-09-03T10:10:00.000Z', seq: 9, label: 'Dana Ops pinned a message: “look at edge-2”' };
    const withPin = buildLedger(view, [pin]).filter((l) => l.kind !== 'quiet').map((l) => l.key);
    expect(withPin.indexOf('pinned:9')).toBe(withPin.indexOf('finding:5') + 1);
  });
});

describe('stageName', () => {
  it('drops the "Stage:" prefix and capitalises', () => {
    expect(stageName('Stage: converging')).toBe('Converging');
    expect(stageName('landfall')).toBe('Landfall');
  });
});

describe('filters (FR-025)', () => {
  const lines = buildLedger(view);
  it('shows item lines only for a filter other than All', () => {
    expect(filterLedger(lines, 'waiting').map((l) => l.key)).toEqual(['finding:7', 'finding:12', 'proposal:p-1']);
    expect(filterLedger(lines, 'removed').map((l) => l.key)).toEqual(['finding:5', 'proposal:p-9']);
    expect(filterLedger(lines, 'all')).toHaveLength(lines.length);
  });
  it('counts items, never withdrawals', () => {
    expect(filterCounts(view.items)).toEqual({ all: 8, 'in-context': 3, waiting: 3, removed: 2 });
  });
});
