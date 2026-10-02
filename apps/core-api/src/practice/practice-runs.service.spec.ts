// practice-runs.service.spec.ts — Demo sandbox (specs/20261002-124029-practice-rooms).
//
// The lifecycle of a demo run, against an in-memory stand-in for the database, the
// trigger core and the sandbox (`testing/practice-test-kit.ts`), with the REAL
// scenarios from `@landfall/simulation` running on it. What is pinned here:
//
//   - start is asynchronous: the run comes back `preparing`, and the sandbox, the
//     room-scoped connection, the room, the demo marker and Beacon follow in the
//     one order that is safe;
//   - one demo per organization (409 with the run in progress) and a cap across
//     organizations (503);
//   - any failure leaves a `failed` run with a reason a person can read, a cleaned
//     sandbox, no connection and no open room;
//   - hints open one at a time, for everyone;
//   - ending archives the room, removes the connection and keeps the debrief;
//   - a tick advances the simulation, records recovery, and ends a run that is
//     abandoned or too old.
//
// The JSON shapes asserted here are the feature's `contracts/rest.md`.
import { BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { webEdgeDemo } from '@landfall/simulation';
import { IDLE_LIMIT_MS, MAX_AGE_MS, PRACTICE_ACTOR } from './practice-runs.service';
import { DANA, OTHER_TENANT, PUBLIC_SANDBOX, SLUG, TENANT, WEB, buildKit, startAndSettle, tombstoneOf } from './testing/practice-test-kit';

const MIN = 60_000;
const ENV_KEY = 'web-edge/production.env';

describe('PracticeRunsService.start', () => {
  it('returns the run as preparing at once, with nothing that needs the sandbox yet', async () => {
    const kit = buildKit();
    // Hold the sandbox build open so the first answer is observed before anything else happens.
    let release!: () => void;
    kit.gate.hold = new Promise<void>((resolve) => (release = resolve));

    const view = await kit.service.start(SLUG, TENANT, DANA, 'one-bad-value');

    expect(view).toMatchObject({
      state: 'preparing',
      failure: null,
      startedBy: { id: DANA, name: 'Dana' },
      solvedAt: null,
      endedAt: null,
      incidentId: null,
      incidentDisplayId: null,
      roomUrl: null,
      sandbox: null,
      vitals: [],
      debrief: null,
      hints: { opened: [], total: 4 },
    });
    expect(view.scenario).toMatchObject({ key: 'one-bad-value', title: 'One bad value', level: 'easy', guided: true, available: true });
    expect(view.guidedSteps).toHaveLength(5);
    expect(view.guidedSteps[0]).toEqual(expect.objectContaining({ title: 'Size it', do: expect.any(String), why: expect.any(String) }));
    expect(view.briefing.length).toBeGreaterThan(0);
    expect(kit.ingestPractice).not.toHaveBeenCalled();
    expect(kit.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'practice.run.started', actorId: DANA, targetId: view.id }));

    release();
    await kit.service.settled(view.id);
    expect(kit.row(view.id).state).toBe('running');
  });

  it('builds the sandbox, the connection, the room, the marker and Beacon in the one safe order', async () => {
    const kit = buildKit();
    const view = await startAndSettle(kit);
    const run = kit.row(view.id);

    expect(kit.order).toEqual([
      'sandbox-prepared',
      'connection-created',
      'incident-created',
      'append:demo.marked',
      'beacon-launched',
    ]);
    expect(run.state).toBe('running');
    expect(run.incidentId).toMatch(/^aaaaaaaa-/);
    expect(run.engineState).toMatchObject({ v: 1, scenario: 'one-bad-value', bucket: run.bucket });

    // The run's own sandbox: a twelve-digit account id and an unguessable bucket.
    expect(run.sandboxAccountId).toMatch(/^[1-9]\d{11}$/);
    expect(run.bucket).toMatch(/^demo-[0-9a-f]{12}-config$/);
    expect(run.connectionId).toBe(`demo-${run.sandboxAccountId}`);

    // The connection: the ordinary AWS source at the PUBLIC sandbox address, created
    // scoped to a placeholder (the run id) before the incident existed, then pointed
    // at the incident inside the incident's own creation transaction.
    expect(kit.configure).toHaveBeenCalledWith(
      SLUG,
      'aws',
      { authMode: 'keys', region: 'us-east-1', endpoint: PUBLIC_SANDBOX, accessKeyId: run.sandboxAccountId, secretAccessKey: 'test', provenance: 'demo-sandbox' },
      { connectionId: run.connectionId, label: 'Demo sandbox', seededByPlatform: true, scopeIncidentId: run.id },
    );
    expect(kit.connections).toEqual([expect.objectContaining({ connectionId: run.connectionId, scopeIncidentId: run.incidentId })]);

    // The room was opened by the scenario's own alert through the real normalizer.
    const [normalized, org] = kit.ingestPractice.mock.calls[0];
    expect(normalized).toMatchObject({ source: 'cloudwatch', kind: 'trigger' });
    expect(normalized.title).toMatch(/Checkout 5xx/);
    expect((normalized as { externalRef?: { id: string } }).externalRef?.id).toContain(`:${run.sandboxAccountId}:alarm:`);
    expect(org).toEqual({ id: TENANT, slug: SLUG });

    // Marked by the server, at the head of the timeline, naming the run.
    const timeline = kit.timelines.get(run.incidentId!)!;
    expect(timeline.map((e) => [e.seq, e.type])).toEqual([
      [0, 'incident.triggered'],
      [1, 'severity.proposed'],
      [2, 'demo.marked'],
    ]);
    expect(timeline[2]).toMatchObject({ actorType: 'system', actorId: PRACTICE_ACTOR, payload: { synthetic: true, scenario: 'one-bad-value', practice: { runId: run.id } } });
    // The room reads as a demo from its very first event: the alert itself carries the flag.
    expect(kit.ingestPractice.mock.calls[0][3]).toEqual({ synthetic: true, scenario: 'one-bad-value', practice: { runId: run.id } });
    expect(timeline[0].payload).toMatchObject({ synthetic: true, practice: { runId: run.id }, source: 'cloudwatch' });

    // Beacon, on behalf of the member who started the demo.
    expect(kit.diagnosis.launch).toHaveBeenCalledWith(SLUG, run.incidentId, DANA, TENANT);
  });

  it('the running view carries the room link, the sandbox access block and live vitals, and no debrief', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    const view = await kit.service.get(SLUG, TENANT, started.id);
    const run = kit.row(started.id);

    expect(view.state).toBe('running');
    expect(view.incidentId).toBe(run.incidentId);
    expect(view.incidentDisplayId).toBe('Acme 172');
    expect(view.roomUrl).toBe(`${WEB}/?warroom=1&slug=${SLUG}&incident=${run.incidentId}`);
    expect(view.sandbox).toEqual({
      endpoint: PUBLIC_SANDBOX,
      region: 'us-east-1',
      accessKeyId: run.sandboxAccountId,
      secretAccessKey: 'test',
      envBlock: [
        `export AWS_ENDPOINT_URL=${PUBLIC_SANDBOX}`,
        `export AWS_ACCESS_KEY_ID=${run.sandboxAccountId}`,
        'export AWS_SECRET_ACCESS_KEY=test',
        'export AWS_DEFAULT_REGION=us-east-1',
      ].join('\n'),
    });
    expect(view.vitals.map((v) => v.label)).toEqual(['Global 5xx', 'Healthy hosts', 'Origin p99']);
    for (const vital of view.vitals) expect(['good', 'warn', 'bad']).toContain(vital.tone);
    expect(view.vitals.find((v) => v.label === 'Healthy hosts')).toMatchObject({ value: '2 of 6', tone: 'bad' });
    // No page reveals the cause before the system has recovered or the run has ended.
    expect(view.debrief).toBeNull();
    expect(JSON.stringify(view)).not.toMatch(/DB_POOL_MAX/);
  });

  it('refuses an unknown scenario and a coming-soon one with a 400, and creates nothing', async () => {
    const kit = buildKit();
    await expect(kit.service.start(SLUG, TENANT, DANA, 'nope')).rejects.toBeInstanceOf(BadRequestException);
    await expect(kit.service.start(SLUG, TENANT, DANA, 'two-primaries')).rejects.toBeInstanceOf(BadRequestException);
    await expect(kit.service.start(SLUG, TENANT, DANA, 'toString')).rejects.toBeInstanceOf(BadRequestException);
    expect(kit.runs).toHaveLength(0);
    expect(kit.engine.prepare).not.toHaveBeenCalled();
  });

  it('one demo per organization: a second start is a 409 that carries the run in progress', async () => {
    const kit = buildKit();
    const first = await startAndSettle(kit);
    const error = await kit.service.start(SLUG, TENANT, DANA, 'everything-is-red').catch((e) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getStatus()).toBe(409);
    expect((error as ConflictException).getResponse()).toMatchObject({ code: 'already-running', current: { id: first.id, state: 'running', scenario: { key: 'one-bad-value' } } });
    expect(kit.runs).toHaveLength(1);
  });

  it('two starts that race: the unique index picks one, and the loser gets the same 409', async () => {
    const kit = buildKit({ maxConcurrent: 5 });
    const first = await startAndSettle(kit);
    // The check passed for both; the insert is where the second one loses.
    jest.spyOn(kit.service, 'activeRun').mockResolvedValueOnce(null);
    const error = await kit.service.start(SLUG, TENANT, DANA, 'one-bad-value').catch((e) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({ code: 'already-running', current: { id: first.id } });
  });

  it('the deployment cap: a start past it is a 503 at-capacity, and nothing is half created', async () => {
    const kit = buildKit({ maxConcurrent: 1 });
    // Another organization's demo is in progress.
    kit.runs.push({ ...(await startRow(kit)), tenantId: OTHER_TENANT });
    const error = await kit.service.start(SLUG, TENANT, DANA, 'one-bad-value').catch((e) => e);
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).getStatus()).toBe(503);
    expect((error as ServiceUnavailableException).getResponse()).toEqual({ code: 'at-capacity' });
    expect(kit.runs.filter((r) => r.tenantId === TENANT)).toHaveLength(0);
    expect(kit.engine.prepare).not.toHaveBeenCalled();
  });

  it('a cap of zero refuses every start; a higher cap lets two organizations run at once', async () => {
    const closed = buildKit({ maxConcurrent: 0 });
    await expect(closed.service.start(SLUG, TENANT, DANA, 'one-bad-value')).rejects.toBeInstanceOf(ServiceUnavailableException);

    const open = buildKit({ maxConcurrent: 2 });
    open.runs.push({ ...(await startRow(open)), tenantId: OTHER_TENANT });
    const view = await startAndSettle(open);
    expect(open.row(view.id).state).toBe('running');
  });

  it('two organizations that pass the cap check in the same instant: the recount after the insert refuses the start', async () => {
    const kit = buildKit({ maxConcurrent: 1 });
    // The first count sees nobody; by the second, another organization's run exists.
    kit.prisma.$queryRaw.mockImplementationOnce(async () => [{ count: 0 }]).mockImplementationOnce(async () => [{ count: 2 }]);
    await expect(kit.service.start(SLUG, TENANT, DANA, 'one-bad-value')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(kit.runs).toHaveLength(0);
    expect(kit.engine.prepare).not.toHaveBeenCalled();
  });

  it('counts directly where the cross-tenant function does not exist (a db push schema)', async () => {
    const kit = buildKit({ noCountFunction: true });
    const view = await startAndSettle(kit);
    expect(kit.prisma.practiceRun.count).toHaveBeenCalled();
    expect(kit.row(view.id).state).toBe('running');
  });
});

