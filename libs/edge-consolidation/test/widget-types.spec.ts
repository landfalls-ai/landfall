// Feature 20260904-130050: edge agents may share every data-only catalog type, and
// never a code finding (that type is produced only by the finding path — a real
// finding seq and a server-built permalink; senior review of PR #2180).
import { EDGE_WIDGET_TYPES, isEdgeWidgetType } from '../src';

describe('EDGE_WIDGET_TYPES', () => {
  it('covers the legacy four plus timeline and geo, and excludes codeFinding', () => {
    expect(EDGE_WIDGET_TYPES).toEqual(expect.arrayContaining(['stat', 'chart', 'table', 'logView', 'timeline', 'geo']));
    expect(EDGE_WIDGET_TYPES).not.toContain('codeFinding');
    expect(isEdgeWidgetType('codeFinding')).toBe(false);
    expect(isEdgeWidgetType('geo')).toBe(true);
  });
});
