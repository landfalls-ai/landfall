// loop-options.test.ts — the incident loop's flags, the plan of one iteration,
// the child-process plumbing that needs no child (line scanning, the command
// read from project.json) and the shapes it reads back from the other harnesses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LineScanner, ROOM_LINE, harnessCommand, limitRefusal } from '../../local-harness/loop/child';
import { bearsModel, defaultBeaconTimeoutMs, endModeFor, parseOptions, planIteration } from '../../local-harness/loop/options';
import { checksFromRun, deliveriesFromTelemetry, partsFromTerminalLedger } from '../../local-harness/loop/reports';

// ── flags ───────────────────────────────────────────────────────────────────

test('parseOptions: the defaults are one T0 iteration that resolves its room', () => {
  const o = parseOptions([]);
  assert.deepEqual(o.tiers, ['t0']);
  assert.equal(o.iterations, 1);
  assert.equal(o.org, 'loop-smoke');
  assert.equal(o.resolveEvery, 1);
  assert.equal(o.stopOn, 'never');
  assert.equal(o.keepLastRoom, false);
  assert.equal(o.personas, undefined);
  assert.equal(o.observeTimeoutMs, undefined);
});

test('defaultBeaconTimeoutMs: Beacon\'s own run budget plus a minute; 600000 when the shell does not say', () => {
  assert.equal(defaultBeaconTimeoutMs({}), 660_000);
  assert.equal(defaultBeaconTimeoutMs({ DIAGNOSIS_RUN_TIMEOUT_MS: '900000' }), 960_000);
  assert.equal(defaultBeaconTimeoutMs({ DIAGNOSIS_RUN_TIMEOUT_MS: 'soon' }), 660_000);
  assert.equal(parseOptions(['--beacon-timeout=0']).beaconTimeoutMs, 0);
});

test('parseOptions: both --flag=value and --flag value, comma lists de-duplicated', () => {
  const o = parseOptions(['--tiers=t0,t1,t0', '--scenarios', 'cache-stampede,cache-stampede', '--iterations', '5', '--org=loop-smoke', '--resolve-every=0', '--stop-on=fail', '--keep-last-room', '--observe-timeout=1']);
  assert.deepEqual(o.tiers, ['t0', 't1']);
  assert.deepEqual(o.scenarios, ['cache-stampede']);
  assert.equal(o.iterations, 5);
  assert.equal(o.resolveEvery, 0);
  assert.equal(o.stopOn, 'fail');
  assert.equal(o.keepLastRoom, true);
  assert.equal(o.observeTimeoutMs, 1);
});

test('parseOptions: a typo fails at once with the valid values named', () => {
  assert.throws(() => parseOptions(['--iteration=3']), /unknown flag --iteration/);
  assert.throws(() => parseOptions(['--tiers=t3']), /unknown tier "t3".*never looped/);
  assert.throws(() => parseOptions(['--tiers=t9']), /valid tiers: t0, t1, t2, t4/);
  assert.throws(() => parseOptions(['--iterations=0']), /--iterations must be an integer of at least 1/);
  assert.throws(() => parseOptions(['--resolve-every=-1']), /--resolve-every/);
  assert.throws(() => parseOptions(['--stop-on=sometimes']), /--stop-on must be fail or never/);
  assert.throws(() => parseOptions(['--org=Bad Slug']), /lowercase slug/);
  assert.throws(() => parseOptions(['--iterations']), /needs a value/);
  assert.throws(() => parseOptions(['t0']), /unexpected argument/);
});

test('parseOptions: a model tier is never started on a default scenario', () => {
  assert.throws(() => parseOptions(['--tiers=t1']), /t1 and t2 need --scenarios/);
  assert.throws(() => parseOptions(['--tiers=t2']), /t1 and t2 need --scenarios/);
  assert.throws(() => parseOptions(['--tiers=t4']), /t4 needs --scenarios/);
  assert.throws(() => parseOptions(['--tiers=t4', '--scenarios=cache-stampede']), /t4 needs --scenarios/);
});

