import { isQuarantinedWidget } from './WidgetCard';
import type { WidgetVM } from './types';

const baseWidget: WidgetVM = {
  id: 'w-status',
  type: 'logView',
  title: 'Investigation status',
  status: 'rendered',
  data: null,
};

describe('isQuarantinedWidget (#1033)', () => {
  it('is quarantined when a sourceSeq is in the quarantined set', () => {
    const widget = { ...baseWidget, sourceSeqs: [23] };
    expect(isQuarantinedWidget(widget, new Set([23]))).toBe(true);
  });

  it('is NOT quarantined when no sourceSeq is in the quarantined set', () => {
    const widget = { ...baseWidget, sourceSeqs: [23] };
    expect(isQuarantinedWidget(widget, new Set([99]))).toBe(false);
  });

  it('is NOT quarantined when the widget carries no sourceSeqs at all', () => {
    expect(isQuarantinedWidget(baseWidget, new Set([23]))).toBe(false);
  });

  it('is NOT quarantined when quarantinedSeqs is undefined', () => {
    const widget = { ...baseWidget, sourceSeqs: [23] };
    expect(isQuarantinedWidget(widget, undefined)).toBe(false);
  });

  it('matches on ANY of multiple sourceSeqs (w-remediation cites both finding + hypothesis)', () => {
    const widget = { ...baseWidget, sourceSeqs: [10, 23] };
    expect(isQuarantinedWidget(widget, new Set([23]))).toBe(true);
  });
});
