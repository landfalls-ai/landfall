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

// ---- specs/20260921-101054-war-room-chat-context (T036): the room-talk plays ----
import {
  DIRECTED_QUESTION,
  findReaction,
  isPlainRoomTalk,
  repliesInRange,
  roomTalkLines,
} from '../../local-harness/collab/plays';

test('isPlainRoomTalk: mirrors the reaction policy — mentions, a leading Beacon, a ?, or a question opener are not plain', () => {
  assert.equal(isPlainRoomTalk('I am looking at the cache tier now'), true);
  assert.equal(isPlainRoomTalk('same here, origin latency went up'), true);
  assert.equal(isPlainRoomTalk('@agent what changed'), false);
  assert.equal(isPlainRoomTalk('Beacon, look at this'), false);
  assert.equal(isPlainRoomTalk('beacon'), false);
  assert.equal(isPlainRoomTalk('did the deploy go out?'), false);
  assert.equal(isPlainRoomTalk('what is the hit ratio'), false);
  assert.equal(isPlainRoomTalk('status is fine'), false);
  assert.equal(isPlainRoomTalk('Update the board please'), false);
  assert.equal(isPlainRoomTalk(''), false);
});

test('roomTalkLines: four lines, each carrying the marker, each plain room talk', () => {
  for (let i = 0; i < 50; i += 1) {
    const m = marker('talk');
    const lines = roomTalkLines(m);
    assert.equal(lines.length, 4);
    for (const line of lines) {
      assert.ok(line.includes(m), `"${line}" lacks the marker`);
      assert.equal(isPlainRoomTalk(line), true, `"${line}" is not plain room talk`);
    }
  }
});

test('DIRECTED_QUESTION: the mention that must earn exactly one turn is not plain room talk', () => {
  assert.equal(isPlainRoomTalk(DIRECTED_QUESTION), false);
  assert.ok(DIRECTED_QUESTION.startsWith('@agent '));
});

test('repliesInRange: only agent.message rows whose inReplyToSeq falls in the range', () => {
  const events = [
    { seq: 10, type: 'chat.message', payload: { text: 'a' } },
    { seq: 11, type: 'chat.message', payload: { text: 'b' } },
    { seq: 12, type: 'agent.message', payload: { text: 'reply to 11', inReplyToSeq: 11 } },
    { seq: 13, type: 'agent.message', payload: { text: 'reply to 3', inReplyToSeq: 3 } },
    { seq: 14, type: 'agent.message', payload: { text: 'unsolicited' } },
    { seq: 15, type: 'agent.step', payload: { text: 'step', inReplyToSeq: 10 } },
  ];
  assert.deepEqual(repliesInRange(events, 10, 11).map((e) => e.seq), [12]);
  assert.deepEqual(repliesInRange(events, 12, 20), []);
  assert.deepEqual(repliesInRange(events, 3, 3).map((e) => e.seq), [13]);
});

test('findReaction: matches on type, targetSeq and kind', () => {
  const events = [
    { seq: 20, type: 'chat.message', payload: { text: 'x' } },
    { seq: 21, type: 'chat.reaction', payload: { targetSeq: 20, kind: 'on_it' } },
    { seq: 22, type: 'chat.reaction', payload: { targetSeq: 20, kind: 'confirmed' } },
    { seq: 23, type: 'chat.reaction', payload: { targetSeq: 19, kind: 'confirmed' } },
  ];
  assert.equal(findReaction(events, 20, 'confirmed')?.seq, 22);
  assert.equal(findReaction(events, 20, 'pin'), undefined);
  assert.equal(findReaction(events, 18, 'confirmed'), undefined);
});
