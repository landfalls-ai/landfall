// The Demo sandbox's scenario kit: the catalog, and the truth table of each playable
// scenario against a fake sandbox (no network). A scenario is driven exactly as the
// product drives it: prepare once, tick every 20 seconds with the stored state, read
// a snapshot, clean up.
import { practice } from '../src';
import { CASCADE, NETWORK, PREVIOUS_CONFIG, productionEnv as cascadeEnv } from '../src/cascade-demo/refs';
import { NetworkActuator, type Ec2Querier, type XmlNode } from '../src/cascade-demo/infra';
import { ENV_S3_URI, WEB_EDGE_DEMO, productionEnv as webEdgeEnv } from '../src/web-edge-demo/refs';
import { FakePracticeIo } from './practice-fake-io';

const SEC = 1000;
const MIN = 60 * SEC;
const T0 = Date.UTC(2026, 9, 2, 10, 30, 7);
const BUCKET = 'demo-7f3a9c21-config';
const ACCESS: practice.SandboxAccess = { endpoint: 'https://sandbox.example', region: 'us-east-1', accessKeyId: '418204776193', secretAccessKey: 'test' };
const TICK = 20 * SEC;

/** Tick every 20 seconds from `from` (exclusive) to `to` (inclusive). */
async function run<S extends practice.PracticeState>(scenario: practice.PracticeScenario<S>, io: FakePracticeIo, state: S, from: number, to: number): Promise<S> {
  let s = state;
  for (let t = from + TICK; t <= to; t += TICK) s = await scenario.tick(io, s, t);
  return s;
}

function userFacingStrings(scenario: practice.AnyPracticeScenario): string[] {
  const card = scenario.card;
  return [
    card.title,
    card.premise,
    card.needs,
    ...card.exercises,
    ...scenario.briefing,
    ...scenario.hints,
    ...scenario.guidedSteps.flatMap((s) => [s.title, s.do, s.why, s.notice ?? '', s.prompt ?? '']),
  ];
}