test('parseOptions: a scenario no selected tier can use is a typo, not a spare', () => {
  assert.throws(() => parseOptions(['--tiers=t0', '--scenarios=cache-stampede']), /no selected tier can use it/);
  assert.throws(() => parseOptions(['--tiers=t1', '--scenarios=cache-stampede,one-bad-value']), /one-bad-value/);
  const both = parseOptions(['--tiers=t1,t4', '--scenarios=cache-stampede,one-bad-value']);
  assert.deepEqual(both.scenarios, ['cache-stampede', 'one-bad-value']);
});

// ── plan ────────────────────────────────────────────────────────────────────

test('planIteration: t0 once; t1 and t2 per registry scenario; t4 per demo card; in tier order', () => {
  const o = parseOptions(['--tiers=t0,t1,t4', '--scenarios=cache-stampede,cloudfront-5xx,one-bad-value,everything-is-red']);
  assert.deepEqual(planIteration(o), [
    { tier: 't0', scenario: null },
    { tier: 't1', scenario: 'cache-stampede' },
    { tier: 't1', scenario: 'cloudfront-5xx' },
    { tier: 't4', scenario: 'one-bad-value' },
    { tier: 't4', scenario: 'everything-is-red' },
  ]);
});

test('endModeFor: resolve on every Nth iteration, archive the rest, 0 archives all, the last room can be kept', () => {
  const every3 = { resolveEvery: 3, keepLastRoom: false };
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((i) => endModeFor(i, every3, false)), ['archive', 'archive', 'resolve', 'archive', 'archive', 'resolve']);
  assert.equal(endModeFor(1, { resolveEvery: 1, keepLastRoom: false }, false), 'resolve');
  assert.equal(endModeFor(1, { resolveEvery: 0, keepLastRoom: false }, false), 'archive');
  assert.equal(endModeFor(4, { resolveEvery: 0, keepLastRoom: true }, true), 'keep');
  assert.equal(endModeFor(3, { resolveEvery: 0, keepLastRoom: true }, false), 'archive', 'only the very last room is kept');
});

test('bearsModel: only t0 runs without a model', () => {
  assert.equal(bearsModel(['t0']), false);
  assert.equal(bearsModel(['t0', 't1']), true);
  assert.equal(bearsModel(['t2']), true);
  assert.equal(bearsModel(['t4']), true);
});

// ── child plumbing ──────────────────────────────────────────────────────────

test('LineScanner: captures the last matching line even when a chunk splits it, keeps a short tail', () => {
  const s = new LineScanner({ report: /^report: (.+)$/, ledger: /^ledger: (.+)$/ }, 3);
  s.feed('2026-10-19T10:00:00Z noise\nrepo');
  s.feed('rt: /runs/collab-1/report.json\r\ntelemetry: /x\nledger: /runs/t/ledger');
  s.feed('.json\nlast line without a newline');
  s.end();
  assert.equal(s.captured['report'], '/runs/collab-1/report.json');
  assert.equal(s.captured['ledger'], '/runs/t/ledger.json');
  assert.deepEqual(s.tail(), ['telemetry: /x', 'ledger: /runs/t/ledger.json', 'last line without a newline']);
});

test('LineScanner: a prefixed log line does not match a pattern anchored at the line start', () => {
  const s = new LineScanner({ report: /^report: (.+)$/ });
  s.feed('2026-10-19T10:00:00.000Z report: /not/this\n');
  s.end();
  assert.equal(s.captured['report'], undefined);
});

test('ROOM_LINE: finds the room a child announced, in the web deep link and the older path form', () => {
  const s = new LineScanner({ room: ROOM_LINE });
  s.feed('2026-10-19T09:21:24.500Z war room: http://localhost:5173/?warroom=1&slug=loop-runner&incident=01a15377-430d-7ac0-aab1-1cd4535623d3\n');
  s.end();
  assert.equal(s.captured['room'], '01a15377-430d-7ac0-aab1-1cd4535623d3');
  const old = new LineScanner({ room: ROOM_LINE });
  old.feed('2026-09-13T10:00:00Z war room: http://localhost:5173/o/collab-harness/incidents/01a15377-94bf-7851-810b-f8e2c24db12d\n');
  old.end();
  assert.equal(old.captured['room'], '01a15377-94bf-7851-810b-f8e2c24db12d');
});

