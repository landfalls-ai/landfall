/**
 * Canned incident telemetry, exposed as an in-process MCP tool.
 *
 * Two reasons it is canned rather than wired to a real signal source:
 * the spike must run unattended with no cloud credential, and a tool whose
 * answers are fixed makes "did the room event steer the next turn?" answerable
 * -- the model cannot discover the rollback from telemetry, so if it mentions
 * the rollback, it got there from the room.
 *
 * The series deliberately does NOT explain itself: 5xx rises with no matching
 * deploy marker, latency and CPU flat. The explanation only exists in the room.
 */

import { z } from 'zod';
import { tool } from '@anthropic-ai/claude-agent-sdk';

const SERIES = {
  'checkout.5xx_rate': [
    ['14:00', 0.2], ['14:05', 0.2], ['14:10', 0.3], ['14:13', 4.1],
    ['14:15', 11.8], ['14:20', 24.6], ['14:25', 31.2], ['14:30', 33.0],
  ],
  'checkout.p99_latency_ms': [
    ['14:00', 310], ['14:05', 305], ['14:10', 318], ['14:13', 322],
    ['14:15', 330], ['14:20', 327], ['14:25', 335], ['14:30', 331],
  ],
  'checkout.cpu_pct': [
    ['14:00', 41], ['14:05', 43], ['14:10', 40], ['14:13', 42],
    ['14:15', 44], ['14:20', 41], ['14:25', 43], ['14:30', 42],
  ],
  'checkout.request_rate': [
    ['14:00', 1420], ['14:05', 1455], ['14:10', 1398], ['14:13', 1441],
    ['14:15', 1402], ['14:20', 1387], ['14:25', 1410], ['14:30', 1395],
  ],
};

export const telemetryTool = tool(
  'query_metrics',
  'Query incident telemetry for the checkout service. Returns a time series ' +
    'of samples for one metric between 14:00 and 14:30 UTC.',
  {
    metric: z
      .enum([
        'checkout.5xx_rate',
        'checkout.p99_latency_ms',
        'checkout.cpu_pct',
        'checkout.request_rate',
      ])
      .describe('Which metric to fetch.'),
  },
  async ({ metric }) => {
    const series = SERIES[metric];
    const body = series
      .map(([at, value]) => `  ${at} UTC  ${value}`)
      .join('\n');
    return {
      content: [
        {
          type: 'text',
          text: `${metric} (14:00-14:30 UTC)\n${body}`,
        },
      ],
    };
  },
);