describe('the scenario catalog', () => {
  it('lists fourteen cards, at least three per level, across many kinds and alert sources', () => {
    expect(practice.CATALOG).toHaveLength(14);
    for (const level of practice.SCENARIO_LEVELS) {
      expect(practice.CATALOG.filter((c) => c.level === level).length).toBeGreaterThanOrEqual(3);
    }
    expect(new Set(practice.CATALOG.map((c) => c.kind)).size).toBeGreaterThanOrEqual(6);
    expect(new Set(practice.CATALOG.map((c) => c.alertSource)).size).toBeGreaterThanOrEqual(6);
    expect(new Set(practice.CATALOG.map((c) => c.key)).size).toBe(14);
  });

  it('is ordered easy, then medium, then hard', () => {
    const order = practice.CATALOG.map((c) => practice.SCENARIO_LEVELS.indexOf(c.level));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('has exactly two playable scenarios, and a definition behind each of them only', () => {
    const available = practice.CATALOG.filter((c) => c.available);
    expect(available.map((c) => [c.key, c.title])).toEqual([
      ['one-bad-value', 'One bad value'],
      ['everything-is-red', 'Everything is red at once'],
    ]);
    for (const card of practice.CATALOG) {
      const scenario = practice.scenarioByKey(card.key);
      if (card.available) expect(scenario?.card).toBe(card);
      else expect(scenario).toBeUndefined();
    }
    expect(practice.scenarioByKey('toString')).toBeUndefined();
    expect(practice.scenarioByKey('nope')).toBeUndefined();
    expect(practice.cardByKey('two-primaries')?.title).toBe('Two primaries');
  });

  it('marks easy scenarios as guided, and only those', () => {
    for (const card of practice.CATALOG) expect(card.guided).toBe(card.level === 'easy');
    expect(practice.oneBadValue.guidedSteps).toHaveLength(5);
    expect(practice.egressCascade.guidedSteps).toHaveLength(0);
  });

  it('copies the two playable cards from the plan', () => {
    expect(practice.oneBadValue.card).toMatchObject({ level: 'easy', kind: 'Deploy and config', alertSource: 'CloudWatch alarm', minutes: 15, people: '1 to 2' });
    expect(practice.egressCascade.card).toMatchObject({ level: 'hard', kind: 'Network', alertSource: 'CloudWatch alarm', minutes: 45, people: '2 or more' });
  });

  it('explains what will happen in a few plain sentences', () => {
    expect(practice.GENERAL_EXPLANATION.length).toBeGreaterThanOrEqual(3);
    expect(practice.GENERAL_EXPLANATION.length).toBeLessThanOrEqual(4);
    const text = practice.GENERAL_EXPLANATION.join(' ');
    expect(text).toMatch(/sandbox/);
    expect(text).toMatch(/Beacon/);
    expect(text).toMatch(/Nothing real can break/);
    expect(text).toMatch(/nobody is paged/);
  });

  it('uses no em dashes or arrows in anything a person reads, and every hint is a question', () => {
    const strings = [
      ...practice.GENERAL_EXPLANATION,
      ...practice.CATALOG.flatMap((c) => [c.title, c.premise, c.needs, c.people, c.kind, c.alertSource, ...c.exercises]),
      ...userFacingStrings(practice.oneBadValue),
      ...userFacingStrings(practice.egressCascade),
    ];
    for (const s of strings) expect(s).not.toMatch(/[\u2014\u2013\u2192\u2190\u2026]|->|=>/);
    for (const scenario of [practice.oneBadValue, practice.egressCascade]) {
      expect(scenario.hints.length).toBeGreaterThanOrEqual(3);
      for (const hint of scenario.hints) expect(hint).toMatch(/\?/);
    }
  });

  it('gives each run its own twelve-digit account id, drawn from the cryptographic generator', () => {
    const ids = Array.from({ length: 20 }, () => practice.sandboxAccountId());
    for (const id of ids) expect(id).toMatch(/^[1-9]\d{11}$/);
    expect(new Set(ids).size).toBe(20);
    // The digits come from the source it is given: the lowest of each range, then the highest.
    expect(practice.sandboxAccountId((min) => min)).toBe('100000000000');
    expect(practice.sandboxAccountId((_min, max) => max - 1)).toBe('999999999999');
    // Never Math.random: the account id is the only boundary between runs on a public sandbox.
    const random = jest.spyOn(Math, 'random');
    practice.sandboxAccountId();
    expect(random).not.toHaveBeenCalled();
    random.mockRestore();
  });

  it('says what a participant really needs for the two playable scenarios: the fix is applied from a terminal', () => {
    expect(practice.oneBadValue.card.needs).toBe('A terminal with the AWS CLI, or a coding agent that has one.');
    expect(practice.egressCascade.card.needs).toBe('A terminal with the AWS CLI.');
    for (const card of practice.CATALOG.filter((c) => c.available)) expect(card.needs).not.toMatch(/optional|console/i);
  });
});

describe('one-bad-value (the web-edge engine, driven from stored state)', () => {
  const scenario = practice.oneBadValue;
  const ENV_KEY = WEB_EDGE_DEMO.s3.envKey;
  const prepare = async (): Promise<{ io: FakePracticeIo; state: practice.OneBadValueState }> => {
    const io = new FakePracticeIo();
    return { io, state: await scenario.prepare(io, { now: T0, seed: 7, bucket: BUCKET }) };
  };
  const upload = (io: FakePracticeIo, text: string): Promise<void> => io.putObject(BUCKET, ENV_KEY, text);

  it('prepares a sandbox that is already failing, on the run own bucket', async () => {
    const { io, state } = await prepare();
    expect(io.versioned.has(BUCKET)).toBe(true);
    const versions = io.versions(BUCKET, ENV_KEY);
    expect(versions).toHaveLength(2);
    expect(versions[0]).toMatch(/^DB_POOL_MAX=20$/m);
    expect(versions[1]).toMatch(/^DB_POOL_MAX=0\b/m);
    // An hour of history, and every log group the engine writes.
    expect(io.points.length).toBeGreaterThan(1000);
    expect(Math.min(...io.points.map((p) => p.timestamp))).toBe(Math.floor(T0 / MIN) * MIN - 60 * MIN);
    expect([...io.logGroups].sort()).toEqual(Object.values(WEB_EDGE_DEMO.logGroups).sort());
    // The engine's fixed bucket (shared with the older guided demo) is never named or touched.
    expect([...io.buckets.keys()]).toEqual([BUCKET]);
    const text = io.logs.map((l) => l.message).join('\n');
    expect(text).toContain(`s3://${BUCKET}/${ENV_KEY}`);
    expect(text).not.toContain(ENV_S3_URI);
    expect(state).toMatchObject({ v: 1, scenario: 'one-bad-value', bucket: BUCKET, startedAt: T0, transitions: [] });
    expect(state.solvedAt).toBeUndefined();
    // The state is plain JSON: the product stores it in a column.
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);

    const snap = scenario.snapshot(state, T0);
    expect(snap.stage).toBe('incident');
    expect(snap.solvedAt).toBeUndefined();
    expect(snap.vitals.find((v) => v.label === 'Healthy hosts')).toMatchObject({ value: '2 of 6', tone: 'critical' });
    expect(Number.parseFloat(snap.vitals.find((v) => v.label === 'Global 5xx')!.value)).toBeGreaterThan(5);
    expect(snap.milestones.every((m) => m.doneAt === undefined)).toBe(true);
  });

  it('stays broken, and keeps writing live data, while nobody changes anything', async () => {
    const { io, state } = await prepare();
    const before = io.points.length;
    const after = await run(scenario, io, state, T0, T0 + 5 * MIN);
    expect(after.transitions).toEqual([]);
    expect(scenario.changes(after)).toBe(0);
    expect(after.solvedAt).toBeUndefined();
    expect(scenario.snapshot(after, T0 + 5 * MIN).stage).toBe('incident');
    expect(io.points.length).toBeGreaterThan(before);
    expect(after.lastLogMs).toBe(T0 + 5 * MIN);
    expect(after.lastCountedMinute).toBe(Math.floor((T0 + 5 * MIN) / MIN) * MIN - MIN);
    // Fifteen ticks, one config read each.
    expect(io.calls.filter((c) => c === 'getObjectText')).toHaveLength(15);
  });

  it('recovers over about three minutes once the value is corrected, and is solved only then', async () => {
    const { io, state } = await prepare();
    let s = await run(scenario, io, state, T0, T0 + MIN);
    await upload(io, webEdgeEnv(20));
    const fixAt = T0 + MIN + TICK;
    s = await scenario.tick(io, s, fixAt);
    expect(s.transitions).toEqual([{ at: fixAt, to: 'fixing', poolMax: 20, source: 's3' }]);
    expect(scenario.snapshot(s, fixAt).stage).toBe('recovering');
    expect(s.solvedAt).toBeUndefined();

    // Partway: hosts are coming back one at a time and it is not solved yet.
    s = await run(scenario, io, s, fixAt, fixAt + 100 * SEC);
    const partway = scenario.snapshot(s, fixAt + 100 * SEC);
    expect(partway.stage).toBe('recovering');
    expect(partway.vitals.find((v) => v.label === 'Healthy hosts')!.value).toMatch(/^[345] of 6$/);
    expect(s.solvedAt).toBeUndefined();

    s = await run(scenario, io, s, fixAt + 100 * SEC, fixAt + 4 * MIN);
    expect(s.solvedAt).toBe(fixAt + 180 * SEC);
    const done = scenario.snapshot(s, fixAt + 4 * MIN);
    expect(done.stage).toBe('recovered');
    expect(done.solvedAt).toBe(s.solvedAt);
    expect(done.vitals.find((v) => v.label === 'Healthy hosts')).toMatchObject({ value: '6 of 6', tone: 'good' });
    expect(done.vitals.find((v) => v.label === 'Global 5xx')!.tone).toBe('good');
    expect(done.milestones.map((m) => m.doneAt)).toEqual([fixAt, s.solvedAt]);
    // The fix leaves its trace in the logs, naming this run's file.
    expect(io.logs.some((l) => l.message.includes(`config change detected: s3://${BUCKET}/${ENV_KEY} now sets DB_POOL_MAX=20`))).toBe(true);
    // Only one transition was ever recorded for one change.
    expect(s.transitions).toHaveLength(1);
  });

  it('accepts the value as a process would read it (export, quotes, another number)', async () => {
    const { io, state } = await prepare();
    await upload(io, '# web-edge production environment\nexport DB_POOL_MAX="35"  # raised\n');
    const s = await scenario.tick(io, state, T0 + TICK);
    expect(s.transitions).toEqual([{ at: T0 + TICK, to: 'fixing', poolMax: 35, source: 's3' }]);
  });

  it('does not respond to a change that is not the cause', async () => {
    const { io, state } = await prepare();
    await upload(io, webEdgeEnv(0).replace('FEATURE_NEW_CHECKOUT_PATH=true', 'FEATURE_NEW_CHECKOUT_PATH=false'));
    const s = await run(scenario, io, state, T0, T0 + 6 * MIN);
    expect(s.transitions).toEqual([]);
    expect(s.solvedAt).toBeUndefined();
    expect(scenario.snapshot(s, T0 + 6 * MIN).stage).toBe('incident');
  });

  it('keeps running on a file that is deleted or has no value at all', async () => {
    const { io, state } = await prepare();
    await upload(io, 'ORIGIN_POOL=web-edge-origin\n');
    let s = await run(scenario, io, state, T0, T0 + MIN);
    expect(s.transitions).toEqual([]);
    io.buckets.get(BUCKET)!.delete(ENV_KEY);
    s = await run(scenario, io, s, T0 + MIN, T0 + 2 * MIN);
    expect(s.transitions).toEqual([]);
    expect(scenario.snapshot(s, T0 + 2 * MIN).stage).toBe('incident');
  });

  it('breaks again when the bad value is put back, and stays solved in the record', async () => {
    const { io, state } = await prepare();
    await upload(io, webEdgeEnv(20));
    let s = await run(scenario, io, state, T0, T0 + 5 * MIN);
    const solvedAt = s.solvedAt;
    expect(solvedAt).toBe(T0 + TICK + 180 * SEC);

    await upload(io, webEdgeEnv(0));
    s = await run(scenario, io, s, T0 + 5 * MIN, T0 + 7 * MIN);
    expect(s.transitions.map((t) => t.to)).toEqual(['fixing', 'fault']);
    const snap = scenario.snapshot(s, T0 + 7 * MIN);
    expect(snap.stage).toBe('incident');
    expect(snap.vitals.find((v) => v.label === 'Healthy hosts')!.value).toBe('2 of 6');
    expect(snap.milestones.find((m) => m.key === 'fix')!.doneAt).toBeUndefined();
    expect(s.solvedAt).toBe(solvedAt);

    // And it can be repaired a second time.
    await upload(io, webEdgeEnv(20));
    s = await run(scenario, io, s, T0 + 7 * MIN, T0 + 12 * MIN);
    expect(s.transitions.map((t) => t.to)).toEqual(['fixing', 'fault', 'fixing']);
    expect(scenario.changes(s)).toBe(3);
    expect(scenario.snapshot(s, T0 + 12 * MIN).stage).toBe('recovered');
  });

  it('is never solved by a fix that is undone before the hosts are back', async () => {
    const { io, state } = await prepare();
    await upload(io, webEdgeEnv(20));
    let s = await run(scenario, io, state, T0, T0 + MIN);
    await upload(io, webEdgeEnv(0));
    s = await run(scenario, io, s, T0 + MIN, T0 + 8 * MIN);
    expect(s.transitions.map((t) => t.to)).toEqual(['fixing', 'fault']);
    expect(s.solvedAt).toBeUndefined();
    expect(scenario.snapshot(s, T0 + 8 * MIN).stage).toBe('incident');
  });

  it('survives a long pause without writing the whole gap', async () => {
    const { io, state } = await prepare();
    const later = T0 + 95 * MIN;
    const s = await scenario.tick(io, state, later);
    expect(s.lastLogMs).toBe(later);
    expect(s.lastCountedMinute).toBe(Math.floor(later / MIN) * MIN - MIN);
    const written = io.points.filter((p) => p.timestamp >= T0);
    expect(Math.min(...written.map((p) => p.timestamp))).toBeGreaterThanOrEqual(Math.floor(later / MIN) * MIN - 30 * MIN);
  });

  it('opens the room with a CloudWatch alarm that carries the run account id', () => {
    const state = { v: 1, scenario: 'one-bad-value', bucket: BUCKET, startedAt: T0, seed: 7, anchorMs: T0, canaryAt: T0 - 18 * MIN, transitions: [], lastLogMs: T0, lastCountedMinute: T0 - MIN } as practice.OneBadValueState;
    const alert = scenario.alert(state, ACCESS);
    expect(alert.source).toBe('cloudwatch');
    expect(alert.payload).toMatchObject({
      AlarmName: scenario.incident(state).title,
      AWSAccountId: ACCESS.accessKeyId,
      AlarmArn: `arn:aws:cloudwatch:us-east-1:${ACCESS.accessKeyId}:alarm:web-edge-5xx-E123ABC`,
      NewStateValue: 'ALARM',
      Trigger: { MetricName: '5xxErrorRate', Namespace: 'AWS/CloudFront', Threshold: 5 },
    });
    const trigger = alert.payload['Trigger'] as { Dimensions: Array<{ name: string; value: string }> };
    expect(trigger.Dimensions).toContainEqual({ name: 'DistributionId', value: 'E123ABC' });
    expect(Date.parse(alert.payload['StateChangeTime'] as string)).toBeLessThan(T0);
    expect(scenario.incident(state).severity).toBe('sev2');
  });

  it('says nothing about the cause before the debrief, and names it in the debrief', async () => {
    const before = userFacingStrings(scenario).join('\n');
    expect(before).not.toMatch(/DB_POOL_MAX|pool size|pool/i);
    const { io, state } = await prepare();
    const access = scenario.access(state, ACCESS);
    expect(JSON.stringify(access)).not.toMatch(/DB_POOL_MAX|pool/i);
    expect(scenario.runbook(state, ACCESS).markdown).not.toMatch(/DB_POOL_MAX/);

    const unsolved = scenario.debrief(state, T0 + 10 * MIN);
    expect(unsolved.headline).toMatch(/^Not solved after 10 minutes/);
    expect(unsolved.causes).toHaveLength(1);
    expect(unsolved.causes[0].detail).toContain('DB_POOL_MAX=0');
    expect(unsolved.fixes[0].detail).toContain(`s3://${BUCKET}/${ENV_KEY}`);
    expect(unsolved.falseLeads.map((f) => f.title)).toEqual(['The marketing-site deploy', 'The edge network warning in eu-west-1']);

    await upload(io, webEdgeEnv(20));
    const solved = await run(scenario, io, state, T0, T0 + 5 * MIN);
    const debrief = scenario.debrief(solved, T0 + 9 * MIN);
    expect(debrief.headline).toMatch(/^Solved in 3 minutes/);
    const times = debrief.timeline.map((e) => e.at);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(debrief.timeline.some((e) => /DB_POOL_MAX=20/.test(e.text))).toBe(true);
    expect(debrief.timeline[debrief.timeline.length - 1].text).toMatch(/recovered/);
    expect(debrief.followUps.length).toBeGreaterThanOrEqual(2);
  });

  it('cleans up everything it created, and can be asked twice', async () => {
    const { io, state } = await prepare();
    await scenario.cleanup(io, state);
    expect(io.deletedLogGroups.sort()).toEqual(Object.values(WEB_EDGE_DEMO.logGroups).sort());
    expect(io.deletedBuckets).toEqual([BUCKET]);
    expect(io.buckets.size).toBe(0);
    expect(io.logGroups.size).toBe(0);
    await expect(scenario.cleanup(io, state)).resolves.toBeUndefined();
  });
});

describe('everything-is-red (the cascade engine, on a sandbox without EC2)', () => {
  const scenario = practice.egressCascade;
  const ENV_KEY = CASCADE.s3.envKey;
  const prepare = async (): Promise<{ io: FakePracticeIo; state: practice.CascadeState }> => {
    const io = new FakePracticeIo();
    return { io, state: await scenario.prepare(io, { now: T0, seed: 7, bucket: BUCKET }) };
  };
  /** Fix A: every private table gets a NAT gateway outside the impaired zone. */
  const fixRoutes = (io: FakePracticeIo, state: practice.CascadeState, zones = [0, 1, 2]): Promise<void> => {
    const body: Record<string, Record<string, string>> = {};
    NETWORK.rtbNames.forEach((name, z) => {
      const healthy = z !== state.zone ? z : (state.zone + 1) % 3;
      body[name] = { '0.0.0.0/0': NETWORK.natNames[zones.includes(z) ? healthy : state.zone] };
    });
    return io.putObject(BUCKET, NETWORK.routesKey, JSON.stringify(body));
  };
  /** Fix B: the previous release's timeout and retry settings. */
  const fixConfig = (io: FakePracticeIo): Promise<void> => io.putObject(BUCKET, ENV_KEY, cascadeEnv(PREVIOUS_CONFIG));
  const global5xx = (snap: practice.RunSnapshot): number => Number.parseFloat(snap.vitals.find((v) => v.label === 'Global 5xx')!.value);

  it('prepares a sandbox that is already failing, with the routes and the config in the run bucket', async () => {
    const { io, state } = await prepare();
    expect(state).toMatchObject({ v: 1, scenario: 'everything-is-red', bucket: BUCKET, startedAt: T0 });
    expect(state.infra).toMatchObject({ mode: 's3', bucket: BUCKET });
    expect(io.versioned.has(BUCKET)).toBe(true);
    expect(io.versions(BUCKET, ENV_KEY)).toHaveLength(2);
    const routes = JSON.parse(io.versions(BUCKET, NETWORK.routesKey)[0]) as Record<string, Record<string, string>>;
    // The latent fault: every private table leaves through the one impaired zone.
    expect(new Set(Object.values(routes).map((r) => r['0.0.0.0/0']))).toEqual(new Set([NETWORK.natNames[state.zone]]));
    expect([...io.buckets.keys()]).toEqual([BUCKET]);
    expect(io.points.length).toBeGreaterThan(1000);
    expect(state.firing).toContain('5xx');
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);

    const snap = scenario.snapshot(state, T0);
    expect(snap.stage).toBe('incident');
    expect(global5xx(snap)).toBeGreaterThan(15);
    expect(snap.milestones.every((m) => m.doneAt === undefined)).toBe(true);
  });

  it('stays in the incident while nobody changes anything', async () => {
    const { io, state } = await prepare();
    const s = await run(scenario, io, state, T0, T0 + 10 * MIN);
    expect(s.events.filter((e) => e.kind === 'routes' || e.kind === 'config')).toEqual([]);
    expect(scenario.changes(s)).toBe(0);
    expect(s.solvedAt).toBeUndefined();
    expect(scenario.snapshot(s, T0 + 10 * MIN).stage).toBe('incident');
  });

  it('fix A alone (routes) leaves the errors stuck near a third', async () => {
    const { io, state } = await prepare();
    let s = await run(scenario, io, state, T0, T0 + 2 * MIN);
    await fixRoutes(io, s);
    s = await run(scenario, io, s, T0 + 2 * MIN, T0 + 30 * MIN);
    const snap = scenario.snapshot(s, T0 + 30 * MIN);
    expect(snap.stage).toBe('incident');
    expect(global5xx(snap)).toBeGreaterThan(30);
    expect(global5xx(snap)).toBeLessThan(36);
    expect(s.solvedAt).toBeUndefined();
    expect(snap.milestones.find((m) => m.key === 'egress')!.doneAt).toBe(T0 + 2 * MIN + TICK);
    expect(snap.milestones.find((m) => m.key === 'overload')!.doneAt).toBeUndefined();
  });

  it('fix B alone (config) brings errors to about nine percent and no further', async () => {
    const { io, state } = await prepare();
    let s = await run(scenario, io, state, T0, T0 + 2 * MIN);
    await fixConfig(io);
    s = await run(scenario, io, s, T0 + 2 * MIN, T0 + 30 * MIN);
    const snap = scenario.snapshot(s, T0 + 30 * MIN);
    expect(snap.stage).toBe('degraded');
    expect(global5xx(snap)).toBeGreaterThan(7);
    expect(global5xx(snap)).toBeLessThan(11);
    expect(snap.vitals.find((v) => v.label === 'Healthy hosts')!.value).toBe('6 of 6');
    expect(s.solvedAt).toBeUndefined();
    expect(snap.milestones.find((m) => m.key === 'overload')!.doneAt).toBe(T0 + 2 * MIN + TICK);
    expect(snap.milestones.find((m) => m.key === 'egress')!.doneAt).toBeUndefined();
  });

  it.each([
    ['A then B', ['routes', 'config']],
    ['B then A', ['config', 'routes']],
  ] as const)('both fixes, %s, recover the system; it is solved only after the second', async (_name, order) => {
    const { io, state } = await prepare();
    const apply = (which: 'routes' | 'config', s: practice.CascadeState): Promise<void> => (which === 'routes' ? fixRoutes(io, s) : fixConfig(io));
    let s = await run(scenario, io, state, T0, T0 + 2 * MIN);
    await apply(order[0], s);
    s = await run(scenario, io, s, T0 + 2 * MIN, T0 + 10 * MIN);
    expect(s.solvedAt).toBeUndefined();
    expect(scenario.snapshot(s, T0 + 10 * MIN).stage).not.toBe('recovered');

    await apply(order[1], s);
    s = await run(scenario, io, s, T0 + 10 * MIN, T0 + 25 * MIN);
    expect(s.solvedAt).toBeGreaterThan(T0 + 10 * MIN);
    expect(s.solvedAt).toBeLessThanOrEqual(T0 + 20 * MIN);
    const snap = scenario.snapshot(s, T0 + 25 * MIN);
    expect(snap.stage).toBe('recovered');
    expect(global5xx(snap)).toBeLessThan(1);
    expect(snap.milestones.every((m) => m.doneAt !== undefined)).toBe(true);
    expect(s.events.filter((e) => e.kind === 'routes' || e.kind === 'config').map((e) => e.kind)).toEqual(order);
    expect(scenario.changes(s)).toBe(2);
    expect(scenario.debrief(s, T0 + 25 * MIN).headline).toMatch(/^Solved in \d+ minutes/);
  });

  it('a partial route fix helps partly: one zone still leaves through the impaired gateway', async () => {
    const { io, state } = await prepare();
    await fixConfig(io);
    const others = [0, 1, 2].filter((z) => z !== state.zone);
    await fixRoutes(io, state, [state.zone, others[0]]);
    const s = await run(scenario, io, state, T0, T0 + 25 * MIN);
    const snap = scenario.snapshot(s, T0 + 25 * MIN);
    expect(s.solvedAt).toBeUndefined();
    expect(global5xx(snap)).toBeGreaterThan(1);
    expect(global5xx(snap)).toBeLessThan(9);
    expect(snap.milestones.find((m) => m.key === 'egress')!.doneAt).toBeUndefined();
  });

  it('opens the room with a CloudWatch alarm that carries the run account id', async () => {
    const { state } = await prepare();
    const alert = scenario.alert(state, ACCESS);
    expect(alert.source).toBe('cloudwatch');
    expect(alert.payload).toMatchObject({
      AlarmName: scenario.incident(state).title,
      AWSAccountId: ACCESS.accessKeyId,
      AlarmArn: `arn:aws:cloudwatch:us-east-1:${ACCESS.accessKeyId}:alarm:web-edge-global-5xx-E123ABC`,
      NewStateValue: 'ALARM',
      Trigger: { MetricName: '5xxErrorRate', Namespace: 'AWS/CloudFront' },
    });
    expect(Date.parse(alert.payload['StateChangeTime'] as string)).toBeLessThan(T0);
  });

  it('says nothing about the causes on the card, the briefing or the access notes', async () => {
    const text = [scenario.card.premise, ...scenario.briefing].join('\n');
    expect(text).not.toMatch(/NAT|route table|retr|timeout/i);
    const { state } = await prepare();
    expect(JSON.stringify(scenario.access(state, ACCESS))).not.toMatch(/impaired|PAYMENTS_/);
  });

  it('cleans up everything it created, and can be asked twice', async () => {
    const { io, state } = await prepare();
    await scenario.cleanup(io, state);
    expect(io.deletedLogGroups.sort()).toEqual(Object.values(CASCADE.logGroups).sort());
    expect(io.deletedBuckets).toEqual([BUCKET]);
    expect(io.buckets.size).toBe(0);
    await expect(scenario.cleanup(io, state)).resolves.toBeUndefined();
  });
});

