// aws-inference.service.spec.ts — 20260825-architecture-auto-mapping (T023-lite, T024, T036).
//
// Unit test against a stubbed TenantPluginRegistry/SignalsService (never a real LocalStack
// container — research R19/S7) scripted with the fixture topology from
// contracts/aws-inventory-read-operations.md's own Independent Test: two ECS clusters (`prod`
// with service `checkout`, `staging` empty), one load balancer with one target group
// name-matching `checkout`. Also covers T024 (every upsertDerived call carries
// confidenceState 'unconfirmed' and real attestations) and T036 (budget exhaustion).
import { AwsInferenceService } from './aws-inference.service';
import { FakeArchitectureMapWritePort } from './testing/fake-architecture-map-write-port';
import { makeFakeMappingPassPrisma } from './testing/fake-mapping-pass-prisma';
import { newCrossProviderServiceIndex } from './subject-key';

const TENANT = '11111111-2222-4333-8444-555555555555';
const PASS_ID = 'pass-1';

function fixtureInvoke(operation: string, params: Record<string, unknown>) {
  switch (operation) {
    case 'listEcsClusters':
      return { raw: { clusterArns: ['arn:aws:ecs:us-east-1:111122223333:cluster/prod', 'arn:aws:ecs:us-east-1:111122223333:cluster/staging'] } };
    case 'listEcsServices':
      if (params.cluster === 'prod') return { raw: { serviceArns: ['arn:aws:ecs:us-east-1:111122223333:service/prod/checkout'] } };
      return { raw: { serviceArns: [] } };
    case 'listLoadBalancers':
      return { raw: { LoadBalancers: [{ LoadBalancerArn: 'arn:aws:elasticloadbalancing:lb/prod-alb' }] } };
    case 'listTargetGroups':
      return { raw: { TargetGroups: [{ TargetGroupArn: 'arn:aws:elasticloadbalancing:tg/checkout', TargetGroupName: 'checkout' }] } };
    default:
      throw new Error(`unexpected operation in fixture: ${operation}`);
  }
}

function makeService(opts: { budgetAdmits?: boolean; writePort?: FakeArchitectureMapWritePort } = {}) {
  const prisma = makeFakeMappingPassPrisma();
  const writePort = opts.writePort ?? new FakeArchitectureMapWritePort();
  const registry = { listFor: jest.fn().mockResolvedValue([{ source: 'cloudwatch', connectionId: 'conn-a', operations: [], kinds: [] }]) };
  const signals = { invoke: jest.fn().mockImplementation(async (_source: string, operation: string, params: Record<string, unknown>) => fixtureInvoke(operation, params)) };
  const rateWindow = { tryAcquire: jest.fn().mockResolvedValue(opts.budgetAdmits ?? true) };
  const service = new AwsInferenceService(registry as never, signals as never, rateWindow as never, prisma as never, writePort);
  return { service, prisma, writePort, registry, signals, rateWindow };
}

describe('AwsInferenceService.run (T023-lite: fixture topology)', () => {
  it('derives the checkout ECS service and its target-group relationship from the fixture topology', async () => {
    const { service, writePort } = makeService();
    const index = newCrossProviderServiceIndex();
    const result = await service.run(TENANT, PASS_ID, index);

    expect(result.elementsWritten).toBe(1); // the "checkout" ECS service
    expect(result.relationshipsWritten).toBe(1); // target group "checkout" -> service "checkout" (exact name match)
    expect(writePort.upsertCalls).toHaveLength(2);
    expect(index.get('checkout')).toBeDefined();
  });

  it('every upsertDerived call carries confidenceState "unconfirmed" and a non-empty attestations array referencing a real Observation id (T024, FR-005/FR-009)', async () => {
    const { service, writePort, prisma } = makeService();
    await service.run(TENANT, PASS_ID, newCrossProviderServiceIndex());

    for (const call of writePort.upsertCalls) {
      expect(call.confidenceState).toBe('unconfirmed');
      expect(call.attestations.length).toBeGreaterThan(0);
      for (const attestation of call.attestations) {
        expect(attestation.mappingPassId).toBe(PASS_ID);
        expect(prisma.observations.some((o) => o.id === attestation.observationId)).toBe(true);
      }
    }
  });

  it('records provider budgets keyed per-connection, not per-organization-per-provider (M5)', async () => {
    const { service } = makeService();
    const result = await service.run(TENANT, PASS_ID, newCrossProviderServiceIndex());
    expect(Object.keys(result.providerBudgets)).toEqual(['aws:conn-a']);
    expect(result.providerBudgets['aws:conn-a'].callsUsed).toBeGreaterThan(0);
  });
});

describe('AwsInferenceService.run — budget exhaustion (FR-017, T036)', () => {
  it('stops reading and records a skipped entry when the budget is exhausted, without throwing', async () => {
    const { service, writePort } = makeService({ budgetAdmits: false });
    const result = await service.run(TENANT, PASS_ID, newCrossProviderServiceIndex());

    expect(result.skipped.length).toBeGreaterThan(0);
    expect(result.skipped[0].reason).toBe('budget-exhausted');
    expect(writePort.upsertCalls).toHaveLength(0);
  });
});

describe('AwsInferenceService.run — provider read failure (FR-007)', () => {
  it('a partial (failed) read is recorded in skipped and does not abort the rest of the pass', async () => {
    const prisma = makeFakeMappingPassPrisma();
    const writePort = new FakeArchitectureMapWritePort();
    const registry = { listFor: jest.fn().mockResolvedValue([{ source: 'cloudwatch', connectionId: 'conn-a', operations: [], kinds: [] }]) };
    const signals = {
      invoke: jest.fn().mockImplementation(async (_source: string, operation: string) => {
        if (operation === 'listEcsClusters') return { partial: true, error: 'AccessDenied: ecs:ListClusters' };
        return fixtureInvoke(operation, {});
      }),
    };
    const rateWindow = { tryAcquire: jest.fn().mockResolvedValue(true) };
    const service = new AwsInferenceService(registry as never, signals as never, rateWindow as never, prisma as never, writePort);

    const result = await service.run(TENANT, PASS_ID, newCrossProviderServiceIndex());
    expect(result.skipped.some((s) => s.reason === 'provider-read-failed')).toBe(true);
    expect(result.elementsWritten).toBe(0); // no ECS services could be enumerated
  });
});
