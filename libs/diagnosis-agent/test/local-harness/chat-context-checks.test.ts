// chat-context-checks.test.ts — specs/20260921-101054-war-room-chat-context (T025):
// node:test coverage for the pure timeline logic behind the `run-progress-row` and
// `no-percentage-rendered` harness checks. No live stack needed; the fetch-backed
// wrappers in checks/*.ts are exercised by the harness itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closedRuns, firstStepInsideRun } from '../../local-harness/checks/run-progress';
import { findPercentageViolation } from '../../local-harness/checks/no-percentage';

const ev = (seq: number, type: string, payload: Record<string, unknown> = {}) => ({ seq, type, payload });

test('run-progress: a step strictly between a run start and its own terminal row is the evidence', () => {
  const timeline = [
    ev(1, 'incident.opened'),
    ev(2, 'agent.step', { text: 'too early', runSeq: 0 }),
    ev(3, 'agent.run.started', { model: 'm' }),
    ev(4, 'agent.step', { text: 'Querying cloudwatch getMetricData for x', runSeq: 3 }),
    ev(5, 'agent.query', { resource: 'x' }),
    ev(6, 'agent.run.concluded'),
    ev(7, 'agent.step', { text: 'too late', runSeq: 3 }),
  ];
  assert.deepEqual(closedRuns(timeline), [{ startSeq: 3, endSeq: 6 }]);
  assert.equal(firstStepInsideRun(timeline)?.seq, 4);
});

test('run-progress: a step in an unfinished run, or with empty text, is not evidence', () => {
  const unfinished = [ev(1, 'agent.run.started'), ev(2, 'agent.step', { text: 'x' })];
  assert.deepEqual(closedRuns(unfinished), []);
  assert.equal(firstStepInsideRun(unfinished), undefined);

  const blank = [ev(1, 'agent.run.started'), ev(2, 'agent.step', { text: '   ' }), ev(3, 'agent.run.gaveup')];
  assert.equal(firstStepInsideRun(blank), undefined);
});

test('run-progress: a second run folds on its own start/end, and gaveup closes a run too', () => {
  const timeline = [
    ev(1, 'agent.run.started'),
    ev(2, 'agent.run.gaveup'),
    ev(3, 'agent.run.started'),
    ev(4, 'agent.step', { text: 'Searching org memory for y' }),
    ev(5, 'agent.run.concluded'),
  ];
  assert.deepEqual(closedRuns(timeline), [{ startSeq: 1, endSeq: 2 }, { startSeq: 3, endSeq: 5 }]);
  assert.equal(firstStepInsideRun(timeline)?.seq, 4);
});

test('no-percentage: a 0..1 numeric confidence with no percent label or phrase is clean', () => {
  const timeline = [
    ev(1, 'agent.hypothesis.raised', { statement: 'pool leak', confidence: 0.8, evidence: [] }),
    ev(2, 'agent.finding', { text: 'errors climbed 40% over baseline', resource: 'x' }),
    ev(3, 'agent.message', { text: 'I am fairly confident it is the pool.' }),
  ];
  assert.equal(findPercentageViolation(timeline), undefined);
});

test('no-percentage: an out-of-range or non-numeric confidence violates the wire contract', () => {
  assert.match(findPercentageViolation([ev(1, 'agent.hypothesis.raised', { statement: 's', confidence: 80 })])?.reason ?? '', /not a number in \[0,1\]/);
  assert.match(findPercentageViolation([ev(1, 'agent.hypothesis.raised', { statement: 's', confidence: '0.8' })])?.reason ?? '', /not a number in \[0,1\]/);
});

test('no-percentage: a pre-rendered confidenceLabel with % or a "confidence NN%" phrase is a violation', () => {
  const label = findPercentageViolation([ev(4, 'agent.hypothesis.raised', { statement: 's', confidence: 0.8, confidenceLabel: '80%' })]);
  assert.equal(label?.seq, 4);
  assert.match(label?.reason ?? '', /confidenceLabel/);

  const phrase = findPercentageViolation([ev(5, 'agent.message', { text: 'Root cause: pool leak (confidence: 80%)' })]);
  assert.equal(phrase?.seq, 5);
  assert.match(phrase?.reason ?? '', /percentage/);

  const reversed = findPercentageViolation([ev(6, 'agent.hypothesis.raised', { statement: 'I am 75 % confident it is DNS', confidence: 0.75 })]);
  assert.equal(reversed?.seq, 6);
});