describe('PracticeRunsService: a start that fails', () => {
  it('the sandbox cannot be built: failed with a plain reason, nothing else created', async () => {
    const kit = buildKit({ failAt: 'prepare' });
    const started = await startAndSettle(kit);
    const view = await kit.service.get(SLUG, TENANT, started.id);
    expect(view).toMatchObject({ state: 'failed', failure: 'The sandbox could not be built. Try again in a minute.', incidentId: null, roomUrl: null, sandbox: null, debrief: null });
    expect(view.endedAt).not.toBeNull();
    // The real error is never shown to a person.
    expect(view.failure).not.toMatch(/ECONNREFUSED/);
    expect(kit.configure).not.toHaveBeenCalled();
    expect(kit.ingestPractice).not.toHaveBeenCalled();
    expect(kit.engine.cleanup).toHaveBeenCalledTimes(1);
    expect(kit.sandbox.deletedBuckets).toEqual([kit.row(started.id).bucket]);
    // The organization can start another at once.
    expect(await kit.service.activeRun(TENANT)).toBeNull();
  });

  it('the connection is refused: the sandbox is cleaned and no room is opened', async () => {
    const kit = buildKit({ failAt: 'configure' });
    const started = await startAndSettle(kit);
    expect(await kit.service.get(SLUG, TENANT, started.id)).toMatchObject({ state: 'failed', failure: 'The room could not be connected to the sandbox. Try again in a minute.' });
    expect(kit.ingestPractice).not.toHaveBeenCalled();
    expect(kit.engine.cleanup).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ scenario: 'one-bad-value' }));
    expect(kit.connections).toEqual([]);
  });

  it('the room cannot be opened: the connection is removed and the sandbox cleaned', async () => {
    const kit = buildKit({ failAt: 'ingest' });
    const started = await startAndSettle(kit);
    expect(await kit.service.get(SLUG, TENANT, started.id)).toMatchObject({ state: 'failed', failure: 'The room could not be opened. Try again in a minute.', incidentId: null });
    expect(kit.order).toEqual(['sandbox-prepared', 'connection-created', 'connection-removed', 'sandbox-cleaned']);
    expect(kit.connections).toEqual([]);
    expect(kit.diagnosis.launch).not.toHaveBeenCalled();
  });

  it('the room opened but could not be marked: it is marked and archived on the way out, never left open and unmarked', async () => {
    const kit = buildKit({ failAt: 'mark' });
    const started = await startAndSettle(kit);
    const run = kit.row(started.id);
    expect(run.state).toBe('failed');
    expect(run.incidentId).not.toBeNull();
    const timeline = kit.timelines.get(run.incidentId!)!;
    expect(timeline.map((e) => e.type)).toEqual(['incident.triggered', 'severity.proposed', 'demo.marked', 'status.changed']);
    expect(timeline[3].payload).toEqual({ status: 'archived', reason: 'demo-failed' });
    expect(kit.incidents.get(run.incidentId!)!.status).toBe('archived');
    // The room existed, so its connection is kept as a tombstone: the room stays sandbox-only.
    expect(kit.connections).toEqual([tombstoneOf(run)]);
    expect(kit.diagnosis.launch).not.toHaveBeenCalled();
    // The failed run still names its room, so the page can link to the record.
    expect(await kit.service.get(SLUG, TENANT, started.id)).toMatchObject({ state: 'failed', incidentId: run.incidentId, sandbox: null });
  });

  it('Beacon failing to start does not fail the demo: people can start it from the room', async () => {
    const kit = buildKit();
    kit.diagnosis.launch.mockRejectedValueOnce(new Error('model provider unavailable'));
    const started = await startAndSettle(kit);
    expect(kit.row(started.id).state).toBe('running');
  });

  it('ended while its sandbox was still being built: the start undoes itself and opens no room', async () => {
    const kit = buildKit();
    let release!: () => void;
    kit.gate.hold = new Promise<void>((resolve) => (release = resolve));
    const view = await kit.service.start(SLUG, TENANT, DANA, 'one-bad-value');

    await kit.service.end(SLUG, TENANT, view.id, DANA);
    expect(kit.row(view.id).state).toBe('ended');

    release();
    await kit.service.settled(view.id);
    expect(kit.row(view.id).state).toBe('ended');
    expect(kit.ingestPractice).not.toHaveBeenCalled();
    expect(kit.configure).not.toHaveBeenCalled();
    // Cleaned once when it was ended (nothing built yet) and again once the build finished.
    expect(kit.engine.cleanup).toHaveBeenCalledTimes(2);
    expect(kit.engine.cleanup).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ scenario: 'one-bad-value' }));
  });
});