test('limitRefusal: pulls the sentence out of core-api\'s 429 limit_reached, and only that', () => {
  const tail = [
    'collab-harness failed: Error: incident creation failed: 429 {"statusCode":429,"error":"ai_guardrail","code":"limit_reached","message":"The limit of 10 incidents declared by hand per day has been reached. It frees up gradually.","retryAfterSeconds":60}',
    '    at createIncident (collab/incident.ts:38:26)',
  ];
  assert.equal(limitRefusal(tail), 'The limit of 10 incidents declared by hand per day has been reached. It frees up gradually.');
  assert.equal(limitRefusal(['collab-harness failed: Error: timeline read failed: 500 {"statusCode":500}']), null);
  assert.equal(limitRefusal([]), null);
});

test('harnessCommand: the loop runs exactly what the project.json targets run', () => {
  for (const [target, entry] of [
    ['collab-harness', 'libs/diagnosis-agent/local-harness/collab/index.ts'],
    ['terminal-harness', 'libs/diagnosis-agent/local-harness/terminal/index.ts'],
    ['incident-loop', 'libs/diagnosis-agent/local-harness/loop/index.ts'],
  ]) {
    const argv = harnessCommand(target);
    assert.equal(argv[0], 'ts-node');
    assert.equal(argv[argv.length - 1], entry);
    assert.ok(argv.includes('tsconfig-paths/register'));
  }
  assert.throws(() => harnessCommand('no-such-target'), /no "no-such-target" target/);
});

// ── what the other harnesses write ──────────────────────────────────────────

test('checksFromRun: keeps verdict, shortfall, duration and genuineEvidence; drops the evidence pointer', () => {
  const checks = checksFromRun({
    checks: [
      { id: 'a', verdict: 'pass', evidence: { seq: 4 }, shortfall: null, durationMs: 12, genuineEvidence: true },
      { id: 'b', verdict: 'fail', evidence: {}, shortfall: 'timed out', durationMs: 60_000, genuineEvidence: false },
    ],
  });
  assert.deepEqual(checks, [
    { id: 'a', verdict: 'pass', shortfall: null, durationMs: 12, genuineEvidence: true },
    { id: 'b', verdict: 'fail', shortfall: 'timed out', durationMs: 60_000, genuineEvidence: false },
  ]);
  assert.throws(() => checksFromRun({} as never), /no checks array/);
});

test('deliveriesFromTelemetry: groups by play and publisher; an observer that never saw it counts but adds no latency', () => {
  const doc = {
    gate: {},
    telemetry: {
      rawDeliveries: [
        { play: 'note-broadcast', publisher: 'alice-1', observer: 'bob-1', visibleAt: 5, latencyMs: 120 },
        { play: 'note-broadcast', publisher: 'alice-1', observer: 'carol-1', visibleAt: 7, latencyMs: 180 },
        { play: 'finding-admin-visible', publisher: 'bob-1', observer: 'alice-1', visibleAt: null, latencyMs: null },
        { play: 'finding-admin-visible', publisher: 'bob-1', observer: 'carol-1', visibleAt: 9, latencyMs: 400 },
      ],
    },
  };
  assert.deepEqual(deliveriesFromTelemetry(doc), [
    { play: 'note-broadcast', publisher: 'alice-1', observers: 2, delivered: 2, latenciesMs: [120, 180] },
    { play: 'finding-admin-visible', publisher: 'bob-1', observers: 2, delivered: 1, latenciesMs: [400] },
  ]);
  assert.deepEqual(deliveriesFromTelemetry({}), []);
  assert.deepEqual(deliveriesFromTelemetry(null), []);
});

