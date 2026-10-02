// practice-tick.job.spec.ts — Demo sandbox (specs/20261002-124029-practice-rooms).
//
// The job that keeps every demo's simulation live: which tenants it visits, what it
// does with a run that is preparing, running, or whose feature was switched off,
// and that one organization's failure never stops another's.
import { Prisma } from '@landfall/persistence';
import { OFF_LOOK_EVERY, PRACTICE_TICK_CRON, PracticeTickJob } from './practice-tick.job';
import { PREPARING_LIMIT_MS } from './practice-runs.service';
import { DANA, OTHER_TENANT, SLUG, TENANT, buildKit, startAndSettle, tombstoneOf, type Kit } from './testing/practice-test-kit';

function job(kit: Kit, opts: { tenantIds?: string[]; enabledAnywhere?: boolean; discovery?: 'function' | 'missing' | 'broken' } = {}) {
  const queryRaw = jest.fn(async () => {
    if (opts.discovery === 'missing') {
      throw new Prisma.PrismaClientKnownRequestError('function does not exist', { code: 'P2010', clientVersion: 'test', meta: { code: '42883' } });
    }
    if (opts.discovery === 'broken') throw new Error('connection reset');
    return (opts.tenantIds ?? [TENANT]).map((tenant_id) => ({ tenant_id }));
  });
  const findMany = jest.fn(async () => [{ tenantId: TENANT }]);
  const prisma = { $queryRaw: queryRaw, practiceRun: { findMany } };
  const config = { practiceEnabledAnywhere: opts.enabledAnywhere ?? true };
  return { job: new PracticeTickJob(prisma as never, config as never, kit.service), queryRaw, findMany };
}

describe('PracticeTickJob', () => {
  it('is a sweeps job on a twenty-second cron', () => {
    const { job: j } = job(buildKit());
    expect(j.name).toBe('practice-tick');
    expect(j.cron).toBe('*/20 * * * * *');
    expect(PRACTICE_TICK_CRON).toBe(j.cron);
    expect(j.ownedBy).toBe('sweeps');
  });

  it('ticks every running demo of every tenant it finds', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    const before = (kit.row(started.id).engineState as { lastLogMs: number }).lastLogMs;
    const { job: j, queryRaw } = job(kit);
    await j.run();
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(kit.engine.tick).toHaveBeenCalledTimes(1);
    expect((kit.row(started.id).engineState as { lastLogMs: number }).lastLogMs).toBeGreaterThanOrEqual(before);
    expect(kit.row(started.id).state).toBe('running');
  });

  it('leaves a run that is still preparing alone until two minutes have passed, then fails it and cleans up', async () => {
    const kit = buildKit();
    let release!: () => void;
    kit.gate.hold = new Promise<void>((resolve) => (release = resolve));
    const view = await kit.service.start(SLUG, TENANT, DANA, 'one-bad-value');
    const startedAt = kit.row(view.id).startedAt.getTime();
    const { job: j } = job(kit);

    await j.tickTenant(TENANT, startedAt + PREPARING_LIMIT_MS - 1_000);
    expect(kit.row(view.id).state).toBe('preparing');

    await j.tickTenant(TENANT, startedAt + PREPARING_LIMIT_MS);
    expect(kit.row(view.id)).toMatchObject({ state: 'failed', failure: 'Building the sandbox took too long. Try again in a minute.', endReason: 'failed' });
    expect(kit.engine.cleanup).toHaveBeenCalled();
    expect(kit.engine.tick).not.toHaveBeenCalled();

    // The slow build finishing later does not bring the run back.
    release();
    await kit.service.settled(view.id);
    expect(kit.row(view.id).state).toBe('failed');
    expect(kit.ingestPractice).not.toHaveBeenCalled();
  });

  it('ends a demo whose organization had the feature switched off, and releases its sandbox', async () => {
    let enabled = true;
    const kit = buildKit({ enabled: () => enabled });
    const started = await startAndSettle(kit);
    enabled = false;
    const { job: j } = job(kit);
    await j.run();
    expect(kit.row(started.id)).toMatchObject({ state: 'ended', endReason: 'disabled' });
    expect(kit.connections).toEqual([tombstoneOf(kit.row(started.id))]);
    expect(kit.engine.tick).not.toHaveBeenCalled();
  });

  it('with the feature off for everybody it looks for leftovers only every fifteenth fire', async () => {
    const kit = buildKit({ enabled: () => false });
    const { job: j, queryRaw } = job(kit, { enabledAnywhere: false, tenantIds: [] });
    for (let i = 0; i < OFF_LOOK_EVERY * 2; i += 1) await j.run();
    expect(queryRaw).toHaveBeenCalledTimes(2);
  });

  it('one tenant failing does not stop the next', async () => {
    const kit = buildKit();
    const started = await startAndSettle(kit);
    const { job: j } = job(kit, { tenantIds: [OTHER_TENANT, TENANT] });
    const activeRuns = jest.spyOn(kit.service, 'activeRuns');
    activeRuns.mockRejectedValueOnce(new Error('tenant database error'));
    await expect(j.run()).resolves.toBeUndefined();
    expect(activeRuns).toHaveBeenCalledTimes(2);
    expect(kit.engine.tick).toHaveBeenCalledTimes(1);
    expect(kit.row(started.id).state).toBe('running');
  });

  it('falls back to a direct read where the discovery function does not exist, and gives up quietly on any other error', async () => {
    const kit = buildKit();
    await startAndSettle(kit);
    const missing = job(kit, { discovery: 'missing' });
    await missing.job.run();
    expect(missing.findMany).toHaveBeenCalledTimes(1);
    expect(kit.engine.tick).toHaveBeenCalledTimes(1);

    const broken = job(kit, { discovery: 'broken' });
    await expect(broken.job.run()).resolves.toBeUndefined();
    expect(broken.findMany).not.toHaveBeenCalled();
    expect(kit.engine.tick).toHaveBeenCalledTimes(1);
  });
});
