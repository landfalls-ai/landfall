// The log view widget type (pluggable-core US5). Entry moved verbatim from catalog.ts.
import { defineWidgetType } from '../plugin';

export const logViewWidgetType = defineWidgetType({
  op: 'filterLogEvents',
  entry: {
    type: 'logView',
    label: 'Log view',
    purpose: 'Raw log lines in the window, colored by level, with timestamps.',
    bestFor: ['origin error lines', 'the first errors after a deploy', 'a filtered stream from one service'],
    dataShape: '{ lines: [{ t?: ISO-8601, level?: "error"|"warn"|"info"|"debug", message, fields? }], truncated?: boolean }',
    example: {
      lines: [
        { t: '2026-09-04T14:33:02Z', level: 'error', message: 'CloudFront origin 502 Bad Gateway path=/api/checkout edge=eu-west-1' },
        { t: '2026-09-04T14:33:05Z', level: 'warn', message: 'target i-0a1 draining (2/6 healthy)' },
      ],
    },
    options: { window: true, queryBacked: true, dataOnly: true },
    layout: { wide: false, defaultHeight: 240 },
  },
});
