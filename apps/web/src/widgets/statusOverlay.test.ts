import { overlayFindingCount } from './statusOverlay';
import type { WidgetVM } from './types';

const status: WidgetVM = {
  id: 'w-status',
  type: 'logView',
  title: 'Investigation status',
  status: 'rendered',
  data: { lines: [{ message: 'Phase: gave up' }, { message: 'Findings so far: 0' }, { message: 'Updated 06:57Z' }] },
};

describe('overlayFindingCount (FR-004)', () => {
  it('replaces only the findings line of w-status', () => {
    const out = overlayFindingCount(status, 9);
    expect((out.data!.lines as { message: string }[]).map((l) => l.message)).toEqual([
      'Phase: gave up',
      'Findings so far: 9',
      'Updated 06:57Z',
    ]);
    expect(out).not.toBe(status);
  });
  it('leaves other widgets untouched (same reference)', () => {
    const other = { ...status, id: 'w-remediation' };
    expect(overlayFindingCount(other, 9)).toBe(other);
  });
});
