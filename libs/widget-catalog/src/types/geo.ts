// The world map widget type (pluggable-core US5). Entry moved verbatim from catalog.ts.
// `op` is the operation codegen's old OP_FOR table fell back to for a type it did not
// list (`getMetricStatistics`), stated explicitly here so the derived table is complete.
import { defineWidgetType } from '../plugin';

export const geoWidgetType = defineWidgetType({
  op: 'getMetricStatistics',
  entry: {
    type: 'geo',
    label: 'World map',
    purpose: 'Regions or points of presence on a world map: affected places stand out in their status color, healthy ones stay quiet, to show WHERE an incident is.',
    bestFor: ['error rate by region', 'edge locations affected', 'latency by point of presence', 'which regions are healthy', 'any value keyed by a place'],
    dataShape:
      '{ points: [{ place: "eu-west-1"|"DUB"|"Frankfurt"|"Brazil"|…, label?, lat?, lon?, value?, unit?, tone?, pulse?, detail?, peakTone? }], unit?, legend? } — coordinates are filled from the place name when omitted; only warning/serious/critical places are highlighted, peakTone draws a ring for a place that WAS affected in the window',
    example: {
      unit: '%',
      points: [
        { place: 'eu-west-1', value: 12.4, tone: 'critical', pulse: true, label: 'eu-west-1 · 12.4% 5xx' },
        { place: 'eu-central-1', value: 3.2, tone: 'warning' },
        { place: 'us-east-1', value: 0.4, tone: 'good', label: 'us-east-1 · 0.4%' },
        { place: 'ap-southeast-1', value: 0.3, tone: 'good' },
      ],
    },
    options: { window: true, maxSeries: 60, groupBy: true, queryBacked: true, dataOnly: true },
    layout: { wide: true, defaultHeight: 300 },
  },
});
