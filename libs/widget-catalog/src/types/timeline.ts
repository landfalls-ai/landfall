// The timeline widget type (pluggable-core US5). Entry moved verbatim from catalog.ts.
import { defineWidgetType } from '../plugin';

export const timelineWidgetType = defineWidgetType({
  op: 'filterLogEvents',
  entry: {
    type: 'timeline',
    label: 'Timeline',
    purpose: 'Discrete events in time order, each with a kind badge; a correlated one is highlighted.',
    bestFor: ['recent deploys and config changes', 'feature-flag flips', 'alarms as they fired', 'what changed before the incident'],
    dataShape: '{ events: [{ t: ISO-8601, label, kind?: "deploy"|"config"|"flag"|"alarm"|string, detail?, correlated?: number|boolean, tone? }] }',
    example: {
      events: [
        { t: '2026-09-04T14:32:00Z', label: 'web-edge #4127 · task def :47', kind: 'deploy', correlated: 0.94 },
        { t: '2026-09-04T14:18:00Z', label: 'checkout-v2 rollout 25% → 50%', kind: 'flag' },
      ],
    },
    options: { window: true, queryBacked: true, dataOnly: true },
    layout: { wide: false, defaultHeight: 240 },
  },
});