describe('PracticeRunsService: a start that outlives its run', () => {
  it('a run reaped before its room was claimed opens NO room: the incident is rolled back in its own transaction', async () => {
    const kit = buildKit();
    const openRoom = kit.ingestPractice.getMockImplementation()!;
    // The reaper fails the run as stale after the connection exists and before the incident does.
    kit.ingestPractice.mockImplementationOnce(async (...args) => {
      await kit.service.failStalePreparing(SLUG, kit.runs[0]);
      return openRoom(...args);
    });

    const view = await kit.service.start(SLUG, TENANT, DANA, 'one-bad-value');
    await kit.service.settled(view.id);

    expect(kit.row(view.id)).toMatchObject({ state: 'failed', incidentId: null, failure: 'Building the sandbox took too long. Try again in a minute.' });
    // No incident exists, open or otherwise: nothing unmarked, nothing counted.
    expect(kit.order).toContain('incident-rolled-back');
    expect(kit.incidents.size).toBe(0);
    expect(kit.appendSystemEvent).not.toHaveBeenCalled();
    expect(kit.diagnosis.launch).not.toHaveBeenCalled();
    // And nothing is left behind: no connection (it never had a room, so no tombstone), a cleaned sandbox.
    expect(kit.connections).toEqual([]);
    expect(kit.sandbox.deletedBuckets).toContain(kit.row(view.id).bucket);
  });

  it('a run ended by a member in that same moment opens no room either, and leaves no connection behind', async () => {
    const kit = buildKit();
    const openRoom = kit.ingestPractice.getMockImplementation()!;
    kit.ingestPractice.mockImplementationOnce(async (...args) => {
      await kit.service.end(SLUG, TENANT, kit.runs[0].id, DANA);
      return openRoom(...args);
    });
    const view = await kit.service.start(SLUG, TENANT, DANA, 'one-bad-value');
    await kit.service.settled(view.id);
    expect(kit.row(view.id)).toMatchObject({ state: 'ended', incidentId: null });
    expect(kit.incidents.size).toBe(0);
    expect(kit.connections).toEqual([]);
  });

  it('a run reaped after its room was claimed has that room marked and closed, with a tombstone', async () => {
    const kit = buildKit({ failAt: 'mark' });
    const started = await startAndSettle(kit);
    const run = kit.row(started.id);
    expect(run).toMatchObject({ state: 'failed' });
    expect(kit.timelines.get(run.incidentId!)!.map((e) => e.type)).toEqual(['incident.triggered', 'severity.proposed', 'demo.marked', 'status.changed']);
    // Even before its marker landed, the room read as a demo: the alert carries the flag.
    expect(kit.timelines.get(run.incidentId!)![0].payload).toMatchObject({ synthetic: true });
    expect(kit.connections).toEqual([tombstoneOf(run)]);
  });

  it('never rejects, whatever fails on the way out: nothing holds the promise, so a rejection would take the process down', async () => {
    const kit = buildKit();
    let release!: () => void;
    kit.gate.hold = new Promise<void>((resolve) => (release = resolve));
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const view = await kit.service.start(SLUG, TENANT, DANA, 'one-bad-value');
      await kit.service.end(SLUG, TENANT, view.id, DANA);
      // The database goes away exactly when the start finds its run ended and tries to undo itself.
      const abandon = jest.spyOn(kit.service as unknown as { abandon: () => Promise<void> }, 'abandon');
      abandon.mockRejectedValueOnce(new Error('database connection lost')).mockRejectedValueOnce(new Error('database connection lost'));
      release();
      await expect(kit.service.settled(view.id)).resolves.toBeUndefined();
      await new Promise((resolve) => setImmediate(resolve));
      expect(abandon).toHaveBeenCalledTimes(2);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});

describe('PracticeRunsService: reading a run', () => {
  it('status is 200 either way: disabled, enabled with nothing, enabled with the run in progress', async () => {
    const off = buildKit({ enabled: () => false });
    expect(await off.service.status(SLUG, TENANT)).toEqual({ enabled: false });

    const kit = buildKit();
    expect(await kit.service.status(SLUG, TENANT)).toEqual({ enabled: true, current: null });
    const started = await startAndSettle(kit);
    const status = await kit.service.status(SLUG, TENANT);
    expect(status).toMatchObject({ enabled: true, current: { id: started.id, state: 'running' } });

    // An ended run is not "current".
    await kit.service.end(SLUG, TENANT, started.id, DANA);
    expect(await kit.service.status(SLUG, TENANT)).toEqual({ enabled: true, current: null });
  });

  it('the catalog is the general explanation and all fourteen cards, two of them startable', () => {
    const { explanation, scenarios } = buildKit().service.catalog();
    expect(explanation.length).toBeGreaterThanOrEqual(3);
    expect(scenarios).toHaveLength(14);
    expect(scenarios.filter((s) => s.available).map((s) => s.key)).toEqual(['one-bad-value', 'everything-is-red']);
    for (const card of scenarios) {
      expect(Object.keys(card).sort()).toEqual(['alertSource', 'available', 'exercises', 'guided', 'key', 'kind', 'level', 'minutes', 'needs', 'people', 'premise', 'title']);
    }
  });

  it('by incident: the room finds its run, ended runs included; any other incident is a 404', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    const incidentId = kit.row(started.id).incidentId!;
    expect(await kit.service.byIncident(SLUG, TENANT, incidentId)).toMatchObject({ id: started.id, state: 'running' });
    await kit.service.end(SLUG, TENANT, started.id, DANA);
    expect(await kit.service.byIncident(SLUG, TENANT, incidentId)).toMatchObject({ id: started.id, state: 'ended' });

    await expect(kit.service.byIncident(SLUG, TENANT, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')).rejects.toBeInstanceOf(NotFoundException);
    await expect(kit.service.byIncident(SLUG, TENANT, 'not-a-uuid')).rejects.toBeInstanceOf(NotFoundException);
    // Another organization never reads this one's run.
    await expect(kit.service.byIncident(SLUG, OTHER_TENANT, incidentId)).rejects.toBeInstanceOf(NotFoundException);
    await expect(kit.service.get(SLUG, OTHER_TENANT, started.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(kit.service.get(SLUG, TENANT, 'not-a-uuid')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('PracticeRunsService.nextHint', () => {
  it('opens one hint at a time, for everyone, in order, and stops at the last', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    const one = await kit.service.nextHint(SLUG, TENANT, started.id, DANA);
    expect(one.hints).toEqual({ opened: ['Which region failed first, and what was deployed there in that minute?'], total: 4 });
    // Everyone sees it: it is on the run, not on the person.
    expect((await kit.service.get(SLUG, TENANT, started.id)).hints.opened).toHaveLength(1);
    expect(kit.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'practice.hint.opened', metadata: { hint: 1, of: 4 } }));

    for (let i = 0; i < 5; i += 1) await kit.service.nextHint(SLUG, TENANT, started.id, DANA);
    const all = await kit.service.get(SLUG, TENANT, started.id);
    expect(all.hints.opened).toHaveLength(4);
    expect(kit.row(started.id).hintsOpened).toBe(4);
    for (const hint of all.hints.opened) expect(hint).toMatch(/\?$/);
  });

  it('asking for a hint counts as somebody being there', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    const before = kit.row(started.id).lastActivityAt.getTime();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await kit.service.nextHint(SLUG, TENANT, started.id, DANA);
    expect(kit.row(started.id).lastActivityAt.getTime()).toBeGreaterThan(before);
  });

  it('opens nothing on a run that is over', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    await kit.service.end(SLUG, TENANT, started.id, DANA);
    const view = await kit.service.nextHint(SLUG, TENANT, started.id, DANA);
    expect(view.hints.opened).toEqual([]);
    expect(view.state).toBe('ended');
  });
});

describe('PracticeRunsService.end', () => {
  it('ends the run, takes the credentials off its connection, archives the room and cleans the sandbox', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    const incidentId = kit.row(started.id).incidentId!;
    kit.order.length = 0;

    await kit.service.end(SLUG, TENANT, started.id, DANA);

    const run = kit.row(started.id);
    expect(run).toMatchObject({ state: 'ended', endReason: 'member' });
    expect(run.endedAt).toBeInstanceOf(Date);
    // What people see first: the connection is gone and the room is closed. The
    // sandbox is emptied last, and the request did not have to wait for it.
    await kit.service.settled(started.id);
    expect(kit.order).toEqual(['connection-tombstoned', 'append:status.changed', 'sandbox-cleaned']);
    // The connection's row is KEPT, as a tombstone: no secret, not configured, still
    // scoped to the room. That is what keeps an ended demo room from ever reading
    // the organization's own connections. It is never deleted.
    expect(kit.store.remove).not.toHaveBeenCalled();
    expect(kit.store.save).toHaveBeenCalledWith(TENANT, {
      integrationId: 'aws',
      connectionId: run.connectionId,
      label: 'Demo sandbox (ended)',
      configured: false,
      nonSecrets: { provenance: 'demo-sandbox' },
      secretKeys: [],
      secrets: {},
      configuredAt: expect.any(String),
      scopeIncidentId: incidentId,
    });
    expect(kit.connections).toEqual([tombstoneOf(run)]);
    expect(kit.sandbox.deletedBuckets).toContain(run.bucket);
    // Archived, not resolved: the room is kept as a record, marked as a demo.
    const last = kit.timelines.get(incidentId)!.slice(-1)[0];
    expect(last).toMatchObject({ type: 'status.changed', actorType: 'system', actorId: PRACTICE_ACTOR, payload: { status: 'archived', reason: 'demo-ended' } });
    expect(kit.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'practice.run.ended', actorId: DANA }));
    // The organization can start another at once.
    expect(await kit.service.activeRun(TENANT)).toBeNull();
  });

  it('the debrief is available once the run has ended, solved or not, and the sandbox is gone from the view', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    await kit.service.end(SLUG, TENANT, started.id, DANA);
    const view = await kit.service.get(SLUG, TENANT, started.id);
    expect(view.state).toBe('ended');
    expect(view.solvedAt).toBeNull();
    expect(view.sandbox).toBeNull();
    expect(view.vitals).toEqual([]);
    expect(view.debrief).toEqual({
      cause: { title: 'A config value shipped with the release left checkout unable to start', detail: expect.stringContaining('DB_POOL_MAX=0') },
      fix: { title: 'Upload the file with a pool size above zero', detail: expect.any(String) },
      falseLeads: [
        { title: 'The marketing-site deploy', detail: expect.any(String) },
        { title: 'The edge network warning in eu-west-1', detail: expect.any(String) },
      ],
      takeaways: expect.arrayContaining([expect.any(String)]),
    });
    // The room link survives: the room is the record.
    expect(view.roomUrl).toContain('?warroom=1');
  });

  it('a scenario with several causes folds them into the one cause and the one fix the contract carries', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit, 'everything-is-red');
    await kit.service.end(SLUG, TENANT, started.id, DANA);
    const { debrief } = await kit.service.get(SLUG, TENANT, started.id);
    expect(debrief!.cause.title).toBe('Three things were wrong, layered');
    expect(debrief!.cause.detail.split('\n\n')).toHaveLength(3);
    expect(debrief!.fix.title).toBe('Two fixes, in either order');
    expect(debrief!.falseLeads).toHaveLength(4);
  });

  it('End answers without waiting for the sandbox to be emptied', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    let finishCleanup!: () => void;
    kit.engine.cleanup.mockImplementationOnce(() => new Promise<void>((resolve) => (finishCleanup = resolve)));

    await kit.service.end(SLUG, TENANT, started.id, DANA);
    // Answered: ended, disconnected, archived, and free to start another, with the cleanup still running.
    expect(kit.row(started.id).state).toBe('ended');
    expect(kit.connections).toEqual([tombstoneOf(kit.row(started.id))]);
    expect(kit.incidents.get(kit.row(started.id).incidentId!)!.status).toBe('archived');
    expect(await kit.service.activeRun(TENANT)).toBeNull();

    let settled = false;
    const waiting = kit.service.settled(started.id).then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    finishCleanup();
    await waiting;
    expect(settled).toBe(true);
  });

  it('ending twice does nothing the second time', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    await kit.service.end(SLUG, TENANT, started.id, DANA);
    const cleanups = kit.engine.cleanup.mock.calls.length;
    const events = kit.appendSystemEvent.mock.calls.length;
    await kit.service.end(SLUG, TENANT, started.id, DANA);
    expect(kit.engine.cleanup).toHaveBeenCalledTimes(cleanups);
    expect(kit.appendSystemEvent).toHaveBeenCalledTimes(events);
  });

  it('a room people already resolved is left as they left it', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    const incidentId = kit.row(started.id).incidentId!;
    kit.incidents.get(incidentId)!.status = 'resolved';
    const before = kit.timelines.get(incidentId)!.length;
    await kit.service.end(SLUG, TENANT, started.id, DANA);
    expect(kit.timelines.get(incidentId)!).toHaveLength(before);
    expect(kit.incidents.get(incidentId)!.status).toBe('resolved');
  });

  it('a cleanup or a removal that fails does not strand the rest', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    const incidentId = kit.row(started.id).incidentId!;
    kit.store.save.mockRejectedValueOnce(new Error('secrets backend unavailable'));
    await expect(kit.service.end(SLUG, TENANT, started.id, DANA)).resolves.toBeUndefined();
    expect(kit.row(started.id).state).toBe('ended');
    expect(kit.incidents.get(incidentId)!.status).toBe('archived');
  });

  it('a run that does not exist is a 404', async () => {
    const kit = buildKit();
    await expect(kit.service.end(SLUG, TENANT, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', DANA)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('PracticeRunsService.tickRun', () => {
  it('advances the simulation and stores the engine state', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    const before = kit.row(started.id).engineState as { lastLogMs: number };
    const now = Date.now() + 20_000;
    expect(await kit.service.tickRun(SLUG, kit.row(started.id), now)).toBe('ticked');
    expect((kit.row(started.id).engineState as { lastLogMs: number }).lastLogMs).toBe(now);
    expect(before.lastLogMs).toBeLessThan(now);
    expect(kit.row(started.id).solvedAt).toBeNull();
  });

  it('a fix in the sandbox is seen, counts as activity, and the run is solved once the system has recovered', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    const run = () => kit.row(started.id);
    const t0 = Date.now();

    // A person corrects the value from their terminal.
    await kit.sandbox.putObject(run().bucket, ENV_KEY, webEdgeDemo.productionEnv(20));
    const fixSeenAt = t0 + 20_000;
    await kit.service.tickRun(SLUG, run(), fixSeenAt);
    expect(run().lastActivityAt.getTime()).toBe(fixSeenAt);
    expect(run().solvedAt).toBeNull();
    expect((await kit.service.get(SLUG, TENANT, started.id)).debrief).toBeNull();

    // Three minutes later every host is back.
    for (let t = fixSeenAt + 20_000; t <= fixSeenAt + 4 * MIN; t += 20_000) await kit.service.tickRun(SLUG, run(), t);
    expect(run().solvedAt?.getTime()).toBe(fixSeenAt + 180_000);
    expect(run().state).toBe('running');

    // Solved and still running: the debrief is now available, with the live numbers.
    const view = await kit.service.get(SLUG, TENANT, started.id);
    expect(view.solvedAt).toBe(new Date(fixSeenAt + 180_000).toISOString());
    expect(view.debrief?.cause.title).toMatch(/config value/);
    expect(view.sandbox).not.toBeNull();
  });

  it('a sandbox that does not answer skips the tick and loses nothing', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    const state = kit.row(started.id).engineState;
    const t0 = Date.now();
    kit.sandbox.failing = true;
    expect(await kit.service.tickRun(SLUG, kit.row(started.id), t0 + 20_000)).toBe('ticked');
    expect(kit.row(started.id).engineState).toEqual(state);
    expect(kit.row(started.id).state).toBe('running');

    kit.sandbox.failing = false;
    await kit.service.tickRun(SLUG, kit.row(started.id), t0 + 40_000);
    expect((kit.row(started.id).engineState as { lastLogMs: number }).lastLogMs).toBe(t0 + 40_000);
  });

  it('ends by itself after thirty minutes with no change in the sandbox and nobody writing in the room', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    const t0 = kit.row(started.id).lastActivityAt.getTime();
    expect(await kit.service.tickRun(SLUG, kit.row(started.id), t0 + IDLE_LIMIT_MS - 1_000)).toBe('ticked');
    expect(await kit.service.tickRun(SLUG, kit.row(started.id), t0 + IDLE_LIMIT_MS)).toBe('ended');
    expect(kit.row(started.id)).toMatchObject({ state: 'ended', endReason: 'idle' });
    expect(kit.connections).toEqual([tombstoneOf(kit.row(started.id))]);
    expect(kit.incidents.get(kit.row(started.id).incidentId!)!.status).toBe('archived');
  });

  it('a person or an agent writing in the room keeps it alive; the product own events do not', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    const run = () => kit.row(started.id);
    const t0 = run().lastActivityAt.getTime();

    kit.say(run().incidentId!, 'human', t0 + 25 * MIN);
    expect(await kit.service.tickRun(SLUG, run(), t0 + IDLE_LIMIT_MS + MIN)).toBe('ticked');
    expect(run().lastActivityAt.getTime()).toBe(t0 + 25 * MIN);

    kit.say(run().incidentId!, 'agent', t0 + 50 * MIN);
    expect(await kit.service.tickRun(SLUG, run(), t0 + 60 * MIN)).toBe('ticked');

    // Thirty minutes after the last thing anybody wrote, it ends.
    expect(await kit.service.tickRun(SLUG, run(), t0 + 80 * MIN)).toBe('ended');
    expect(run().endReason).toBe('idle');
  });

  it('ends at two hours of age whatever is happening in it', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    const run = () => kit.row(started.id);
    const t0 = run().startedAt.getTime();
    kit.say(run().incidentId!, 'human', t0 + MAX_AGE_MS - MIN);
    expect(await kit.service.tickRun(SLUG, run(), t0 + MAX_AGE_MS)).toBe('ended');
    expect(run()).toMatchObject({ state: 'ended', endReason: 'age' });
  });

  it('never writes over a run that was ended while the tick was in flight', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    const stale = { ...kit.row(started.id) };
    await kit.service.end(SLUG, TENANT, started.id, DANA);
    const endedState = kit.row(started.id).engineState;
    await kit.service.tickRun(SLUG, stale, Date.now() + 20_000);
    expect(kit.row(started.id).state).toBe('ended');
    expect(kit.row(started.id).engineState).toEqual(endedState);
  });

  it('skips a run that is not running', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    await kit.service.end(SLUG, TENANT, started.id, DANA);
    expect(await kit.service.tickRun(SLUG, kit.row(started.id), Date.now())).toBe('skipped');
  });
});

/** A row as another organization's start would have left it. */
async function startRow(kit: ReturnType<typeof buildKit>) {
  const now = new Date(kit.clock());
  return {
    id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    tenantId: OTHER_TENANT,
    scenarioKey: 'one-bad-value',
    state: 'running',
    failure: null,
    incidentId: null,
    sandboxAccountId: '900000000001',
    bucket: 'demo-other-config',
    connectionId: 'demo-900000000001',
    engineState: null,
    hintsOpened: 0,
    startedBy: DANA,
    startedAt: now,
    lastActivityAt: now,
    solvedAt: null,
    endedAt: null,
    endReason: null,
  };
}
