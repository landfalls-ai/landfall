// Specs for the single-owner ScheduledJob registry
// (specs/20260906-202137-pluggable-core, research R11, spec US2 scenario 3; T056).
//
// What is locked out: two processes that both own a role running one job at the
// same time, a process running a job it does not own, and a job failure leaking
// out of a cron tick or leaving the lock held. Each "process" here is one Nest
// testing module with its own registry; all of them share one in-memory lock,
// the way real processes share one Redis. `fireNow` drives the registry
// directly, so no cron timer is waited on.
import { Injectable } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test, type TestingModule } from '@nestjs/testing';
import { AppConfigService, type BackgroundRole } from '@landfall/config';
import { DISTRIBUTED_LOCK, InMemoryDistributedLock, type DistributedLock } from '@landfall/kv';
import { ScheduledJobProvider } from '../src/schedule/decorator';
import { ScheduledJobRegistry, jobLockKey } from '../src/schedule/registry';
import type { ScheduledJob } from '../src/schedule/scheduled-job';

/** Shared across every "process" in a test, like a run counter in a database would be. */
const runs = { count: 0 };
/** When set, the job's run() awaits it — lets a test hold the lock deliberately. */
let gate: Promise<void> | null = null;
let failWith: Error | null = null;

/** Never fires on its own during a test: once a year, at midnight on Jan 1. */
const YEARLY = '0 0 1 1 *';

@Injectable()
@ScheduledJobProvider()
class SweepJob implements ScheduledJob {
  readonly name = 'test-sweep';
  readonly cron = YEARLY;
  readonly ownedBy: BackgroundRole = 'sweeps';
  async run(): Promise<void> {
    runs.count += 1;
    if (gate) await gate;
    if (failWith) throw failWith;
  }
}

/** A provider that is decorated but does NOT implement the contract. */
@Injectable()
@ScheduledJobProvider()
class NotAJob {
  readonly name = 'not-a-job';
}

interface Proc {
  moduleRef: TestingModule;
  registry: ScheduledJobRegistry;
}

/** Boots one "process": a root module with the job, a registry, and the given ownership. */
async function bootProcess(
  lock: DistributedLock,
  runsRole: boolean,
  jobs: Array<new () => unknown> = [SweepJob],
): Promise<Proc> {
  const moduleRef = await Test.createTestingModule({
    imports: [DiscoveryModule],
    providers: [
      ...jobs,
      SchedulerRegistry,
      ScheduledJobRegistry,
      { provide: DISTRIBUTED_LOCK, useValue: lock },
      { provide: AppConfigService, useValue: { runsBackgroundRole: () => runsRole } },
    ],
  }).compile();
  await moduleRef.init();
  return { moduleRef, registry: moduleRef.get(ScheduledJobRegistry) };
}

describe('ScheduledJobRegistry', () => {
  const opened: Proc[] = [];
  let lock: InMemoryDistributedLock;

  beforeEach(() => {
    runs.count = 0;
    gate = null;
    failWith = null;
    lock = new InMemoryDistributedLock({ nodeEnv: 'test' });
  });

  afterEach(async () => {
    for (const p of opened.splice(0)) await p.moduleRef.close();
  });

  it('discovers a decorated provider and registers it with the scheduler when the role runs here', async () => {
    const p = await bootProcess(lock, true);
    opened.push(p);
    const scheduler = p.moduleRef.get(SchedulerRegistry);
    expect(scheduler.doesExist('cron', 'test-sweep')).toBe(true);
    expect(scheduler.getCronJob('test-sweep').running).toBe(true);
    expect(p.registry.states()).toEqual([
      { name: 'test-sweep', cron: YEARLY, ownedBy: 'sweeps', ownedHere: true },
    ]);
  });

  it('two owners sharing one lock: the job runs once, the other records skipped-lock', async () => {
    const a = await bootProcess(lock, true);
    const b = await bootProcess(lock, true);
    opened.push(a, b);

    let open!: () => void;
    gate = new Promise<void>((resolve) => (open = resolve));

    const firstFire = a.registry.fireNow('test-sweep');
    // Let A reach the lock and enter run() before B ticks.
    await new Promise((r) => setImmediate(r));
    const secondFire = b.registry.fireNow('test-sweep');
    expect(await secondFire).toBe('skipped-lock');

    open();
    expect(await firstFire).toBe('ran');
    expect(runs.count).toBe(1);

    const [aState] = a.registry.states();
    const [bState] = b.registry.states();
    expect(aState.lastResult).toBe('ran');
    expect(aState.lastRunAt).toEqual(expect.any(String));
    expect(bState.lastResult).toBe('skipped-lock');
    // The lock is released after the run: the next tick may acquire it.
    expect(await lock.tryAcquire(jobLockKey('test-sweep'), 1_000)).not.toBeNull();
  });

  it('a process that does not run the role records deferred, registers nothing, never runs', async () => {
    const p = await bootProcess(lock, false);
    opened.push(p);
    const scheduler = p.moduleRef.get(SchedulerRegistry);
    expect(scheduler.doesExist('cron', 'test-sweep')).toBe(false);
    expect(p.registry.states()).toEqual([
      { name: 'test-sweep', cron: YEARLY, ownedBy: 'sweeps', ownedHere: false, lastResult: 'deferred' },
    ]);
    expect(await p.registry.fireNow('test-sweep')).toBe('deferred');
    expect(runs.count).toBe(0);
    expect(p.registry.states()[0].lastRunAt).toBeUndefined();
  });

  it('a throwing job records failed with the message and releases the lock', async () => {
    const p = await bootProcess(lock, true);
    opened.push(p);
    failWith = new Error('boom');

    await expect(p.registry.fireNow('test-sweep')).resolves.toBe('failed');
    const [state] = p.registry.states();
    expect(state.lastResult).toBe('failed');
    expect(state.lastError).toBe('boom');
    const probe = await lock.tryAcquire(jobLockKey('test-sweep'), 1_000);
    expect(probe).not.toBeNull();
    await lock.release(probe!);

    // And a later successful run clears the error.
    failWith = null;
    expect(await p.registry.fireNow('test-sweep')).toBe('ran');
    expect(p.registry.states()[0].lastError).toBeUndefined();
  });

  it('never throws out of a fire, even for an unknown job', async () => {
    const p = await bootProcess(lock, true);
    opened.push(p);
    await expect(p.registry.fireNow('no-such-job')).resolves.toBe('failed');
  });

  it('refuses a decorated provider that does not implement ScheduledJob', async () => {
    await expect(bootProcess(lock, true, [NotAJob])).rejects.toThrow(/does not implement ScheduledJob/);
  });

  it('stops and removes its cron jobs on module destroy', async () => {
    const p = await bootProcess(lock, true);
    const scheduler = p.moduleRef.get(SchedulerRegistry);
    const job = scheduler.getCronJob('test-sweep');
    await p.moduleRef.close();
    expect(job.running).toBe(false);
    expect(scheduler.doesExist('cron', 'test-sweep')).toBe(false);
  });
});
