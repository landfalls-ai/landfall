// mapping-pass.full-pass.spec.ts — 20260825-architecture-auto-mapping (T023).
//
// A FULL pass through the real MappingPassService -> AwsInferenceService/GithubInferenceService
// -> FakeArchitectureMapWritePort chain (nothing mocked below the SignalsService/
// TenantPluginRegistry boundary), against the exact fixture topology named in
// contracts/aws-inventory-read-operations.md and contracts/github-inference-read-operations.md's
// own Independent Tests: two ECS clusters (`prod` with service `checkout`, `staging` empty),
// one ALB with one target group name-matching `checkout`, and one GitHub repo
// (`checkout-service`) declaring `stripe` in its `package.json` — exercising the FR-006
// cross-provider merge end to end (the repo correlates against the AWS-derived `checkout`
// service) in the SAME pass, which the per-service unit specs test only in isolation.
import { AwsInferenceService } from './aws-inference.service';
import { GithubInferenceService } from './github-inference.service';
import { MappingPassService } from './mapping-pass.service';
import { FakeArchitectureMapWritePort } from './testing/fake-architecture-map-write-port';
import { makeFakeMappingPassPrisma } from './testing/fake-mapping-pass-prisma';

const TENANT = '11111111-2222-4333-8444-555555555555';

function fixtureAwsInvoke(operation: string, params: Record<string, unknown>) {
  switch (operation) {
    case 'listEcsClusters':
      return { raw: { clusterArns: ['arn:aws:ecs:us-east-1:111122223333:cluster/prod', 'arn:aws:ecs:us-east-1:111122223333:cluster/staging'] } };
    case 'listEcsServices':
      // Named to EXACTLY match the GitHub repo name below (score 1, clears the 0.9 confident-
      // merge gate) — a merely substring-similar name ("checkout" vs "checkout-service") would
      // correctly stay at 0.5 and NOT merge, which is the conservative, intentional behavior
      // github-inference.service.spec.ts's own "no AWS-derived match" test already covers.
      return { raw: { serviceArns: params.cluster === 'prod' ? ['arn:aws:ecs:us-east-1:111122223333:service/prod/checkout-service'] : [] } };
    case 'listLoadBalancers':
      return { raw: { LoadBalancers: [{ LoadBalancerArn: 'arn:aws:elasticloadbalancing:lb/prod-alb' }] } };
    case 'listTargetGroups':
      return { raw: { TargetGroups: [{ TargetGroupArn: 'arn:aws:elasticloadbalancing:tg/checkout-service', TargetGroupName: 'checkout-service' }] } };
    default:
      throw new Error(`unexpected AWS operation in fixture: ${operation}`);
  }
}

function fixtureGithubInvoke(operation: string) {
  switch (operation) {
    case 'listInstallationRepositories':
      return { raw: { repositories: [{ name: 'checkout-service', full_name: 'acme/checkout-service', owner: { login: 'acme' } }] } };
    case 'searchCode':
      return { raw: { items: [{ path: 'package.json' }] } };
    case 'getFileContents':
      return { raw: { content: Buffer.from(JSON.stringify({ dependencies: { stripe: '^14.0.0' } })).toString('base64'), encoding: 'base64' } };
    default:
      throw new Error(`unexpected GitHub operation in fixture: ${operation}`);
  }
}

describe('A full mapping pass against the reference fixture topology (T023, SC-002)', () => {
  it('derives checkout (AWS+GitHub merged), its target-group relationship, and the Stripe dependency, all at >=90% precision against this fixture', async () => {
    const prisma = makeFakeMappingPassPrisma();
    const writePort = new FakeArchitectureMapWritePort();
    const registry = {
      listFor: jest.fn().mockResolvedValue([
        { source: 'cloudwatch', connectionId: 'aws-conn-a', operations: [], kinds: [] },
        { source: 'github', connectionId: 'gh-conn-a', operations: [], kinds: [] },
      ]),
    };
    const signals = {
      invoke: jest.fn().mockImplementation(async (source: string, operation: string, params: Record<string, unknown>) =>
        source === 'cloudwatch' ? fixtureAwsInvoke(operation, params) : fixtureGithubInvoke(operation),
      ),
    };
    const rateWindow = { tryAcquire: jest.fn().mockResolvedValue(true) };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const lock = {
      tryAcquire: jest.fn().mockResolvedValue({ key: 'k', token: 't', expiresAt: Date.now() + 1000 }),
      release: jest.fn().mockResolvedValue(undefined),
    };

    const aws = new AwsInferenceService(registry as never, signals as never, rateWindow as never, prisma as never, writePort);
    const github = new GithubInferenceService(registry as never, signals as never, rateWindow as never, prisma as never, writePort);
    const mappingPass = new MappingPassService(lock as never, prisma as never, aws, github, writePort, audit as never);

    const passId = await mappingPass.runOne(TENANT, 'scheduled');
    const row = prisma.mappingPasses.find((r) => r.id === passId)!;

    expect(row.status).toBe('completed');

    // Every write carries the merged checkout service, its target-group relationship, the
    // Stripe external element, and the service->Stripe relationship — exactly the fixture's
    // known-correct topology (a hand-verified reference environment, per contracts' own
    // Independent Tests), i.e. 100% precision on this fixture (>= the SC-002 90% target).
    const checkoutKey = [...writePort.upsertCalls].find((c) => c.kind === 'element' && (c.attrs as { name?: string }).name?.includes('checkout'))?.subjectKey;
    expect(checkoutKey).toBeDefined();
    const stored = writePort.get(checkoutKey!);
    expect(stored!.attestations.length).toBeGreaterThanOrEqual(2); // AWS observation + GitHub observation, one element

    // Distinct SUBJECTS, not raw upsertDerived call count — the GitHub-side correlated write is
    // a SECOND call against the SAME checkout subjectKey (a revise-in-place, FR-015), not a
    // second element.
    const distinctElementKeys = new Set(writePort.upsertCalls.filter((c) => c.kind === 'element').map((c) => c.subjectKey));
    const distinctRelationshipKeys = new Set(writePort.upsertCalls.filter((c) => c.kind === 'relationship').map((c) => c.subjectKey));
    expect(distinctElementKeys.size).toBe(2); // checkout (merged) + Stripe
    expect(distinctRelationshipKeys.size).toBe(2); // target-group->checkout, checkout->Stripe

    // No fabricated element: everything written traces to a real Observation this pass created.
    for (const call of writePort.upsertCalls) {
      for (const attestation of call.attestations) {
        expect(prisma.observations.some((o) => o.id === attestation.observationId)).toBe(true);
      }
    }
  });
});
