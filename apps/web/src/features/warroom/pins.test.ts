import { pinnedWidgetSeqs } from './pins';

describe('pinnedWidgetSeqs (FR-014)', () => {
  const pin = (sourceSeq: number) => ({ type: 'widget.pinned', payload: { sourceSeq } });
  const unpin = (sourceSeq: number) => ({ type: 'widget.unpinned', payload: { sourceSeq } });
  it('last event per source wins', () => {
    expect([...pinnedWidgetSeqs([pin(10), pin(12), unpin(10)])]).toEqual([12]);
    expect([...pinnedWidgetSeqs([pin(10), unpin(10), pin(10)])]).toEqual([10]);
  });
  it('ignores malformed and unrelated events', () => {
    expect(pinnedWidgetSeqs([{ type: 'widget.pinned', payload: { sourceSeq: 'x' } }, { type: 'chat.message' }]).size).toBe(0);
  });
});
