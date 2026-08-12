// Feature 20260812-010632 (US3, T034a) — incident #27's canvas badged a
// rendered widget with no live-refresh subscription "signed ✓ · live" for
// 28+ minutes while its data sat frozen. This is the regression test for
// the fix: a widget's "live" claim must track whether it actually HAS an
// active subscription (moduleId), not merely whether it rendered.
import { renderToStaticMarkup } from 'react-dom/server';
import { WidgetCard } from './WidgetCard';
import type { WidgetVM } from './types';

const base: WidgetVM = {
  id: 'w-status',
  type: 'logView',
  title: 'Investigation status',
  status: 'rendered',
  data: { lines: ['Phase: awaiting approval'] },
};

describe('WidgetCard — status badge honesty (FR-011)', () => {
  it('does NOT claim "live" for a rendered widget with no moduleId (incident #27\'s exact shape)', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={{ ...base }} />);
    expect(html).not.toContain('signed ✓ · live');
    expect(html).toContain('rendered · not live');
  });

  it('DOES claim "live" for a rendered widget carrying a moduleId (the real live-refresh path)', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={{ ...base, moduleId: 'mod-123' }} />);
    expect(html).toContain('signed ✓ · live');
    expect(html).not.toContain('not live');
  });

  it('a quarantined widget still shows "flagged wrong" regardless of moduleId (existing #1033 behavior unmodified)', () => {
    const html = renderToStaticMarkup(
      <WidgetCard widget={{ ...base, sourceSeqs: [8] }} quarantinedSeqs={new Set([8])} />,
    );
    expect(html).toContain('flagged wrong');
    expect(html).not.toContain('not live');
  });

  it('a stale widget still shows "stale · last good" regardless of moduleId (existing behavior unmodified)', () => {
    const html = renderToStaticMarkup(<WidgetCard widget={{ ...base, stale: true }} />);
    expect(html).toContain('stale · last good');
  });
});
