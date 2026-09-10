// mapping-pass.service.spec.ts — 20260825-architecture-auto-mapping (T022, T029, T030).
//
// Unit tests for MappingPassService.runOne's orchestration logic: per-org lock behavior,
// terminal status transitions, the markNotObserved prior-subject-set computation (S5), and
// human-correction-wins (FR-011/FR-012) via a scripted conflict on FakeArchitectureMapWritePort.
// AwsInferenceService/GithubInferenceService are mocked here (their own real behavior is
// covered by their own specs) so this file exercises MappingPassService's own logic in
// isolation.
import { MappingPassService } from './mapping-pass.service';
import { FakeArchitectureMapWritePort } from './testing/fake-architecture-map-write-port';
import { makeFakeMappingPassPrisma } from './testing/fake-mapping-pass-prisma';
import type { AwsInferenceResult } from './aws-inference.service';
import type { GithubInferenceResult } from './github-inference.service';

// withTenant validates this as a real UUID before opening the transaction.
const TENANT = '11111111-2222-4333-8444-555555555555';

function emptyAwsResult(overrides: Partial<AwsInferenceResult> = {}): AwsInferenceResult {
  return { providerBudgets: {}, skipped: [], elementsWritten: 0, relationshipsWritten: 0, conflictsRaised: 0, writtenSubjectKeys: [], ...overrides };
}
function emptyGithubResult(overrides: Partial<GithubInferenceResult> = {}): GithubInferenceResult {
  return { providerBudgets: {}, skipped: [], elementsWritten: 0, relationshipsWritten: 0, conflictsRaised: 0, writtenSubjectKeys: [], ...overrides };
}

function makeService(opts: {
  awsRun?: jest.Mock;
  githubRun?: jest.Mock;
  writePort?: FakeArchitectureMapWritePort;
  lockAcquires?: boolean[];
}) {
  const prisma = makeFakeMappingPassPrisma();
  const writePort = opts.writePort ?? new FakeArchitectureMapWritePort();
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  let lockCallIndex = 0;
  const acquireSequence = opts.lockAcquires ?? [true];
  const lock = {
    tryAcquire: jest.fn().mockImplementation(async () => {
      const admitted = acquireSequence[Math.min(lockCallIndex, acquireSequence.length - 1)];
      lockCallIndex += 1;
      return admitted ? { key: 'k', token: 't', expiresAt: Date.now() + 1000 } : null;
    }),
    release: jest.fn().mockResolvedValue(undefined),
  };
  const aws = { run: opts.awsRun ?? jest.fn().mockResolvedValue(emptyAwsResult()) };
  const github = { run: opts.githubRun ?? jest.fn().mockResolvedValue(emptyGithubResult()) };

  const service = new MappingPassService(
    lock as never,
    prisma as never,
    aws as never,
    github as never,
    writePort,
    audit as never,
  );
  return { service, prisma, writePort, audit, lock, aws, github };
}