function ledgerDoc(over: { turns?: unknown[]; leaks?: unknown[]; injections?: unknown[]; landfallCalls?: number } = {}): unknown {
  return {
    gate: {},
    injections: [],
    leaks: over.leaks ?? [],
    ledger: {
      incidentId: 'inc-1',
      startedAt: '2026-10-19T10:00:00.000Z',
      endedAt: '2026-10-19T10:02:00.000Z',
      turns: over.turns ?? [{ index: 0 }],
      injections: over.injections ?? [],
      totals: { prompts: 1, permissionPrompts: 0, stopBlocks: 2, stopBlocksPlumbingOnly: 1, digests: 3, digestsPlumbingOnly: 0, questionsToHuman: 0, landfallCalls: over.landfallCalls ?? 4, landfallLinesOnScreen: 5, handoffMs: 8000 },
    },
  };
}

test('partsFromTerminalLedger: a clean smoke run passes its two derived checks and carries counts and the handoff time', () => {
  const p = partsFromTerminalLedger(ledgerDoc());
  assert.equal(p.incidentId, 'inc-1');
  assert.deepEqual(p.checks.map((c) => [c.id, c.verdict]), [
    ['terminal-session-ran', 'pass'],
    ['terminal-no-workspace-leak', 'pass'],
  ]);
  assert.equal(p.checks[0].durationMs, 120_000);
  assert.equal(p.timings['handoffMs'], 8000);
  assert.equal(p.counts['stopBlocks'], 2);
  assert.equal(p.counts['landfallLinesOnScreen'], 5);
});

test('partsFromTerminalLedger: a session that shared nothing has nothing to scan, so "no leaks" is not a pass', () => {
  const leakCheck = (doc: unknown) => partsFromTerminalLedger(doc).checks.find((c) => c.id === 'terminal-no-workspace-leak')!;
  const clean = leakCheck(ledgerDoc());
  assert.deepEqual([clean.verdict, clean.shortfall, clean.genuineEvidence], ['pass', null, true]);
  for (const silent of [leakCheck(ledgerDoc({ landfallCalls: 0 })), leakCheck(ledgerDoc({ turns: [] }))]) {
    assert.equal(silent.verdict, 'fail');
    assert.equal(silent.genuineEvidence, false);
    assert.match(silent.shortfall ?? '', /the session shared nothing, so nothing was scanned/);
  }
  // A match is a finding whatever else the ledger says.
  const found = leakCheck(ledgerDoc({ landfallCalls: 0, leaks: [{ seq: 9, type: 'agent.finding', matched: ['TTL_MS'] }] }));
  assert.equal(found.verdict, 'fail');
  assert.match(found.shortfall ?? '', /1 room event\(s\) carried the investigator's repository content/);
  assert.equal(found.genuineEvidence, true);
});

test('partsFromTerminalLedger: no turns, a leak, or an injection that never arrived each fail their own check', () => {
  const none = partsFromTerminalLedger(ledgerDoc({ turns: [] }));
  assert.equal(none.checks.find((c) => c.id === 'terminal-session-ran')?.verdict, 'fail');
  const leaked = partsFromTerminalLedger(ledgerDoc({ leaks: [{ seq: 9, type: 'agent.finding', matched: ['TTL_MS'] }] }));
  assert.equal(leaked.checks.find((c) => c.id === 'terminal-no-workspace-leak')?.verdict, 'fail');
  const missed = partsFromTerminalLedger(
    ledgerDoc({
      injections: [
        { id: 'directed-question', reachedSessionAt: 100, latencyToSessionMs: 4000, latencyToHumanMs: null },
        { id: 'carol-finding', reachedSessionAt: null, latencyToSessionMs: null, latencyToHumanMs: null },
      ],
    }),
  );
  const injected = missed.checks.find((c) => c.id === 'terminal-injections-reached')!;
  assert.equal(injected.verdict, 'fail');
  assert.match(injected.shortfall ?? '', /carol-finding/);
  assert.equal(missed.timings['inject-directed-question-toSessionMs'], 4000);
  assert.equal(missed.timings['inject-carol-finding-toSessionMs'], null);
  assert.throws(() => partsFromTerminalLedger({}), /no "ledger" object/);
});
