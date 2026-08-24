// background-roles.integration-spec.ts — 20260825-service-extraction-roadmap
// US4 (T020): BACKGROUND_ROLES ownership semantics against a real stack.
//
//   'none'   → the API process runs NO relay tick and NO sweep bodies.
//   role list → the worker process runs exactly those.
//   unset    → legacy; covered implicitly by the ENTIRE pre-existing
//              integration suite, which boots without the variable and
//              depends on in-process relay/reactors (e.g. chat-reaction,
//              org-memory extraction specs would all hang without it).
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { startStack, type IntegrationStack } from './bootstrap';
import { OutboxRelayWorker } from '@landfall/events';
import { EscalationSweepService } from '../../src/oncall/escalation-sweep.service';
import { SloEvaluatorService } from '../../src/slo/slo-evaluator.service';
// WorkerAppModule is require()d lazily inside beforeAll, NEVER top-level:
// importing it evaluates AppConfigModule.forRoot(), which snapshots AND
// writes schema defaults back into process.env BEFORE startStack has set the
// container URLs/secrets — poisoning every `??=` in bootstrap.ts (the same
// reason bootstrap defers require('../../src/app.module')).

describe('BACKGROUND_ROLES ownership (US4) integration', () => {
  let stack: IntegrationStack;
  let worker: INestApplication;

  beforeAll(async () => {
    process.env.BACKGROUND_ROLES = 'none';
    stack = await startStack();
  }, 240_000);

  afterAll(async () => {
    delete process.env.BACKGROUND_ROLES;
    await worker?.close();
    await stack?.app?.close();
  });

  it("'none' leaves the relay un-started in the API process", () => {
    const relay = stack.app.get(OutboxRelayWorker) as unknown as { timer?: unknown };
    expect(relay.timer).toBeUndefined();
  });

  it("'none' makes sweep ticks return without doing any work", async () => {
    const { PrismaService } = await import('@landfall/persistence');
    const prisma = stack.app.get(PrismaService);
    const spy = jest.spyOn(prisma, '$queryRaw');
    await stack.app.get(EscalationSweepService).sweep();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();

    // slo-evaluator: the role guard sits BEFORE its cluster single-flight, so
    // a 'none' process never even contends for the flight lock.
    await expect(stack.app.get(SloEvaluatorService).evaluateAll()).resolves.toBeUndefined();
  });

  it('a role-bearing worker process runs the same sweeps', async () => {
    process.env.BACKGROUND_ROLES = 'relay,sweeps';
    const { WorkerAppModule } =
      require('../../src/worker/worker-app.module') as typeof import('../../src/worker/worker-app.module');
    const mod = await Test.createTestingModule({ imports: [WorkerAppModule] }).compile();
    worker = mod.createNestApplication();
    await worker.init();

    const relay = worker.get(OutboxRelayWorker) as unknown as { timer?: unknown };
    expect(relay.timer).toBeDefined();

    const { PrismaService } = await import('@landfall/persistence');
    const prisma = worker.get(PrismaService);
    const spy = jest.spyOn(prisma, '$queryRaw');
    // The db-push test schema lacks migration 0012's SECURITY DEFINER
    // discovery function, so the sweep's own query rejects here — irrelevant:
    // the assertion is that the role guard LET IT RUN (the query was issued),
    // the exact mirror of the 'none' case above.
    await worker
      .get(EscalationSweepService)
      .sweep()
      .catch(() => undefined);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  }, 240_000);
});
