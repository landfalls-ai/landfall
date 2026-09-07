// The stat tile widget type (pluggable-core US5). Entry moved verbatim from catalog.ts.
import { defineWidgetType } from '../plugin';

export const statWidgetType = defineWidgetType({
  op: 'getMetricData',
  entry: {
    type: 'stat',
    label: 'Stat tile',
    purpose: 'One current number with its direction and baseline, for a headline metric.',
    bestFor: ['current error rate', 'p99 latency now', 'healthy host count', 'requests per second', 'any single KPI'],
    dataShape:
      '{ value: number, unit?, decimals?, delta?: number, deltaLabel?, trend?: "up"|"down"|"flat", tone?: "good"|"warning"|"serious"|"critical"|"neutral", baseline?: number, baselineLabel?, spark?: number[] }',
    example: { value: 6.7, unit: '%', decimals: 1, delta: 6.4, deltaLabel: '↑ 22×', trend: 'up', tone: 'critical', baseline: 0.3, baselineLabel: 'baseline 0.3%', spark: [0.3, 0.3, 0.4, 0.3, 2.1, 5.8, 6.4, 6.7] },
    options: { window: true, queryBacked: true, dataOnly: true },
    layout: { wide: false, defaultHeight: 150 },
  },
});