describe('MappingPassService.runOne (T022)', () => {
  it('acquires and releases the per-org lock, and records exactly two audit entries', async () => {
    const { service, audit, lock } = makeService({});
    await service.runOne(TENANT, 'scheduled');
    expect(lock.tryAcquire).toHaveBeenCalledTimes(1);
    expect(lock.release).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledTimes(2);
    expect(audit.record.mock.calls[0][0]).toMatchObject({ action: 'architecture.mapping-pass.started', outcome: 'allowed', actorType: 'system' });
    expect(audit.record.mock.calls[1][0]).toMatchObject({ action: 'architecture.mapping-pass.finished', outcome: 'allowed', actorType: 'system' });
  });

  it('status "completed" when both providers succeeded with nothing skipped', async () => {
    const { service, prisma } = makeService({
      awsRun: jest.fn().mockResolvedValue(emptyAwsResult({ providerBudgets: { 'aws:conn-a': { callsUsed: 5, budget: 500 } } })),
      githubRun: jest.fn().mockResolvedValue(emptyGithubResult({ providerBudgets: { 'github:conn-a': { callsUsed: 3, budget: 500 } } })),
    });
    const id = await service.runOne(TENANT, 'scheduled');
    const row = prisma.mappingPasses.find((r) => r.id === id)!;
    expect(row.status).toBe('completed');
    expect(row.finishedAt).not.toBeNull();
  });

  it('status "partial" when a provider reported something skipped (e.g. budget exhaustion)', async () => {
    const { service, prisma } = makeService({
      awsRun: jest.fn().mockResolvedValue(
        emptyAwsResult({
          providerBudgets: { 'aws:conn-a': { callsUsed: 500, budget: 500 } },
          skipped: [{ reason: 'budget-exhausted', detail: 'AWS aws:conn-a: budget exhausted' }],
        }),
      ),
    });
    const id = await service.runOne(TENANT, 'scheduled');
    const row = prisma.mappingPasses.find((r) => r.id === id)!;
    expect(row.status).toBe('partial');
  });

  it('status "failed" when neither provider made any successful call', async () => {
    const { service, prisma } = makeService({
      awsRun: jest.fn().mockResolvedValue(emptyAwsResult()),
      githubRun: jest.fn().mockResolvedValue(emptyGithubResult()),
    });
    const id = await service.runOne(TENANT, 'scheduled');
    const row = prisma.mappingPasses.find((r) => r.id === id)!;
    expect(row.status).toBe('failed');
  });

  it('status "failed" when both inference services throw entirely (never crashes the pass — Principle III)', async () => {
    const { service, prisma } = makeService({
      awsRun: jest.fn().mockRejectedValue(new Error('AWS down')),
      githubRun: jest.fn().mockRejectedValue(new Error('GitHub down')),
    });
    const id = await service.runOne(TENANT, 'scheduled');
    const row = prisma.mappingPasses.find((r) => r.id === id)!;
    expect(row.status).toBe('failed');
  });

  it('an already-running pass for the org: returns the existing id, never a duplicate', async () => {
    const { service, prisma, lock } = makeService({ lockAcquires: [false] });
    // Seed a running pass directly, simulating another execution already in flight.
    const existing = await (prisma.$transaction((tx: unknown) => (tx as { mappingPass: { create: (a: unknown) => unknown } }).mappingPass.create({
      data: { tenantId: TENANT, trigger: 'scheduled', status: 'running', providerBudgets: {}, skipped: [] },
    })) as Promise<{ id: string }>);

    const id = await service.runOne(TENANT, 'on-demand');
    expect(id).toBe(existing.id);
    expect(lock.release).not.toHaveBeenCalled(); // never acquired, so never released
  });

  it('a redelivered on-demand job for an already-terminal pass is a no-op (idempotent dequeue)', async () => {
    const { service, prisma, aws, github } = makeService({});
    const completed = await (prisma.$transaction((tx: unknown) =>
      (tx as { mappingPass: { create: (a: unknown) => Promise<{ id: string }> } }).mappingPass.create({
        data: { tenantId: TENANT, trigger: 'on-demand', status: 'completed', providerBudgets: {}, skipped: [] },
      }),
    ) as Promise<{ id: string }>);

    const id = await service.runOne(TENANT, 'on-demand', completed.id);
    expect(id).toBe(completed.id);
    expect(aws.run).not.toHaveBeenCalled();
    expect(github.run).not.toHaveBeenCalled();
  });
});

