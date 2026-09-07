// The time-series widget type (pluggable-core US5). Entry moved verbatim from catalog.ts.
import { defineWidgetType } from '../plugin';

export const chartWidgetType = defineWidgetType({
  op: 'getMetricData',
  entry: {
    type: 'chart',
    label: 'Time series',
    purpose: 'One or more metrics over time on a shared clock axis, with optional thresholds and deploy markers.',
    bestFor: ['error rate over the incident', 'latency trend', 'traffic volume', 'one metric split by region, zone or service', 'comparing a metric before and after a change'],
    dataShape:
      '{ series: [{ label, unit?, decimals?, points: [{ t: ISO-8601, v: number }] }] (max 8), yAxis?: { min?, max?, unit?, label? }, thresholds?: [{ value, label?, tone? }], markers?: [{ t: ISO-8601, label, kind? }] }',
    example: {
      series: [
        { label: 'eu-west-1', unit: '%', points: [{ t: '2026-09-04T14:00:00Z', v: 0.3 }, { t: '2026-09-04T14:15:00Z', v: 0.3 }, { t: '2026-09-04T14:30:00Z', v: 0.4 }, { t: '2026-09-04T14:35:00Z', v: 9.8 }, { t: '2026-09-04T14:45:00Z', v: 12.4 }] },
        { label: 'us-east-1', unit: '%', points: [{ t: '2026-09-04T14:00:00Z', v: 0.3 }, { t: '2026-09-04T14:15:00Z', v: 0.3 }, { t: '2026-09-04T14:30:00Z', v: 0.4 }, { t: '2026-09-04T14:35:00Z', v: 0.4 }, { t: '2026-09-04T14:45:00Z', v: 0.4 }] },
      ],
      thresholds: [{ value: 5, label: 'alert · 5%', tone: 'warning' }],
      markers: [{ t: '2026-09-04T14:32:00Z', label: 'deploy #4127', kind: 'deploy' }],
    },
    options: { window: true, maxSeries: 8, groupBy: true, queryBacked: true, dataOnly: true },
    layout: { wide: true, defaultHeight: 300 },
  },
});
