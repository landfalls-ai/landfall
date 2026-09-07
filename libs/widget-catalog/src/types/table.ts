// The table widget type (pluggable-core US5). Entry moved verbatim from catalog.ts.
import { defineWidgetType } from '../plugin';

export const tableWidgetType = defineWidgetType({
  op: 'getMetricData',
  entry: {
    type: 'table',
    label: 'Table',
    purpose: 'Ranked rows with typed columns: status codes as pills, shares as bars, numbers aligned.',
    bestFor: ['top error URLs', 'slowest endpoints', 'hosts by error count', 'targets and their health', 'anything ranked'],
    dataShape:
      '{ columns: [{ key, label, type: "string"|"number"|"time"|"status"|"share" }], rows: [{ [key]: string | number | { v, tone? } }], highlightKey? }',
    example: {
      columns: [
        { key: 'path', label: 'Path', type: 'string' },
        { key: 'code', label: 'Code', type: 'status' },
        { key: 'count', label: 'Count 5m', type: 'number' },
        { key: 'share', label: 'Share', type: 'share' },
      ],
      rows: [
        { path: '/api/checkout/session', code: 502, count: 4812, share: 18.2 },
        { path: '/api/cart', code: 502, count: 3109, share: 14.7 },
      ],
    },
    options: { window: true, queryBacked: true, dataOnly: true },
    layout: { wide: false, defaultHeight: 260 },
  },
});
