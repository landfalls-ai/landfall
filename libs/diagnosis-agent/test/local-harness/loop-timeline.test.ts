// loop-timeline.test.ts — the timings the incident loop reads out of ONE timeline
// read, and the bounded wait it uses to let Beacon finish. Hand-built events;
// no stack, no clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseOutcome, hasBeaconRun, isBeaconDone, lastStatus, roomOpenedAt, timelineTimings, waitForEvent, type LoopEvent } from '../../local-harness/loop/timeline';

const T0 = Date.parse('2026-10-19T10:00:00.000Z');
const at = (sec: number): string => new Date(T0 + sec * 1000).toISOString();
const ev = (seq: number, type: string, sec: number, payload: Record<string, unknown> = {}): LoopEvent => ({ seq, type, occurredAt: at(sec), payload });

test('timelineTimings: room open to first step, first widget and conclusion', () => {
  const events = [
    ev(0, 'incident.opened', 0),
    ev(1, 'agent.run.started', 3),
    ev(2, 'agent.step', 12),
    ev(3, 'agent.widget.requested', 40),
    ev(4, 'agent.widget.executed', 55),
    ev(5, 'agent.step', 60),
    ev(6, 'agent.run.concluded', 300),
  ];
  const t = timelineTimings(events);
  assert.equal(t.roomOpenToFirstStepMs, 12_000);
  assert.equal(t.roomOpenToFirstWidgetMs, 40_000);
  assert.equal(t.roomOpenToConcludedMs, 300_000);
  assert.equal(t.runStartedToConcludedMs, 297_000, "Beacon's own run, from agent.run.started");
});

test('timelineTimings: a thing that never happened is null, not zero', () => {
  const t = timelineTimings([ev(0, 'incident.opened', 0), ev(1, 'chat.message', 5)]);
  assert.deepEqual(t, {
    roomOpenToFirstStepMs: null,
    roomOpenToFirstWidgetMs: null,
    roomOpenToConcludedMs: null,
    runStartedToConcludedMs: null,
    stagedToAdmittedMs: null,
    resolveToPostmortemMs: null,
  });
  assert.equal(timelineTimings([]).roomOpenToFirstStepMs, null);
});

test('timelineTimings: a plain widget.* event counts as a widget event', () => {
  const t = timelineTimings([ev(0, 'incident.opened', 0), ev(1, 'widget.pinned', 7)]);
  assert.equal(t.roomOpenToFirstWidgetMs, 7000);
});

test('timelineTimings: staged to admitted follows claimSeq back to the FIRST staged claim', () => {
  const events = [
    ev(0, 'incident.opened', 0),
    ev(4, 'claim.staged', 10),
    ev(5, 'claim.staged', 11),
    ev(6, 'claim.admitted', 12.5, { claimSeq: 5 }),
    ev(7, 'claim.admitted', 20, { claimSeq: 4 }),
  ];
  assert.equal(timelineTimings(events).stagedToAdmittedMs, 10_000, 'claim 4 staged at 10 s, admitted at 20 s');
});

test('timelineTimings: a first staged claim that was never admitted gives null even if another was', () => {
  const events = [ev(0, 'incident.opened', 0), ev(4, 'claim.staged', 10), ev(5, 'claim.staged', 11), ev(6, 'claim.admitted', 12, { claimSeq: 5 })];
  assert.equal(timelineTimings(events).stagedToAdmittedMs, null);
});

test('timelineTimings: resolve to the first postmortem event AFTER the resolve', () => {
  const events = [
    ev(0, 'incident.opened', 0),
    ev(1, 'postmortem.viewed', 5),
    ev(2, 'status.changed', 100, { status: 'resolved' }),
    ev(3, 'postmortem.published', 130),
  ];
  assert.equal(timelineTimings(events).resolveToPostmortemMs, 30_000);
  assert.equal(timelineTimings(events.slice(0, 3)).resolveToPostmortemMs, null, 'no postmortem after the resolve yet');
  assert.equal(timelineTimings([ev(0, 'incident.opened', 0), ev(1, 'status.changed', 9, { status: 'archived' }), ev(2, 'postmortem.published', 12)]).resolveToPostmortemMs, null, 'an archive is not a resolve');
});

test('roomOpenedAt falls back to the earliest stamped event, and events without a time are skipped', () => {
  assert.equal(roomOpenedAt([{ seq: 3, type: 'chat.message', occurredAt: at(9) }, { seq: 1, type: 'agent.step', occurredAt: at(4) }, { seq: 2, type: 'x' }]), T0 + 4000);
  assert.equal(roomOpenedAt([]), null);
  // The API's field is occurredAt; `at` and `timestamp` degrade gracefully.
  assert.equal(roomOpenedAt([{ type: 'incident.opened', at: at(2) }]), T0 + 2000);
});