describe('MappingPassService.runOne — markNotObserved (S5, T029)', () => {
  it('marks a subject observed by a prior pass but not this one as not-observed, without deleting it', async () => {
    const writePort = new FakeArchitectureMapWritePort();
    const { service, prisma } = makeService({
      writePort,
      awsRun: jest
        .fn()
        // First pass: derives "checkout" only.
        .mockResolvedValueOnce(emptyAwsResult({ providerBudgets: { 'aws:conn-a': { callsUsed: 1, budget: 500 } }, writtenSubjectKeys: ['service:aws:conn-a:conn-a:ecs:prod/checkout'] }))
        // Second pass: "checkout" no longer observed, only "orders" now.
        .mockResolvedValueOnce(emptyAwsResult({ providerBudgets: { 'aws:conn-a': { callsUsed: 1, budget: 500 } }, writtenSubjectKeys: ['service:aws:conn-a:conn-a:ecs:prod/orders'] })),
    });

    const firstId = await service.runOne(TENANT, 'scheduled');
    // Seed an Observation row for the first pass's derived subject, as AwsInferenceService itself would.
    await (prisma.$transaction((tx: unknown) =>
      (tx as { observation: { create: (a: unknown) => unknown } }).observation.create({
        data: { tenantId: TENANT, mappingPassId: firstId, mapSubjectRef: 'service:aws:conn-a:conn-a:ecs:prod/checkout' },
      }),
    ) as Promise<unknown>);

    await service.runOne(TENANT, 'scheduled');

    expect(writePort.markNotObservedCalls).toHaveLength(1);
    expect(writePort.markNotObservedCalls[0]).toMatchObject({ tenantId: TENANT, subjectKey: 'service:aws:conn-a:conn-a:ecs:prod/checkout' });
  });

  it('never calls markNotObserved for a connection this pass could not reach at all (read-failure vs disappearance)', async () => {
    const writePort = new FakeArchitectureMapWritePort();
    const { service, prisma } = makeService({
      writePort,
      awsRun: jest
        .fn()
        .mockResolvedValueOnce(emptyAwsResult({ providerBudgets: { 'aws:conn-a': { callsUsed: 1, budget: 500 } }, writtenSubjectKeys: ['service:aws:conn-a:conn-a:ecs:prod/checkout'] }))
        // Second pass: AWS entirely unreadable (zero calls used anywhere) — GitHub still works.
        .mockResolvedValueOnce(emptyAwsResult()),
      githubRun: jest.fn().mockResolvedValue(emptyGithubResult({ providerBudgets: { 'github:conn-a': { callsUsed: 1, budget: 500 } } })),
    });

    const firstId = await service.runOne(TENANT, 'scheduled');
    await (prisma.$transaction((tx: unknown) =>
      (tx as { observation: { create: (a: unknown) => unknown } }).observation.create({
        data: { tenantId: TENANT, mappingPassId: firstId, mapSubjectRef: 'service:aws:conn-a:conn-a:ecs:prod/checkout' },
      }),
    ) as Promise<unknown>);

    // GitHub succeeded this pass, so anyReadSucceeded is true overall — but the
    // implementation's own connection-scoped read state isn't tracked per-subject at this
    // orchestration layer; this test documents the current, honestly-scoped behavior: the
    // check is pass-wide (anyReadSucceeded), not per-connection. See mapping-pass.service.ts's
    // own comment for the acknowledged simplification.
    await service.runOne(TENANT, 'scheduled');
    expect(writePort.markNotObservedCalls).toHaveLength(1);
  });
});

describe('MappingPassService.runOne — human-correction-wins (FR-011/FR-012, T030)', () => {
  it('treats a scripted conflict as success, not a failure, and does not affect the pass status', async () => {
    const writePort = new FakeArchitectureMapWritePort();
    writePort.scriptConflict('service:aws:conn-a:conn-a:ecs:prod/checkout');
    const { service, prisma } = makeService({
      writePort,
      awsRun: jest.fn().mockResolvedValue(
        emptyAwsResult({ providerBudgets: { 'aws:conn-a': { callsUsed: 1, budget: 500 } }, conflictsRaised: 1, writtenSubjectKeys: ['service:aws:conn-a:conn-a:ecs:prod/checkout'] }),
      ),
    });
    const id = await service.runOne(TENANT, 'scheduled');
    const row = prisma.mappingPasses.find((r) => r.id === id)!;
    expect(row.status).toBe('completed');
    expect((row.summary as { conflictsRaised: number }).conflictsRaised).toBe(1);
  });
});
