// Specs for the readiness contract behind `/health/ready` (issue #161).
//
// The bug being locked out: `ReadinessIndicator` reported `up` unconditionally, so a
// replica that could not reach Postgres/Redis/NATS still received traffic. These
// specs assert the two properties that fix depends on — a failing dependency turns
// the probe `down` and names itself, and a HANGING dependency does the same rather
// than hanging the probe with it.
import { Test } from '@nestjs/testing';
import { TerminusModule } from '@nestjs/terminus';
import { HealthController, ReadinessIndicator } from '../src/health/health.controller';
import { HealthModule } from '../src/health/health.module';
import {
  DEFAULT_READINESS_TIMEOUT_MS,
  ReadinessCheck,
  ReadinessTimeoutError,
  prismaReadinessCheck,
  runReadinessCheck,
} from '../src/health/readiness';

/** A dependency that answers however the test needs it to. No socket involved. */
function fakeCheck(key: string, probe: () => Promise<void> | void): ReadinessCheck {
  return { key, probe };
}

const ok = (key: string) => fakeCheck(key, () => undefined);
const failing = (key: string, message: string) =>
  fakeCheck(key, () => {
    throw new Error(message);
  });
const hanging = (key: string) => fakeCheck(key, () => new Promise<void>(() => undefined));

/** Boots just the health surface with a given dependency set. */
async function bootWithChecks(checks: ReadinessCheck[], timeoutMs?: number) {
  const moduleRef = await Test.createTestingModule({
    imports: [
      HealthModule.forRootAsync({
        useFactory: () => checks,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
      }),
    ],
  }).compile();
  return {
    controller: moduleRef.get(HealthController),
    close: () => moduleRef.close(),
  };
}

describe('runReadinessCheck', () => {
  it('resolves when the probe resolves', async () => {
    await expect(runReadinessCheck(ok('postgres'), 1_000)).resolves.toBeUndefined();
  });

  it('propagates the probe’s own failure so the reason survives to the payload', async () => {
    await expect(runReadinessCheck(failing('redis', 'ECONNREFUSED'), 1_000)).rejects.toThrow(
      'ECONNREFUSED',
    );
  });

  it('rejects a probe that outlives its deadline instead of waiting for it', async () => {
    // The real-world case: an unreachable dependency does not refuse the connection,
    // it goes quiet. Without the bound, the probe never answers at all.
    await expect(runReadinessCheck(hanging('nats'), 20)).rejects.toBeInstanceOf(
      ReadinessTimeoutError,
    );
  });

  it('names the dependency and the bound it exceeded', async () => {
    await expect(runReadinessCheck(hanging('nats'), 20)).rejects.toThrow(
      /readiness check 'nats' did not answer within 20ms/,
    );
  });

  it('leaves no pending timer behind on the success path', async () => {
    // A leaked handle per probe would fail every Jest run that boots the app, not
    // just this suite — so it is asserted here, at the one place it can be seen.
    const before = process.getActiveResourcesInfo?.().filter((r) => r === 'Timeout').length ?? 0;
    await runReadinessCheck(ok('postgres'), 60_000);
    const after = process.getActiveResourcesInfo?.().filter((r) => r === 'Timeout').length ?? 0;
    expect(after).toBeLessThanOrEqual(before);
  });

  it('defaults to a bound rather than running unbounded', async () => {
    expect(DEFAULT_READINESS_TIMEOUT_MS).toBeGreaterThan(0);
    await expect(runReadinessCheck(ok('postgres'))).resolves.toBeUndefined();
  });
});

describe('prismaReadinessCheck', () => {
  it('pings the real pool with SELECT 1', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ '?column?': 1 }]);
    const check = prismaReadinessCheck({ $queryRaw: queryRaw } as never);

    await check.probe();

    expect(check.key).toBe('postgres');
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(queryRaw.mock.calls[0][0].join('')).toMatch(/SELECT 1/i);
  });

  it('propagates a pool failure so readiness can report it', async () => {
    const check = prismaReadinessCheck({
      $queryRaw: jest.fn().mockRejectedValue(new Error('pool exhausted')),
    } as never);

    await expect(check.probe()).rejects.toThrow('pool exhausted');
  });
});

describe('GET /health/ready', () => {
  it('is up when every declared dependency answers', async () => {
    const { controller, close } = await bootWithChecks([ok('postgres'), ok('redis'), ok('nats')]);

    const result = await controller.ready();

    expect(result.status).toBe('ok');
    expect(Object.keys(result.details)).toEqual(
      expect.arrayContaining(['app', 'postgres', 'redis', 'nats']),
    );
    await close();
  });

  it('is DOWN when a dependency is unreachable — the #161 regression', async () => {
    const { controller, close } = await bootWithChecks([
      ok('postgres'),
      failing('redis', 'ECONNREFUSED 127.0.0.1:6379'),
    ]);

    // Terminus signals a failed check by throwing a 503-carrying error.
    const failure = await controller.ready().then(
      () => undefined,
      (e) => e,
    );

    expect(failure).toBeDefined();
    const payload = failure.getResponse();
    expect(payload.status).toBe('error');
    expect(payload.details.redis.status).toBe('down');
    // The reason must survive into the body — a bare `down` gives an operator nothing.
    expect(payload.details.redis.message).toMatch(/ECONNREFUSED/);
    // A healthy dependency is still reported as healthy, so the body localises the fault.
    expect(payload.details.postgres.status).toBe('up');
    await close();
  });

  it('is DOWN, not hung, when a dependency stops answering', async () => {
    const { controller, close } = await bootWithChecks([hanging('nats')], 20);

    const failure = await controller.ready().then(
      () => undefined,
      (e) => e,
    );

    expect(failure.getResponse().details.nats.status).toBe('down');
    expect(failure.getResponse().details.nats.message).toMatch(/did not answer within 20ms/);
    await close();
  });

  it('reports process readiness only when a service declares no dependencies', async () => {
    // `sandbox-worker` imports HealthModule bare: it has no Postgres, so it must not
    // assert one. This is today's behaviour, preserved.
    const moduleRef = await Test.createTestingModule({ imports: [HealthModule] }).compile();
    const controller = moduleRef.get(HealthController);

    const result = await controller.ready();

    expect(result.status).toBe('ok');
    expect(Object.keys(result.details)).toEqual(['app']);
    await moduleRef.close();
  });
});

describe('GET /health/live', () => {
  it('stays trivial — a dependency outage must not restart every replica', async () => {
    const { controller, close } = await bootWithChecks([failing('redis', 'ECONNREFUSED')]);

    const result = await controller.live();

    expect(result.status).toBe('ok');
    expect(result.details).toEqual({});
    await close();
  });
});

describe('ReadinessIndicator', () => {
  it('exposes no dependency indicators when none are injected', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [TerminusModule],
      providers: [ReadinessIndicator],
    }).compile();

    const indicator = moduleRef.get(ReadinessIndicator);

    expect(indicator.dependencyIndicators()).toHaveLength(0);
    expect(indicator.isReady('app')).toEqual({ app: { status: 'up' } });
    await moduleRef.close();
  });
});