describe('cleanup finishes what it can', () => {
  it('runCleanup tries a failing step once more, keeps going past one that fails twice, and reports it at the end', async () => {
    const ran: string[] = [];
    let flaky = 0;
    const steps: practice.CleanupStep[] = [
      { what: 'first', run: async () => void ran.push('first') },
      { what: 'flaky', run: async () => { flaky += 1; ran.push('flaky'); if (flaky === 1) throw new Error('once'); } },
      { what: 'broken', run: async () => { ran.push('broken'); throw new Error('always'); } },
      { what: 'last', run: async () => void ran.push('last') },
    ];
    const error = await practice.runCleanup(steps).catch((e) => e);
    expect(ran).toEqual(['first', 'flaky', 'flaky', 'broken', 'broken', 'last']);
    expect(error).toBeInstanceOf(practice.CleanupIncomplete);
    expect((error as practice.CleanupIncomplete).failed).toEqual([{ what: 'broken', error: 'always' }]);
    await expect(practice.runCleanup(steps.filter((s) => s.what !== 'broken'))).resolves.toBeUndefined();
  });

  it('one-bad-value: a log group that fails once is retried, and nothing is reported', async () => {
    const io = new FakePracticeIo();
    const state = await practice.oneBadValue.prepare(io, { now: T0, seed: 7, bucket: BUCKET });
    io.failures.set(`deleteLogGroup:${WEB_EDGE_DEMO.logGroups.checkout}`, 1);
    await expect(practice.oneBadValue.cleanup(io, state)).resolves.toBeUndefined();
    expect(io.logGroups.size).toBe(0);
    expect(io.deletedBuckets).toEqual([BUCKET]);
  });

  it('everything-is-red: a bucket that cannot be deleted does not stop the network teardown', async () => {
    const io = new FakePracticeIo();
    const actions: string[] = [];
    io.ec2 = { query: async (action) => void actions.push(action) as undefined };
    const state = await practice.egressCascade.prepare(new FakePracticeIo(), { now: T0, seed: 7, bucket: BUCKET });
    // The run's network lives in EC2.
    const ec2State = { ...state, infra: { mode: 'ec2' as const, vpcId: 'vpc-1', natIds: ['nat-1'], rtbIds: [], zoneIds: [], allocationIds: ['eipalloc-1'], bucket: BUCKET } };
    io.failures.set('deleteBucket', 5);

    const error = await practice.egressCascade.cleanup(io, ec2State).catch((e) => e);

    expect(error).toBeInstanceOf(practice.CleanupIncomplete);
    expect((error as practice.CleanupIncomplete).failed.map((f) => f.what)).toEqual([`bucket ${BUCKET}`]);
    // Tried twice, then every later step still ran: the gateways, their addresses, the VPC.
    expect(io.calls.filter((c) => c === 'deleteBucket')).toHaveLength(2);
    expect(io.deletedLogGroups.sort()).toEqual(Object.values(CASCADE.logGroups).sort());
    expect(actions).toEqual(expect.arrayContaining(['DeleteNatGateway', 'ReleaseAddress', 'DeleteVpc']));
  });

  it('a prepare that failed partway: one-bad-value removes its log groups and its bucket knowing only the bucket', async () => {
    const io = new FakePracticeIo();
    await io.ensureBucket(BUCKET);
    await io.ensureLogStream(WEB_EDGE_DEMO.logGroups.checkout);
    await practice.oneBadValue.cleanupPartial(io, { bucket: BUCKET });
    expect(io.deletedBuckets).toEqual([BUCKET]);
    expect(io.deletedLogGroups.sort()).toEqual(Object.values(WEB_EDGE_DEMO.logGroups).sort());
    expect(io.buckets.size).toBe(0);
  });

  it('a prepare that failed partway: everything-is-red finds its half-built network by tag and removes all of it', async () => {
    const node = (name: string, children: XmlNode[] = [], text = ''): XmlNode => ({ name, text, children });
    const set = (name: string, items: XmlNode[][]): XmlNode => node(name, items.map((children) => node('item', children)));
    const calls: Array<{ action: string; params: Record<string, string> }> = [];
    const io = new FakePracticeIo();
    io.ec2 = {
      query: async (action, params = {}) => {
        calls.push({ action, params });
        if (action === 'DescribeVpcs') return node('r', [set('vpcSet', [[node('vpcId', [], 'vpc-half')]])]);
        if (action === 'DescribeNatGateways') {
          return node('r', [set('natGatewaySet', [[node('natGatewayId', [], 'nat-1'), node('state', [], 'available'), set('natGatewayAddressSet', [[node('allocationId', [], 'eipalloc-used')]])]])]);
        }
        // The second zone's address was allocated, and its gateway never created.
        if (action === 'DescribeAddresses') {
          return node('r', [set('addressesSet', [[node('allocationId', [], 'eipalloc-orphan')], [node('allocationId', [], 'eipalloc-busy'), node('associationId', [], 'eipassoc-1')]])]);
        }
        return node('r');
      },
    };
    await io.ensureBucket(BUCKET);

    await practice.egressCascade.cleanupPartial(io, { bucket: BUCKET });

    expect(calls.find((c) => c.action === 'DescribeVpcs')!.params).toMatchObject({ 'Filter.1.Name': 'tag:Name', 'Filter.1.Value.1': NETWORK.vpcName });
    expect(calls.filter((c) => c.action === 'DeleteNatGateway').map((c) => c.params['NatGatewayId'])).toEqual(['nat-1']);
    expect(calls.filter((c) => c.action === 'ReleaseAddress').map((c) => c.params['AllocationId']).sort()).toEqual(['eipalloc-orphan', 'eipalloc-used']);
    expect(calls.filter((c) => c.action === 'DeleteVpc').map((c) => c.params['VpcId'])).toEqual(['vpc-half']);
    expect(io.deletedBuckets).toEqual([BUCKET]);
    expect(io.deletedLogGroups.sort()).toEqual(Object.values(CASCADE.logGroups).sort());
  });

  it('a prepare that failed partway on a sandbox without EC2 asks EC2 nothing', async () => {
    const io = new FakePracticeIo();
    await io.ensureBucket(BUCKET);
    await expect(practice.egressCascade.cleanupPartial(io, { bucket: BUCKET })).resolves.toBeUndefined();
    expect(io.deletedBuckets).toEqual([BUCKET]);
  });
});

