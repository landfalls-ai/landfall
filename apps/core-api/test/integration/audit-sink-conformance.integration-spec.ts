// audit-sink-conformance.integration-spec.ts — runs @landfall/observability's
// shared AuditSink conformance battery against the real, DI-wired
// PostgresAuditSink on Testcontainers Postgres (pluggable-core T115;
// plugin-contract §5: production implementations run the suite in the
// integration project against the real backing service).
//
// `freshTenant` creates a REAL organization over HTTP (the audit row's
// `tenant_id` is a foreign key and the write runs under RLS), the way the CXI
// precedent (postgres-context-driver-conformance.integration-spec.ts) does.
// `readChain` reads the table the way the other audit specs do, inside
// `withTenant`, in uuid7 `id` order — the order `verifyAuditChain` walks.
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { withTenant } from '@landfall/persistence';
import {
  AUDIT_SINK,
  AuditService,
  PostgresAuditSink,
  verifyAuditChain,
  type AuditChainEntry,
  type AuditSink,
} from '@landfall/observability';
import { runAuditSinkConformance, type AuditSinkConformanceHarness } from '@landfall/observability/conformance';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('PostgresAuditSink conformance (Testcontainers Postgres)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let sink: PostgresAuditSink;
  let token: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    sink = stack.app.get(PostgresAuditSink);
    token = await onboardUser(stack.app, 'audit-sink-conformance@example.com');
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  async function freshTenant(): Promise<string> {
    const slug = `audit-conf-${randomUUID().slice(0, 8)}`;
    const res = await request(server)
      .post('/onboarding/organizations')
      .set({ Authorization: `Bearer ${token}` })
      .send({ name: `Audit Conformance ${slug}`, slug })
      .expect(201);
    return res.body.id as string;
  }

  function readChain(tenantId: string): Promise<AuditChainEntry[]> {
    return withTenant(stack.prisma, tenantId, (tx) =>
      tx.auditLogEntry.findMany({ where: { tenantId }, orderBy: { id: 'asc' } }),
    );
  }

  const harness: AuditSinkConformanceHarness = {
    get sink(): AuditSink {
      return sink;
    },
    freshTenant,
    readChain,
  };

  runAuditSinkConformance(() => harness);

  it('is the sink AUDIT_SINK resolves to by default, and AuditService writes through it', async () => {
    expect(stack.app.get<AuditSink>(AUDIT_SINK)).toBe(sink);
    expect(stack.app.get(AuditService).sinkName).toBe('postgres');
    expect(sink.capabilities()).toEqual({ hashChained: true, verifiable: true });

    const tenantId = await freshTenant();
    const before = await readChain(tenantId);
    await stack.app.get(AuditService).record({ tenantId, actorType: 'system', actorId: 'spec', action: 'audit.via.service', outcome: 'allowed' });
    const after = await readChain(tenantId);
    expect(after).toHaveLength(before.length + 1);
    expect(after[after.length - 1].action).toBe('audit.via.service');
  });

  it('the real verifyAuditChain (Prisma walk) agrees with the suite on a chain this sink wrote', async () => {
    const tenantId = await freshTenant();
    for (let i = 0; i < 3; i += 1) {
      await sink.record({ tenantId, actorType: 'human', actorId: 'u-1', action: `walk.${i}`, outcome: 'allowed', metadata: { i } });
    }
    await expect(verifyAuditChain(stack.prisma, tenantId)).resolves.toEqual({ ok: true });
  });
});