test('lastStatus: the last status.changed wins, lower-cased; null if none', () => {
  assert.equal(lastStatus([ev(0, 'incident.opened', 0)]), null);
  assert.equal(lastStatus([ev(1, 'status.changed', 1, { status: 'Resolved' }), ev(2, 'status.changed', 2, { status: 'archived' })]), 'archived');
  assert.equal(lastStatus([ev(1, 'status.changed', 1, { status: 'resolved' }), ev(2, 'chat.message', 2)]), 'resolved');
});

test('isBeaconDone: concluded and gave up both end the wait', () => {
  assert.equal(isBeaconDone(ev(1, 'agent.run.concluded', 1)), true);
  assert.equal(isBeaconDone(ev(1, 'agent.run.gaveup', 1)), true);
  assert.equal(isBeaconDone(ev(1, 'agent.run.started', 1)), false);
});

test('waitForEvent: returns the event as soon as a read has it, retrying a read that throws', async () => {
  let clock = 0;
  const reads: Array<LoopEvent[] | Error> = [[ev(0, 'incident.opened', 0)], new Error('500'), [ev(0, 'incident.opened', 0), ev(1, 'agent.run.concluded', 9)]];
  let i = 0;
  const hit = await waitForEvent(
    async () => {
      const r = reads[Math.min(i++, reads.length - 1)];
      if (r instanceof Error) throw r;
      return r;
    },
    isBeaconDone,
    { timeoutMs: 60_000, intervalMs: 10_000, now: () => clock, sleep: async (ms) => void (clock += ms) },
  );
  assert.equal(hit?.type, 'agent.run.concluded');
  assert.equal(i, 3);
  assert.equal(clock, 20_000, 'slept twice');
});

test('waitForEvent: gives up with null once the budget cannot fit another interval', async () => {
  let clock = 0;
  let reads = 0;
  const hit = await waitForEvent(
    async () => {
      reads += 1;
      return [ev(0, 'incident.opened', 0)];
    },
    isBeaconDone,
    { timeoutMs: 25_000, intervalMs: 10_000, now: () => clock, sleep: async (ms) => void (clock += ms) },
  );
  assert.equal(hit, null);
  assert.equal(reads, 3, 'reads at 0, 10 and 20 s; a fourth would land past the deadline');
  assert.ok(clock <= 25_000);
});

test('waitForEvent: shouldStop ends the wait between reads, long before the budget is spent', async () => {
  let clock = 0;
  let stop = false;
  let reads = 0;
  const hit = await waitForEvent(
    async () => {
      reads += 1;
      if (reads === 2) stop = true;
      return [ev(0, 'incident.opened', 0)];
    },
    isBeaconDone,
    { timeoutMs: 600_000, intervalMs: 10_000, now: () => clock, sleep: async (ms) => void (clock += ms), shouldStop: () => stop },
  );
  assert.equal(hit, null);
  assert.equal(reads, 2, 'no third read once the flag is up');
  assert.equal(clock, 10_000, 'the sleep after the second read was skipped');
});

test('waitForEvent: an interrupt during the sleep between two reads is seen within a slice, not after the whole interval', async () => {
  let clock = 0;
  let naps = 0;
  const hit = await waitForEvent(async () => [], isBeaconDone, {
    timeoutMs: 600_000,
    intervalMs: 10_000,
    now: () => clock,
    sleep: async (ms) => {
      naps += 1;
      clock += ms;
    },
    shouldStop: () => naps >= 3,
  });
  assert.equal(hit, null);
  assert.equal(clock, 1_500, 'three half-second naps, then out');
});

test('diagnoseOutcome: 201 and 202 start a run, 409 means one is going, anything else was refused', () => {
  assert.equal(diagnoseOutcome(202), 'started');
  assert.equal(diagnoseOutcome(201), 'started');
  assert.equal(diagnoseOutcome(409), 'already-running');
  for (const status of [400, 401, 403, 404, 500]) assert.equal(diagnoseOutcome(status), 'refused');
});

test('hasBeaconRun: any run event on the room means a second diagnose would be a second run', () => {
  assert.equal(hasBeaconRun([ev(0, 'incident.opened', 0)]), false);
  assert.equal(hasBeaconRun([ev(0, 'incident.opened', 0), ev(1, 'agent.run.started', 2)]), true);
  assert.equal(hasBeaconRun([ev(0, 'incident.opened', 0), ev(1, 'agent.run.concluded', 2)]), true);
});
