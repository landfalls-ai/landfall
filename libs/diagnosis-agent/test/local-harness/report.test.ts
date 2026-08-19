// report.test.ts — node:test unit coverage for the local investigation harness's
// report/assertion logic (feature 119, T036/T037). Pure-function tests, no live
// stack needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCheck, formatLedger, allPassed, type Check, type Run } from '../../local-harness/report';

test('makeCheck: a pass with genuineEvidence stays a pass', () => {
  const check = makeCheck({
    id: 'x',
    verdict: 'pass',
    evidence: { seq: 1 },
    shortfall: null,
    durationMs: 10,
    genuineEvidence: true,
  });
  assert.equal(check.verdict, 'pass');
  assert.equal(check.shortfall, null);
});

test('makeCheck (FR-018 anti-vacuity, T037): a pass WITHOUT genuineEvidence is downgraded to fail', () => {
  const check = makeCheck({
    id: 'x',
    verdict: 'pass',
    evidence: {},
    shortfall: null,
    durationMs: 10,
    genuineEvidence: false,
  });
  assert.equal(check.verdict, 'fail');
  assert.match(check.shortfall ?? '', /anti-vacuity/);
});

test('makeCheck: a fail with genuineEvidence:false stays a fail unchanged', () => {
  const check = makeCheck({
    id: 'x',
    verdict: 'fail',
    evidence: {},
    shortfall: 'timed out',
    durationMs: 5,
    genuineEvidence: false,
  });
  assert.equal(check.verdict, 'fail');
  assert.equal(check.shortfall, 'timed out');
});

test('formatLedger: one line per check, PASS/FAIL + shortfall suffix', () => {
  const checks: Check[] = [
    { id: 'investigation-concluded', verdict: 'pass', evidence: { seq: 1 }, shortfall: null, durationMs: 100, genuineEvidence: true },
    { id: 'chat-reply', verdict: 'fail', evidence: {}, shortfall: 'no reply', durationMs: 200, genuineEvidence: false },
  ];
  const ledger = formatLedger(checks);
  const lines = ledger.split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^investigation-concluded .*: PASS \[100ms\]$/);
  assert.match(lines[1], /^chat-reply .*: FAIL \[200ms\]\s+\(no reply\)$/);
});

test('allPassed: true only when every check passed', () => {
  const base: Omit<Check, 'verdict'> = { id: 'x', evidence: {}, shortfall: null, durationMs: 1, genuineEvidence: true };
  const allPass: Run = {
    runId: 'r1',
    orgSlug: 'o',
    incidentId: 'i',
    scenarioKey: 'k',
    startedAt: 'now',
    checks: [
      { ...base, verdict: 'pass' },
      { ...base, verdict: 'pass' },
    ],
  };
  const onefail: Run = {
    ...allPass,
    checks: [{ ...base, verdict: 'pass' }, { ...base, verdict: 'fail', shortfall: 'nope' }],
  };
  assert.equal(allPassed(allPass), true);
  assert.equal(allPassed(onefail), false);
});
