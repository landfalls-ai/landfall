// github-inference.service.spec.ts — 20260825-architecture-auto-mapping (T023-lite: FR-006
// cross-provider merge; contracts/github-inference-read-operations.md's own Independent Test).
//
// Unit test against a stubbed TenantPluginRegistry/SignalsService (research R2: no new GitHub
// operations, so no LocalStack/live-API concern applies here at all). Covers: (1) a repo
// correlating against an already-derived AWS service (data-model.md §2a, found during
// `/speckit.analyze`) accumulates as a SECOND attestation on the SAME subject, not a second
// element; (2) a manifest-declared vendor dependency (Stripe) is derived as an external
// element plus a depends-on relationship; (3) budget exhaustion.
import { GithubInferenceService } from './github-inference.service';
import { FakeArchitectureMapWritePort } from './testing/fake-architecture-map-write-port';
import { makeFakeMappingPassPrisma } from './testing/fake-mapping-pass-prisma';
import { awsEcsServiceKey, newCrossProviderServiceIndex, recordAwsService } from './subject-key';

const TENANT = '11111111-2222-4333-8444-555555555555';
const PASS_ID = 'pass-1';

function packageJsonFixture(deps: Record<string, string>): { content: string; encoding: string } {
  return { content: Buffer.from(JSON.stringify({ dependencies: deps })).toString('base64'), encoding: 'base64' };
}

function makeService(opts: { budgetAdmits?: boolean; writePort?: FakeArchitectureMapWritePort } = {}) {
  const prisma = makeFakeMappingPassPrisma();
  const writePort = opts.writePort ?? new FakeArchitectureMapWritePort();
  const registry = { listFor: jest.fn().mockResolvedValue([{ source: 'github', connectionId: 'gh-conn-a', operations: [], kinds: [] }]) };
  const signals = {
    invoke: jest.fn().mockImplementation(async (_source: string, operation: string) => {
      switch (operation) {
        case 'listInstallationRepositories':
          return { raw: { repositories: [{ name: 'checkout-service', full_name: 'acme/checkout-service', owner: { login: 'acme' } }] } };
        case 'searchCode':
          // Both the manifest search and the weak-evidence search share this stub — the
          // manifest search wants { items: [{ path }] }, which this also satisfies for the
          // weak-evidence search (it only reads path/name).
          return { raw: { items: [{ path: 'package.json' }] } };
        case 'getFileContents':
          return { raw: packageJsonFixture({ stripe: '^14.0.0' }) };
        default:
          throw new Error(`unexpected operation in fixture: ${operation}`);
      }
    }),
  };
  const rateWindow = { tryAcquire: jest.fn().mockResolvedValue(opts.budgetAdmits ?? true) };
  const service = new GithubInferenceService(registry as never, signals as never, rateWindow as never, prisma as never, writePort);
  return { service, prisma, writePort, registry, signals, rateWindow };
}

describe('GithubInferenceService.run — cross-provider attestation merging (FR-006, data-model.md §2a)', () => {
  it('a repo whose name confidently matches an AWS-derived service reuses that subjectKey (a second attestation, not a second element)', async () => {
    const { service, writePort } = makeService();
    const index = newCrossProviderServiceIndex();
    const awsKey = awsEcsServiceKey({ connectionId: 'aws-conn-a' }, 'prod', 'checkout-service');
    recordAwsService(index, 'checkout-service', awsKey);

    await service.run(TENANT, PASS_ID, index);

    const stored = writePort.get(awsKey);
    expect(stored).toBeDefined();
    // One attestation from this GitHub-side write, accumulated onto the AWS-derived element —
    // never a second, GitHub-namespaced element for the same real service.
    expect(stored!.attestations.length).toBeGreaterThan(0);
    // 3 distinct subjects: the merged service element, the Stripe external element, and the
    // service->Stripe relationship (each upsertDerived call is its own subject in the fake).
    expect(writePort.distinctSubjectCount).toBe(3);
  });

  it('mints its own GitHub-only key when no AWS-derived match exists (Edge Case: checked-in but abandoned)', async () => {
    const { service, writePort } = makeService();
    await service.run(TENANT, PASS_ID, newCrossProviderServiceIndex()); // empty index — no AWS correlation possible

    const serviceElements = writePort.upsertCalls.filter((c) => c.kind === 'element' && (c.attrs as { elementType?: string }).elementType === 'service');
    expect(serviceElements).toHaveLength(1);
    expect(serviceElements[0].subjectKey).toContain('service:github:');
  });
});

describe('GithubInferenceService.run — manifest-declared vendor dependency (contracts/github-inference-read-operations.md rule 1)', () => {
  it('derives an external Stripe element and a depends-on relationship from a package.json dependency', async () => {
    const { service, writePort } = makeService();
    await service.run(TENANT, PASS_ID, newCrossProviderServiceIndex());

    const extElement = writePort.upsertCalls.find((c) => c.kind === 'element' && (c.attrs as { vendor?: string }).vendor === 'stripe');
    expect(extElement).toBeDefined();
    expect(extElement!.confidenceState).toBe('unconfirmed');
    const relationship = writePort.upsertCalls.find((c) => c.kind === 'relationship');
    expect(relationship).toBeDefined();
  });
});

describe('GithubInferenceService.run — budget exhaustion (FR-017, T036)', () => {
  it('stops reading and records a skipped entry when the budget is exhausted, without throwing', async () => {
    const { service, writePort } = makeService({ budgetAdmits: false });
    const result = await service.run(TENANT, PASS_ID, newCrossProviderServiceIndex());

    expect(result.skipped.length).toBeGreaterThan(0);
    expect(result.skipped[0].reason).toBe('budget-exhausted');
    expect(writePort.upsertCalls).toHaveLength(0);
  });
});
