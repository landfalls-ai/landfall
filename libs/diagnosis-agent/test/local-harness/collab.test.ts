// collab.test.ts — node:test coverage for the collaboration harness's pure parts:
// the marker generator (must never trip the CLI's deterministic classifier) and
// the telemetry summaries (what the report prints must be computed correctly).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { marker } from '../../local-harness/collab/plays';
import { summarizeCalls, summarizeDeliveries, formatTelemetry, buildTelemetry } from '../../local-harness/collab/telemetry';
import type { DeliveryRecord } from '../../local-harness/collab/types';

// Mirrors external/landfall-cli/internal/bridge/classify.go's finding markers:
// a note marker containing any of these would be filed as a FINDING and gated.
const FINDING_MARKERS = [
  'error', 'fail', 'timeout', 'timed out', 'latency', 'spike', '5xx', '4xx', '50', 'regress', 'leak', 'deadlock',
  'throttl', 'exception', 'panic', 'crash', 'restart', 'rollback', 'degraded', 'exhausted', 'saturat', 'retry',
  'retries', 'unreachable', 'refused', 'correlat', 'started at', 'since ', 'began ', 'caused',
];

test('marker: letters only, prefixed, unique', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i += 1) {
    const m = marker('note');
    assert.match(m, /^note[a-z]{12}$/);
    seen.add(m);
  }
  assert.equal(seen.size, 200);
});

test('marker: a note built from it never contains a finding marker', () => {
  for (let i = 0; i < 200; i += 1) {
    const text = `${marker('note')} shared with the room as a plain note`.toLowerCase();
    for (const fm of FINDING_MARKERS) assert.equal(text.includes(fm), false, `"${text}" contains "${fm}"`);
  }
});

test('summarizeCalls: totals and per-tool breakdown', () => {
  const usage = summarizeCalls('alice-1', 'alice', [
    { tool: 'get_brief', startedAt: 0, durationMs: 10, requestBytes: 50, responseBytes: 1000, ok: true },
    { tool: 'read_timeline', startedAt: 0, durationMs: 10, requestBytes: 60, responseBytes: 4000, ok: true },
    { tool: 'read_timeline', startedAt: 0, durationMs: 10, requestBytes: 60, responseBytes: 5000, ok: false },
  ]);
  assert.equal(usage.calls, 3);
  assert.equal(usage.requestBytes, 170);
  assert.equal(usage.responseBytes, 10_000);
  assert.deepEqual(usage.byTool['read_timeline'], { calls: 2, responseBytes: 9000 });
  assert.deepEqual(usage.byTool['get_brief'], { calls: 1, responseBytes: 1000 });
});

function delivery(overrides: Partial<DeliveryRecord>): DeliveryRecord {
  return {
    play: 'note-broadcast',
    publisher: 'alice-1',
    observer: 'bob-1',
    publishedAt: 1000,
    visibleAt: 3000,
    latencyMs: 2000,
    polls: 2,
    tool: 'read_timeline',
    ...overrides,
  };
}

test('summarizeDeliveries: groups by play+publisher, counts misses, min/median/max', () => {
  const rows = [
    delivery({ observer: 'bob-1', latencyMs: 1000, polls: 1 }),
    delivery({ observer: 'carol-1', latencyMs: 3000, polls: 3 }),
    delivery({ observer: 'dave-1', visibleAt: null, latencyMs: null, polls: 40 }),
    delivery({ play: 'finding-admin', observer: 'bob-1', latencyMs: 500, polls: 1 }),
  ];
  const summary = summarizeDeliveries(rows);
  assert.equal(summary.length, 2);
  const note = summary.find((s) => s.play === 'note-broadcast')!;
  assert.equal(note.observers, 3);
  assert.equal(note.delivered, 2);
  assert.deepEqual(note.latencyMs, { min: 1000, median: 2000, max: 3000 });
  assert.deepEqual(note.polls, { min: 1, median: 2, max: 3 });
  const finding = summary.find((s) => s.play === 'finding-admin')!;
  assert.deepEqual(finding.latencyMs, { min: 500, median: 500, max: 500 });
});

test('summarizeDeliveries: a play nobody saw reports null stats, not zeros', () => {
  const summary = summarizeDeliveries([delivery({ visibleAt: null, latencyMs: null, polls: 40 })]);
  assert.equal(summary[0].delivered, 0);
  assert.equal(summary[0].latencyMs, null);
  assert.equal(summary[0].polls, null);
});

test('formatTelemetry: renders one line per agent and per delivery group', () => {
  const telemetry = buildTelemetry([], [delivery({}), delivery({ play: 'artifact-handoff' })]);
  const text = formatTelemetry(telemetry);
  assert.match(text, /note-broadcast\s+from alice-1\s+1\/1 seen/);
  assert.match(text, /artifact-handoff\s+from alice-1\s+1\/1 seen/);
});