describe('cascade network teardown', () => {
  const node = (name: string, children: XmlNode[] = [], text = ''): XmlNode => ({ name, text, children });
  const set = (name: string, items: XmlNode[][]): XmlNode => node(name, items.map((children) => node('item', children)));

  it('releases the elastic IPs it allocated, after the NAT gateways are gone', async () => {
    const calls: Array<{ action: string; params: Record<string, string> }> = [];
    const ec2: Ec2Querier = {
      query: async (action, params = {}) => {
        calls.push({ action, params });
        if (action === 'DescribeNatGateways') {
          return node('DescribeNatGatewaysResponse', [
            set('natGatewaySet', [
              [node('natGatewayId', [], 'nat-1'), set('natGatewayAddressSet', [[node('allocationId', [], 'eipalloc-found')]])],
              // A gateway this run did not create is left alone.
              [node('natGatewayId', [], 'nat-other'), set('natGatewayAddressSet', [[node('allocationId', [], 'eipalloc-other')]])],
            ]),
          ]);
        }
        return node(`${action}Response`);
      },
    };
    const store = { getObjectText: async () => undefined, putObject: async () => undefined };
    const actuator = new NetworkActuator(store, { endpoint: 'http://sandbox', region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' }, 'ec2', ec2);
    await actuator.destroy({ mode: 'ec2', vpcId: 'vpc-1', natIds: ['nat-1', 'nat-2'], rtbIds: [], zoneIds: [], allocationIds: ['eipalloc-a', 'eipalloc-b'] });

    const released = calls.filter((c) => c.action === 'ReleaseAddress').map((c) => c.params['AllocationId']);
    expect(released.sort()).toEqual(['eipalloc-a', 'eipalloc-b', 'eipalloc-found']);
    const order = calls.map((c) => c.action);
    expect(order.lastIndexOf('DeleteNatGateway')).toBeLessThan(order.indexOf('ReleaseAddress'));
    expect(order.lastIndexOf('ReleaseAddress')).toBeLessThan(order.indexOf('DeleteVpc'));
  });

  it('does nothing for a run that kept its routes in S3', async () => {
    const calls: string[] = [];
    const ec2: Ec2Querier = { query: async (action) => void calls.push(action) as undefined };
    const store = { getObjectText: async () => undefined, putObject: async () => undefined };
    const actuator = new NetworkActuator(store, { endpoint: 'http://sandbox', region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' }, 's3', ec2, BUCKET);
    await actuator.destroy({ mode: 's3', natIds: [], rtbIds: [], zoneIds: [], bucket: BUCKET });
    expect(calls).toEqual([]);
  });
});
