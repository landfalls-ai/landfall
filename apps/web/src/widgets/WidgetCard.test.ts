import { isQuarantinedWidget, widgetSource } from './WidgetCard';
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

describe('widgetSource (#1045)', () => {
  it('reads the flat provenance shape diagnosis.service.ts actually stamps', () => {
    const widget = { ...baseWidget, provenance: { source: 'cloudwatch', operation: 'getMetricStatistics' } };
    expect(widgetSource(widget)).toBe('cloudwatch');
  });

  it('is undefined when provenance has no source field', () => {
    const widget = { ...baseWidget, provenance: { moduleId: 'm1' } };
    expect(widgetSource(widget)).toBeUndefined();
  });

  it('is undefined when there is no provenance at all', () => {
    expect(widgetSource(baseWidget)).toBeUndefined();
  });

  it('is undefined when source is present but not a string (defensive)', () => {
    const widget = { ...baseWidget, provenance: { source: 42 } };
    expect(widgetSource(widget)).toBeUndefined();
  });
});
