// business-impact.integration-spec.ts — specs/20261017-business-process-impact.
// Real Postgres (FORCE RLS under the least-privilege role) + the full app with BUSINESS_IMPACT_ENABLED=true.
// What a mock would report as passing and the real thing would not: the migration, tenant isolation of the new
// table, the admin gate, the server-only report event, and "the diagnosis agent's architecture context does not
// change when a process catalog exists".
//
// Not covered here (covered by unit specs instead): the MCP OAuth handshake that carries the manager brief. The
// brief's section and paragraph rules are in libs/mcp-gateway/test/brief-business-impact.spec.ts, and the
// IncidentReader hook is a single call to the same service this spec drives over HTTP.
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { ARCHITECTURE_RELEVANCE_PORT, type ArchitectureRelevancePort } from '@landfall/architecture-map';
import { Prisma, PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { startLocalStack, type StartedLocalStack } from '@landfall/testing';
import { BusinessImpactService } from '../../src/business-impact/business-impact.service';
import { McpIncidentReader } from '../../src/mcp-gateway/incident-reader';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';

describe('Business-process impact (flag on)', () => {
  jest.setTimeout(300_000);

  let localstack: StartedLocalStack;
  let stack: IntegrationStack;
  let server: Server;
  let adminToken: string;
  let memberToken: string;
  let otherToken: string;
  let incidentId: string;
  const slug = 'bp-impact-org';
  const otherSlug = 'bp-impact-other';

  const bearer = (t: string): { Authorization: string } => ({ Authorization: `Bearer ${t}` });
  const map = (s = slug): string => `/o/${s}/architecture-map`;
  const incidentBase = (): string => `/o/${slug}/incidents/${incidentId}`;

  let dbId: string;
  let apiId: string;
  let checkoutId: string;
  let trackingId: string;

  async function nextSeq(): Promise<number> {
    const tl = await request(server).get(`${incidentBase()}/events`).set(bearer(adminToken)).expect(200);
    const events = (tl.body as Array<{ seq?: number }>) ?? [];
    return events.length ? Math.max(...events.map((e) => e.seq ?? 0)) + 1 : 0;
  }
  async function appendRaw(type: string, payload: Record<string, unknown>): Promise<void> {
    await request(server).post(`${incidentBase()}/events`).set(bearer(adminToken)).send({ type, expectedSeq: await nextSeq(), payload }).expect(201);
  }

  const insertSlo = async (orgSlug: string, name: string): Promise<string> => {
    const prisma = stack.app.get(PrismaService);
    const tenantId = (await resolveTenantIdBySlug(prisma, orgSlug))!;
    const row = await prisma.sloDefinition.create({
      data: { tenantId, name, source: 'aws', operation: 'cloudwatch.metrics', params: {}, totalCountPath: 'total', badCountPath: 'bad', objectiveBps: 9990, windowDays: 30 },
    });
    return row.id;
  };

  beforeAll(async () => {
    localstack = await startLocalStack();
    process.env.AWS_ENDPOINT_URL = localstack.endpoint;
    process.env.AWS_REGION = localstack.region;
    process.env.AWS_ACCESS_KEY_ID = localstack.credentials.accessKeyId;
    process.env.AWS_SECRET_ACCESS_KEY = localstack.credentials.secretAccessKey;
    process.env.ARTIFACTS_BUCKET = 'landfall-artifacts-test';
    process.env.BUSINESS_IMPACT_ENABLED = 'true';
    // The manager connector's reader, so the brief's Business impact section is proven through the real reader.
    process.env.MCP_GATEWAY_ENABLED = 'true';
    process.env.MCP_TOKEN_SECRET = 'business-impact-spec-MCP-secret-distinct-from-session';

    stack = await startStack();
    server = stack.app.getHttpServer();

    adminToken = await onboardUser(stack.app, 'bp-admin@example.com');
    await request(server).post('/onboarding/organizations').set(bearer(adminToken)).send({ name: 'BP Impact Org', slug }).expect(201);
    await request(server).post(`/o/${slug}/invitations`).set(bearer(adminToken)).send({ email: 'bp-member@example.com', role: 'responder' }).expect(201);
    const inviteToken = await readTokenFromEmail(stack.mailhogApiUrl, 'bp-member@example.com');
    memberToken = (await request(server).post('/invitations/accept').send({ token: inviteToken }).expect(200)).body.accessToken as string;

    otherToken = await onboardUser(stack.app, 'bp-other@example.com');
    await request(server).post('/onboarding/organizations').set(bearer(otherToken)).send({ name: 'BP Other Org', slug: otherSlug }).expect(201);

    // The technical map: orders-db <- payments-api.
    const db = await request(server).post(`${map()}/elements`).set(bearer(adminToken)).send({ elementType: 'data_store', elementKey: 'orders-db', title: 'orders-db', summary: '' }).expect(201);
    const api = await request(server).post(`${map()}/elements`).set(bearer(adminToken)).send({ elementType: 'service', elementKey: 'payments-api', title: 'payments-api', summary: '' }).expect(201);
    dbId = db.body.id as string;
    apiId = api.body.id as string;
    await request(server).post(`${map()}/relationships`).set(bearer(adminToken)).send({ fromElementId: apiId, toElementId: dbId }).expect(201);

    const inc = await request(server).post(`/o/${slug}/incidents`).set(bearer(adminToken)).expect(201);
    incidentId = (inc.body as { id: string }).id;
  }, 300_000);

  afterAll(async () => {
    delete process.env.BUSINESS_IMPACT_ENABLED;
    delete process.env.MCP_GATEWAY_ENABLED;
    delete process.env.MCP_TOKEN_SECRET;
    await stack?.stop();
    await localstack?.stop();
  }, 60_000);

  it('US2: an administrator builds the catalog; links and profile persist', async () => {
    const created = await request(server)
      .post(`${map()}/processes`)
      .set(bearer(adminToken))
      .send({ title: 'Checkout', summary: 'Customers pay', profile: { criticalityTier: 1, rtoMinutes: 30, owner: 'Payments', workaround: 'Take orders by phone' } })
      .expect(201);
    checkoutId = created.body.id as string;
    expect(created.body).toMatchObject({ title: 'Checkout', confidence: 'established', profile: { criticalityTier: 1, rtoMinutes: 30, owner: 'Payments' } });

    const second = await request(server).post(`${map()}/processes`).set(bearer(adminToken)).send({ title: 'Order tracking' }).expect(201);
    trackingId = second.body.id as string;

    await request(server).post(`${map()}/process-links`).set(bearer(adminToken)).send({ processId: checkoutId, dependsOnElementId: apiId }).expect(201);
    await request(server).post(`${map()}/process-links`).set(bearer(adminToken)).send({ processId: trackingId, dependsOnElementId: apiId }).expect(201);

    const list = await request(server).get(`${map()}/processes`).set(bearer(memberToken)).expect(200);
    expect((list.body as Array<{ title: string }>).map((p) => p.title)).toEqual(['Checkout', 'Order tracking']);
    expect((list.body as Array<{ links: unknown[] }>)[0].links).toHaveLength(1);
  });

  it('US2: validation and duplicates are refused', async () => {
    await request(server).post(`${map()}/processes`).set(bearer(adminToken)).send({ title: '' }).expect(400);
    await request(server).post(`${map()}/processes`).set(bearer(adminToken)).send({ title: 'Bad', profile: { criticalityTier: 9 } }).expect(400);
    await request(server).post(`${map()}/processes`).set(bearer(adminToken)).send({ title: 'checkout' }).expect(409);
  });

  it('US2: the questionnaire creates only unconfirmed candidates and an administrator can confirm one', async () => {
    const res = await request(server)
      .post(`${map()}/process-questionnaire`)
      .set(bearer(adminToken))
      .send({ answers: [{ question: 'What must run every day?', lines: ['Payroll run', 'Checkout'] }] })
      .expect(201);
    expect(res.body).toEqual({ created: ['Payroll run'], skipped: ['Checkout'] });
    const list = await request(server).get(`${map()}/processes`).set(bearer(adminToken)).expect(200);
    const payroll = (list.body as Array<{ id: string; title: string; confidence: string }>).find((p) => p.title === 'Payroll run')!;
    expect(payroll.confidence).toBe('unconfirmed');
    const confirmed = await request(server).post(`${map()}/processes/${payroll.id}/confirm`).set(bearer(adminToken)).expect(200);
    expect(confirmed.body.confidence).toBe('established');
  });

  it('US4: the admin gate, and a stranger organization gets 403 on every route', async () => {
    await request(server).post(`${map()}/processes`).set(bearer(memberToken)).send({ title: 'Nope' }).expect(403);
    await request(server).post(`${map()}/process-links`).set(bearer(memberToken)).send({ processId: checkoutId, dependsOnElementId: apiId }).expect(403);
    await request(server).post(`${map()}/process-questionnaire`).set(bearer(memberToken)).send({ answers: [] }).expect(403);
    await request(server).get(`${map()}/processes`).set(bearer(otherToken)).expect(403);
    await request(server).get(`${incidentBase()}/business-impact`).set(bearer(otherToken)).expect(403);
  });

  it('US4: another organization has its own catalog; ids do not cross', async () => {
    const mine = await request(server).get(`${map(otherSlug)}/processes`).set(bearer(otherToken)).expect(200);
    expect(mine.body).toEqual([]);
    await request(server).post(`${map(otherSlug)}/processes/${checkoutId}/confirm`).set(bearer(otherToken)).expect(404);
    await request(server).patch(`${map(otherSlug)}/processes/${checkoutId}`).set(bearer(otherToken)).send({ title: 'Hijack' }).expect(404);
    const same = await request(server).post(`${map(otherSlug)}/processes`).set(bearer(otherToken)).send({ title: 'Checkout' }).expect(201);
    expect(same.body.id).not.toBe(checkoutId);
  });

  it('US1: with nothing on the canvas, no mapped process is affected', async () => {
    const res = await request(server).get(`${incidentBase()}/business-impact`).set(bearer(memberToken)).expect(200);
    expect(res.body.impact.state).toBe('none-mapped');
  });

  it('US1: an incident that touches orders-db lists Checkout and Order tracking as at-risk working theories, with paths', async () => {
    await appendRaw('agent.widget.requested', { widgetId: 'w-db', title: 'orders-db health', widgetType: 'chart', resource: 'rds/orders-db' });
    await appendRaw('agent.widget.validated', { widgetId: 'w-db', type: 'chart', entity: { kind: 'rds', id: 'orders-db', label: 'orders-db' } });
    const res = await request(server).get(`${incidentBase()}/business-impact`).set(bearer(memberToken)).expect(200);
    expect(res.body.impact.state).toBe('impacted');
    const entries = res.body.impact.entries as Array<{ title: string; label: string; established: boolean; path: string[] }>;
    expect(entries.map((e) => e.title)).toEqual(['Checkout', 'Order tracking']);
    expect(entries.every((e) => e.label === 'at-risk' && e.established === false)).toBe(true);
    expect(entries[0].path).toEqual(['Checkout', 'payments-api', 'orders-db']);
    expect(entries[0]).toMatchObject({ tier: 1, rtoMinutes: 30 });
  });

  it('US1/US3: a member report makes Checkout observed and established; withdrawing returns it to at-risk', async () => {
    await request(server).post(`${incidentBase()}/process-impact`).set(bearer(memberToken)).send({ processId: checkoutId }).expect(204);
    await request(server).post(`${incidentBase()}/process-impact`).set(bearer(memberToken)).send({ processId: checkoutId }).expect(204); // idempotent

    const res = await request(server).get(`${incidentBase()}/business-impact`).set(bearer(memberToken)).expect(200);
    const checkout = (res.body.impact.entries as Array<{ title: string; label: string; established: boolean; evidence: Array<{ kind: string }> }>).find((e) => e.title === 'Checkout')!;
    expect(checkout).toMatchObject({ label: 'observed', established: true });
    expect(checkout.evidence).toEqual([expect.objectContaining({ kind: 'member-report' })]);
    expect(res.body.myReports).toEqual([checkoutId]);

    const tl = await request(server).get(`${incidentBase()}/events`).set(bearer(adminToken)).expect(200);
    expect((tl.body as Array<{ type: string }>).filter((e) => e.type === 'process.impact_reported')).toHaveLength(1); // not two

    // Someone else cannot withdraw the member's report; the member can.
    await request(server).post(`${incidentBase()}/process-impact`).set(bearer(adminToken)).send({ processId: checkoutId, withdrawn: true }).expect(204);
    expect((await request(server).get(`${incidentBase()}/business-impact`).set(bearer(memberToken)).expect(200)).body.myReports).toEqual([checkoutId]);
    await request(server).post(`${incidentBase()}/process-impact`).set(bearer(memberToken)).send({ processId: checkoutId, withdrawn: true }).expect(204);
    const after = await request(server).get(`${incidentBase()}/business-impact`).set(bearer(memberToken)).expect(200);
    expect((after.body.impact.entries as Array<{ title: string; label: string }>).find((e) => e.title === 'Checkout')!.label).toBe('at-risk');
  });

  it('v2: a level, the impact window from the real event time, the recovery clock, then working again closes the window', async () => {
    const before = Date.now();
    await request(server).post(`${incidentBase()}/process-impact`).set(bearer(memberToken)).send({ processId: checkoutId, level: 'partial' }).expect(204);
    await request(server).post(`${incidentBase()}/process-impact`).set(bearer(adminToken)).send({ processId: checkoutId, level: 'full' }).expect(204);
    await request(server).post(`${incidentBase()}/process-impact`).set(bearer(memberToken)).send({ processId: checkoutId, level: 'bogus' }).expect(400);

    type Entry = { title: string; level?: string | null; impactWindow?: { startedAt: string; endedAt: string | null }; recovery?: { targetAt: string; state: string } };
    const open = await request(server).get(`${incidentBase()}/business-impact`).set(bearer(memberToken)).expect(200);
    const c = (open.body.impact.entries as Entry[]).find((e) => e.title === 'Checkout')!;
    expect(c.level).toBe('full'); // the worst standing report wins
    expect(open.body.myLevels).toEqual({ [checkoutId]: 'partial' });
    const started = Date.parse(c.impactWindow!.startedAt);
    expect(started).toBeGreaterThanOrEqual(before - 5_000);
    expect(c.impactWindow!.endedAt).toBeNull();
    expect(Date.parse(c.recovery!.targetAt) - started).toBe(30 * 60_000); // the profile's 30-minute RTO
    expect(c.recovery!.state).toBe('running');

    await request(server).post(`${incidentBase()}/process-impact`).set(bearer(memberToken)).send({ processId: checkoutId, level: 'restored' }).expect(204);
    const stillOpen = (await request(server).get(`${incidentBase()}/business-impact`).set(bearer(memberToken)).expect(200)).body.impact.entries as Entry[];
    expect(stillOpen.find((e) => e.title === 'Checkout')!.impactWindow!.endedAt).toBeNull(); // the admin still reports it down
    await request(server).post(`${incidentBase()}/process-impact`).set(bearer(adminToken)).send({ processId: checkoutId, level: 'restored' }).expect(204);
    const closed = (await request(server).get(`${incidentBase()}/business-impact`).set(bearer(memberToken)).expect(200)).body.impact.entries as Entry[];
    const done = closed.find((e) => e.title === 'Checkout')!;
    expect(done.level).toBe('restored');
    expect(done.impactWindow!.endedAt).not.toBeNull();
    expect(done.recovery!.state).toBe('met');

    // Clean up for the tests that follow: both reports withdrawn, back to at-risk.
    await request(server).post(`${incidentBase()}/process-impact`).set(bearer(memberToken)).send({ processId: checkoutId, withdrawn: true }).expect(204);
    await request(server).post(`${incidentBase()}/process-impact`).set(bearer(adminToken)).send({ processId: checkoutId, withdrawn: true }).expect(204);
  });

  it('v2 slice 2: an administrator binds an SLO; a fast burn is recorded once on the open incident as working-theory evidence', async () => {
    // Created directly: the SLO route insists on a connected signal source, which this test organization has
    // none of, and what is under test here is the binding and the evidence, not SLO creation.
    const sloId = await insertSlo(slug, 'checkout-availability');

    await request(server).put(`${map()}/processes/${checkoutId}/slos/${sloId}`).set(bearer(memberToken)).send({}).expect(403);
    await request(server).put(`${map()}/processes/${checkoutId}/slos/00000000-0000-4000-8000-000000000000`).set(bearer(adminToken)).send({}).expect(404);
    await request(server).put(`${map()}/processes/${dbId}/slos/${sloId}`).set(bearer(adminToken)).send({}).expect(404); // not a process
    await request(server).put(`${map()}/processes/${checkoutId}/slos/${sloId}`).set(bearer(adminToken)).send({}).expect(204);
    const listed = await request(server).get(`${map()}/processes`).set(bearer(memberToken)).expect(200);
    expect((listed.body as Array<{ id: string; slos: unknown[] }>).find((p) => p.id === checkoutId)!.slos).toEqual([{ sloId, name: 'checkout-availability', authoritative: false }]);

    const svc = stack.app.get(BusinessImpactService);
    const tenantId = (await resolveTenantIdBySlug(stack.app.get(PrismaService), slug))!;
    expect(await svc.onSloEvaluated(tenantId, { id: sloId, name: 'checkout-availability' }, [{ label: 'fast', burnMultiple: 3 }, { label: 'slow', burnMultiple: 2 }])).toBe(0);
    expect(await svc.onSloEvaluated(tenantId, { id: sloId, name: 'checkout-availability' }, [{ label: 'fast', burnMultiple: 20 }])).toBe(1);
    expect(await svc.onSloEvaluated(tenantId, { id: sloId, name: 'checkout-availability' }, [{ label: 'fast', burnMultiple: 30 }])).toBe(0); // once per process and SLO

    const tl = await request(server).get(`${incidentBase()}/events`).set(bearer(adminToken)).expect(200);
    const burns = (tl.body as Array<{ type: string; payload: Record<string, unknown> }>).filter((e) => e.type === 'process.slo_burn_observed');
    expect(burns).toHaveLength(1);
    expect(burns[0].payload).toMatchObject({ processId: checkoutId, sloId, burnMultiple: 20, window: 'fast', authoritative: false });

    const res = await request(server).get(`${incidentBase()}/business-impact`).set(bearer(memberToken)).expect(200);
    const checkout = (res.body.impact.entries as Array<{ title: string; label: string; established: boolean; evidence: Array<Record<string, unknown>> }>).find((e) => e.title === 'Checkout')!;
    expect(checkout).toMatchObject({ label: 'observed', established: false }); // not authoritative: a working theory
    expect(checkout.evidence).toContainEqual({ kind: 'slo-burn', slo: 'checkout-availability', burnMultiple: 20, window: 'fast', authoritative: false });

    // A client cannot forge the evidence.
    const forged = await request(server)
      .post(`${incidentBase()}/events`)
      .set(bearer(adminToken))
      .send({ type: 'process.slo_burn_observed', expectedSeq: await nextSeq(), payload: { processId: checkoutId, sloId, burnMultiple: 99, window: 'fast', authoritative: true } });
    expect(forged.status).toBeGreaterThanOrEqual(400);

    await request(server).put(`${map()}/processes/${checkoutId}/slos/${sloId}`).set(bearer(adminToken)).send({ authoritative: true }).expect(204);
    await request(server).delete(`${map()}/processes/${checkoutId}/slos/${sloId}`).set(bearer(adminToken)).expect(204);
    await request(server).delete(`${map()}/processes/${checkoutId}/slos/${sloId}`).set(bearer(adminToken)).expect(404);
  });

  it('US3: a client cannot post the report event itself (the reporter is the server\'s word)', async () => {
    const res = await request(server)
      .post(`${incidentBase()}/events`)
      .set(bearer(memberToken))
      .send({ type: 'process.impact_reported', expectedSeq: await nextSeq(), payload: { processId: checkoutId, reportedBy: 'someone-else', reportedByName: 'Forged' } });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it('a report for an unknown, another tenant\'s, or non-process element is the same 404', async () => {
    await request(server).post(`${incidentBase()}/process-impact`).set(bearer(memberToken)).send({ processId: '00000000-0000-4000-8000-000000000000' }).expect(404);
    await request(server).post(`${incidentBase()}/process-impact`).set(bearer(memberToken)).send({ processId: dbId }).expect(404);
    const theirs = await request(server).get(`${map(otherSlug)}/processes`).set(bearer(otherToken)).expect(200);
    await request(server).post(`${incidentBase()}/process-impact`).set(bearer(memberToken)).send({ processId: (theirs.body as Array<{ id: string }>)[0].id }).expect(404);
  });

  it('FR-018: the existing Architecture map and picture endpoints never return a process or a link that touches one', async () => {
    const res = await request(server).get(map()).set(bearer(memberToken)).expect(200);
    const types = (res.body.elements as Array<{ elementType: string }>).map((e) => e.elementType);
    expect(types.length).toBeGreaterThan(0); // the technical map is there
    expect(types).not.toContain('business_process');
    const ids = new Set((res.body.elements as Array<{ id: string }>).map((e) => e.id));
    expect((res.body.relationships as Array<{ fromElementId: string; toElementId: string }>).every((r) => ids.has(r.fromElementId) && ids.has(r.toElementId))).toBe(true);
    expect(ids.has(checkoutId)).toBe(false);

    const picture = await request(server).get(`${map()}/picture`).set(bearer(memberToken)).expect(200);
    expect((picture.body.nodes as Array<{ type: string }>).some((n) => n.type === 'business_process')).toBe(false);
  });

  it('FR-018: the diagnosis agent\'s architecture context is unchanged by the process catalog', async () => {
    const prisma = stack.app.get(PrismaService);
    const tenantId = (await resolveTenantIdBySlug(prisma, slug))!;
    const port = stack.app.get<ArchitectureRelevancePort>(ARCHITECTURE_RELEVANCE_PORT);
    // Positive control: this query reaches the technical map, so an empty answer below means "filtered", not "broken".
    const technical = await port.findRelevant(tenantId, 'payments-api', 50);
    expect(technical.entries.map((r) => r.entry.title)).toContain('payments-api');
    // The processes exist and are named in the query, and still do not appear.
    for (const topic of ['Checkout', 'Order tracking', 'Checkout payments-api orders-db']) {
      const found = await port.findRelevant(tenantId, topic, 50);
      const titles = found.entries.map((r) => r.entry.title);
      expect(titles).not.toContain('Checkout');
      expect(titles).not.toContain('Order tracking');
      expect(found.entries.some((r) => r.entry.id.includes(checkoutId) || r.entry.id.includes(trackingId))).toBe(false);
      // and no link that touches a process is offered either
      expect(found.entries.some((r) => r.entry.id.startsWith('arch:relationship:') && r.entry.summary.includes(checkoutId))).toBe(false);
    }
  });

  it('v2 slice 2: migration 0080 applies as committed; SLO bindings are isolated per tenant under landfall_app', async () => {
    const prisma = stack.app.get(PrismaService);
    const mine = (await resolveTenantIdBySlug(prisma, slug))!;
    const theirs = (await resolveTenantIdBySlug(prisma, otherSlug))!;
    const theirProcessId = ((await request(server).get(`${map(otherSlug)}/processes`).set(bearer(otherToken)).expect(200)).body as Array<{ id: string }>)[0].id;
    const mySlo = await insertSlo(slug, 'rls-mine');
    const theirSlo = await insertSlo(otherSlug, 'rls-theirs');

    const sql = readFileSync(join(__dirname, '../../../../libs/persistence/prisma/migrations/0080_business_process_slo_bindings/migration.sql'), 'utf8');
    const statements = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').split(/;\s*\n/).map((x) => x.trim()).filter(Boolean);
    await prisma.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'landfall_app') THEN CREATE ROLE landfall_app NOLOGIN; END IF; END $$`);
    await prisma.$executeRawUnsafe('DROP TABLE IF EXISTS business_process_slo_bindings CASCADE');
    for (const st of statements) await prisma.$executeRawUnsafe(st);

    await prisma.$executeRawUnsafe(`INSERT INTO business_process_slo_bindings (id, tenant_id, element_id, slo_id) VALUES (gen_random_uuid(), '${mine}', '${checkoutId}', '${mySlo}')`);
    await prisma.$executeRawUnsafe(`INSERT INTO business_process_slo_bindings (id, tenant_id, element_id, slo_id) VALUES (gen_random_uuid(), '${theirs}', '${theirProcessId}', '${theirSlo}')`);
    // The committed unique key: one binding per process and SLO.
    await expect(prisma.$executeRawUnsafe(`INSERT INTO business_process_slo_bindings (id, tenant_id, element_id, slo_id) VALUES (gen_random_uuid(), '${mine}', '${checkoutId}', '${mySlo}')`)).rejects.toThrow();

    const asApp = async <T>(tenant: string | null, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
      prisma.$transaction(async (tx) => {
        if (tenant) await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenant}, true)`;
        await tx.$executeRawUnsafe('SET LOCAL ROLE landfall_app');
        return fn(tx);
      });
    const slos = (rows: Array<{ slo_id: string }>) => rows.map((r) => r.slo_id);
    expect(slos(await asApp(mine, (tx) => tx.$queryRawUnsafe('SELECT slo_id FROM business_process_slo_bindings')))).toEqual([mySlo]);
    expect(slos(await asApp(theirs, (tx) => tx.$queryRawUnsafe('SELECT slo_id FROM business_process_slo_bindings')))).toEqual([theirSlo]);
    expect(await asApp(null, (tx) => tx.$queryRawUnsafe<Array<{ slo_id: string }>>('SELECT slo_id FROM business_process_slo_bindings')).catch(() => [])).toEqual([]);
    await expect(asApp(mine, (tx) => tx.$executeRawUnsafe(`INSERT INTO business_process_slo_bindings (id, tenant_id, element_id, slo_id) VALUES (gen_random_uuid(), '${theirs}', '${theirProcessId}', '${mySlo}')`))).rejects.toThrow();

    // Deleting the SLO removes its bindings.
    await prisma.$executeRawUnsafe(`DELETE FROM slo_definitions WHERE id = '${theirSlo}'`);
    const left = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>('SELECT count(*) AS n FROM business_process_slo_bindings');
    expect(Number(left[0].n)).toBe(1);
  });

  it('v2 slice 3: unmapped impact, the record\'s Business impact section, and calibration across closed incidents', async () => {
    const warehouse = await request(server).post(`${map()}/processes`).set(bearer(adminToken)).send({ title: 'Warehouse picking', profile: { criticalityTier: 2, rtoMinutes: 240 } }).expect(201);
    const warehouseId = warehouse.body.id as string;

    // The room offers it as "something else", and a member reports it although no link reaches it.
    const before = await request(server).get(`${incidentBase()}/business-impact`).set(bearer(memberToken)).expect(200);
    expect((before.body.otherProcesses as Array<{ id: string }>).map((p) => p.id)).toContain(warehouseId);
    await request(server).post(`${incidentBase()}/process-impact`).set(bearer(memberToken)).send({ processId: warehouseId, level: 'full' }).expect(204);
    const after = await request(server).get(`${incidentBase()}/business-impact`).set(bearer(memberToken)).expect(200);
    const p = (after.body.impact.entries as Array<{ title: string; mapped?: boolean; label: string; path: string[] }>).find((e) => e.title === 'Warehouse picking')!;
    expect(p).toMatchObject({ label: 'observed', mapped: false, path: ['Warehouse picking'] });
    expect((after.body.otherProcesses as Array<{ id: string }>).map((x) => x.id)).not.toContain(warehouseId);

    // The post-incident record carries the section.
    const record = await request(server).get(`${incidentBase()}/postmortem`).set(bearer(memberToken)).expect(200);
    const section = record.body.businessImpact as { affected: Array<{ title: string; peakLevel: string | null; mapped: boolean }>; predictedNotHurt: string[]; unmapped: string[] };
    expect(section.unmapped).toEqual(['Warehouse picking']);
    expect(section.affected.find((a) => a.title === 'Warehouse picking')).toMatchObject({ peakLevel: 'full', mapped: false });
    expect(section.predictedNotHurt).toContain('Order tracking');

    // Close the incident, then calibration reads it.
    await appendRaw('status.changed', { status: 'resolved' });
    const cal = await request(server).get(`${map()}/process-calibration`).set(bearer(memberToken)).expect(200);
    expect(cal.body.incidentsConsidered).toBeGreaterThanOrEqual(1);
    const byTitle = new Map((cal.body.processes as Array<{ title: string; review: string | null; predictedNotHurt: number; hurtUnmapped: number }>).map((c) => [c.title, c]));
    expect(byTitle.get('Warehouse picking')).toMatchObject({ hurtUnmapped: 1, review: 'missing-link' });
    expect(byTitle.get('Order tracking')!.predictedNotHurt).toBe(1);
    expect(byTitle.get('Order tracking')!.review).toBeNull(); // one miss is not yet a pattern
    // Another organization's calibration is its own.
    const theirs = await request(server).get(`${map(otherSlug)}/process-calibration`).set(bearer(otherToken)).expect(200);
    expect((theirs.body.processes as Array<{ title: string }>).some((c) => c.title === 'Warehouse picking')).toBe(false);
  });

  it('v2 slice 4: every process carries its catalog findings, computed from its own profile and links', async () => {
    const list = await request(server).get(`${map()}/processes`).set(bearer(memberToken)).expect(200);
    const byTitle = new Map((list.body as Array<{ title: string; findings: string[] }>).map((p) => [p.title, p.findings]));
    expect(byTitle.get('Payroll run')).toEqual(expect.arrayContaining(['no-links', 'no-owner', 'no-recovery-target']));
    expect(byTitle.get('Checkout')).not.toContain('no-links');
    expect(byTitle.get('Checkout')).not.toContain('tier-target-mismatch'); // tier 1, 30 minutes

    // A tier-1 process whose recovery target is a day is out of step with its tier.
    const checkout = (list.body as Array<{ id: string; title: string }>).find((p) => p.title === 'Checkout')!;
    await request(server).patch(`${map()}/processes/${checkout.id}`).set(bearer(adminToken)).send({ profile: { criticalityTier: 1, rtoMinutes: 1440, owner: 'Payments' } }).expect(200);
    const again = await request(server).get(`${map()}/processes`).set(bearer(memberToken)).expect(200);
    expect((again.body as Array<{ title: string; findings: string[] }>).find((p) => p.title === 'Checkout')!.findings).toContain('tier-target-mismatch');
  });

  it('v2 slice 5: business status across the open incidents, worst first, with the room to open', async () => {
    // The first incident was resolved above; open a second one that touches orders-db.
    const inc2 = (await request(server).post(`/o/${slug}/incidents`).set(bearer(adminToken)).send({ title: 'Orders slow' }).expect(201)).body.id as string;
    const base2 = `/o/${slug}/incidents/${inc2}`;
    const seq2 = async (): Promise<number> => {
      const tl = (await request(server).get(`${base2}/events`).set(bearer(adminToken)).expect(200)).body as Array<{ seq: number }>;
      return tl.length ? Math.max(...tl.map((e) => e.seq)) + 1 : 0;
    };
    const raw2 = async (type: string, payload: Record<string, unknown>) =>
      request(server).post(`${base2}/events`).set(bearer(adminToken)).send({ type, expectedSeq: await seq2(), payload }).expect(201);
    await raw2('agent.widget.requested', { widgetId: 'w2', title: 'orders-db', widgetType: 'chart', resource: 'rds/orders-db' });
    await raw2('agent.widget.validated', { widgetId: 'w2', type: 'chart', entity: { kind: 'rds', id: 'orders-db', label: 'orders-db' } });

    type Status = { openIncidents: number; processes: Array<{ title: string; state: string; level: string | null; incidents: Array<{ incidentId: string; displayId: string; label: string }> }> };
    const at = (await request(server).get(`${map()}/business-status`).set(bearer(memberToken)).expect(200)).body as Status;
    expect(at.openIncidents).toBe(1); // the resolved incident is not counted
    const checkout = at.processes.find((p) => p.title === 'Checkout')!;
    expect(checkout).toMatchObject({ state: 'at-risk', level: null });
    expect(checkout.incidents).toEqual([expect.objectContaining({ incidentId: inc2, label: 'at-risk' })]);
    expect(checkout.incidents[0].displayId).toMatch(/\d+$/); // a human id, never the uuid
    expect(checkout.incidents[0].displayId).not.toContain(inc2);

    await request(server).post(`${base2}/process-impact`).set(bearer(memberToken)).send({ processId: checkoutId, level: 'partial' }).expect(204);
    const now = (await request(server).get(`${map()}/business-status`).set(bearer(memberToken)).expect(200)).body as Status;
    expect(now.processes[0]).toMatchObject({ title: 'Checkout', state: 'affected', level: 'partial' }); // affected sorts first

    const theirs = (await request(server).get(`${map(otherSlug)}/business-status`).set(bearer(otherToken)).expect(200)).body as Status;
    expect(theirs.processes.some((p) => p.title === 'Checkout')).toBe(false);
  });

  it('v2: a backdated start moves the recovery clock; a future or far-past start is refused; the manager brief carries it all', async () => {
    const inc3 = (await request(server).post(`/o/${slug}/incidents`).set(bearer(adminToken)).send({ title: 'Payments degraded' }).expect(201)).body.id as string;
    const base3 = `/o/${slug}/incidents/${inc3}`;
    const seq3 = async (): Promise<number> => {
      const tl = (await request(server).get(`${base3}/events`).set(bearer(adminToken)).expect(200)).body as Array<{ seq: number }>;
      return tl.length ? Math.max(...tl.map((e) => e.seq)) + 1 : 0;
    };
    const raw3 = async (type: string, payload: Record<string, unknown>) =>
      request(server).post(`${base3}/events`).set(bearer(adminToken)).send({ type, expectedSeq: await seq3(), payload }).expect(201);
    await raw3('agent.widget.requested', { widgetId: 'w3', title: 'orders-db', widgetType: 'chart', resource: 'rds/orders-db' });
    await raw3('agent.widget.validated', { widgetId: 'w3', type: 'chart', entity: { kind: 'rds', id: 'orders-db', label: 'orders-db' } });

    const tenMinAgo = new Date(Date.now() - 10 * 60_000).toISOString();
    await request(server).post(`${base3}/process-impact`).set(bearer(memberToken)).send({ processId: checkoutId, level: 'partial', startedAt: new Date(Date.now() + 3_600_000).toISOString() }).expect(400);
    await request(server).post(`${base3}/process-impact`).set(bearer(memberToken)).send({ processId: checkoutId, level: 'partial', startedAt: new Date(Date.now() - 3 * 86_400_000).toISOString() }).expect(400);
    await request(server).post(`${base3}/process-impact`).set(bearer(memberToken)).send({ processId: checkoutId, level: 'partial', startedAt: 'yesterday' }).expect(400);
    await request(server).post(`${base3}/process-impact`).set(bearer(memberToken)).send({ processId: checkoutId, level: 'partial', startedAt: tenMinAgo }).expect(204);

    const room = (await request(server).get(`${base3}/business-impact`).set(bearer(memberToken)).expect(200)).body;
    const c = (room.impact.entries as Array<{ title: string; impactWindow: { startedAt: string }; recovery: { targetAt: string } }>).find((e) => e.title === 'Checkout')!;
    expect(c.impactWindow.startedAt).toBe(tenMinAgo);
    expect(Date.parse(c.recovery.targetAt) - Date.parse(tenMinAgo)).toBe(1440 * 60_000); // Checkout's target was edited to a day above

    // The manager brief, through the connector's real reader (everything but the OAuth handshake).
    const prisma = stack.app.get(PrismaService);
    const tenantId = (await resolveTenantIdBySlug(prisma, slug))!;
    const row = await prisma.incident.findUniqueOrThrow({ where: { id: inc3 }, select: { number: true } });
    const reader = stack.app.get(McpIncidentReader);
    const brief = await reader.managerBrief(
      { sub: 'member', displayName: 'Member', kind: 'human', tenantId, slug, orgName: 'Org', scopes: ['mcp:read'], grantId: 'test-grant', incidentScope: 'organization' } as never,
      { ref: { displayId: `Org ${row.number}`, number: row.number, title: 'Payments degraded' }, incidentId: inc3, lifecycle: 'ongoing' } as never,
    );
    const section = brief.businessImpact!;
    expect(section.state).toBe('impacted');
    expect(section.entries.find((e) => e.title === 'Checkout')).toMatchObject({ label: 'observed', confidence: 'established', level: 'partial outage', impactStartedAt: tenMinAgo });
    expect(brief.stakeholderUpdate).toContain('Business areas affected: Checkout (partial outage).');
    expect(section.entries.find((e) => e.title === 'Order tracking')).toMatchObject({ label: 'at-risk', confidence: 'working-theory' });
    expect(brief.stakeholderUpdate).not.toContain('Order tracking');
  });

  it('v2: the connector tool get_business_status, through the real reader, carries human incident ids only', async () => {
    const prisma = stack.app.get(PrismaService);
    const tenantId = (await resolveTenantIdBySlug(prisma, slug))!;
    const reader = stack.app.get(McpIncidentReader);
    const view = await reader.businessStatus({ sub: 'member', displayName: 'Member', kind: 'human', tenantId, slug, orgName: 'Org', scopes: ['mcp:read'], grantId: 'g', incidentScope: 'organization' } as never);
    expect(view.openIncidents).toBeGreaterThanOrEqual(1);
    const checkout = view.processes.find((p) => p.title === 'Checkout')!;
    expect(checkout).toMatchObject({ state: 'affected', confidence: 'established' });
    expect(checkout.incidents.length).toBeGreaterThanOrEqual(1);
    // No raw identifier anywhere in what a connector client receives.
    expect(JSON.stringify(view)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });

  it('v2 slice 6: an administrator subscribes a channel; each confirmed state change sends ONE update under the named rule', async () => {
    await request(server).post(`${map()}/processes/${checkoutId}/subscriptions`).set(bearer(memberToken)).send({ channel: '#exec-updates' }).expect(403);
    await request(server).post(`${map()}/processes/${checkoutId}/subscriptions`).set(bearer(adminToken)).send({ channel: 'pagerduty:note:PD1' }).expect(400);
    await request(server).post(`${map()}/processes/${checkoutId}/subscriptions`).set(bearer(adminToken)).send({ channel: 'has space' }).expect(400);
    expect((await request(server).post(`${map()}/processes/${checkoutId}/subscriptions`).set(bearer(adminToken)).send({ channel: '#exec-updates' }).expect(200)).body).toEqual({ added: true });
    expect((await request(server).post(`${map()}/processes/${checkoutId}/subscriptions`).set(bearer(adminToken)).send({ channel: '#exec-updates' }).expect(200)).body).toEqual({ added: false });
    const listed = await request(server).get(`${map()}/processes`).set(bearer(memberToken)).expect(200);
    expect((listed.body as Array<{ id: string; subscriptions: string[] }>).find((p) => p.id === checkoutId)!.subscriptions).toEqual(['#exec-updates']);

    const inc = (await request(server).post(`/o/${slug}/incidents`).set(bearer(adminToken)).send({ title: 'Checkout errors' }).expect(201)).body.id as string;
    const b = `/o/${slug}/incidents/${inc}`;
    const next = async (): Promise<number> => {
      const tl = (await request(server).get(`${b}/events`).set(bearer(adminToken)).expect(200)).body as Array<{ seq: number }>;
      return tl.length ? Math.max(...tl.map((e) => e.seq)) + 1 : 0;
    };
    const raw = async (type: string, payload: Record<string, unknown>) => request(server).post(`${b}/events`).set(bearer(adminToken)).send({ type, expectedSeq: await next(), payload }).expect(201);
    await raw('agent.widget.requested', { widgetId: 'w6', title: 'orders-db', widgetType: 'chart', resource: 'rds/orders-db' });
    await raw('agent.widget.validated', { widgetId: 'w6', type: 'chart', entity: { kind: 'rds', id: 'orders-db', label: 'orders-db' } });

    type Ev = { type: string; actorType: string; payload: Record<string, unknown> };
    const comms = async () => ((await request(server).get(`${b}/events`).set(bearer(adminToken)).expect(200)).body as Ev[]).filter((e) => e.type.startsWith('comms.message.'));

    // At risk only: nothing is announced.
    expect(await comms()).toEqual([]);

    await request(server).post(`${b}/process-impact`).set(bearer(memberToken)).send({ processId: checkoutId, level: 'partial' }).expect(204);
    let c = await comms();
    const drafted = c.filter((e) => e.type === 'comms.message.drafted');
    expect(drafted).toHaveLength(1);
    expect(drafted[0].payload).toMatchObject({ channel: '#exec-updates', kind: 'business-impact-update' });
    expect(String(drafted[0].payload.body)).toMatch(/^.+ \d+: Checkout is partly down since \d\d:\d\d UTC\./); // the human id, never a uuid
    // The words name the incident by its human id; only the plain room link (as the catch-up brief sends) carries the id.
    expect(String(drafted[0].payload.body).split('Follow the incident:')[0]).not.toContain(inc);
    const approved = c.filter((e) => e.type === 'comms.message.approved');
    expect(approved).toEqual([expect.objectContaining({ actorType: 'system', payload: expect.objectContaining({ rule: 'business-impact-update' }) })]);
    expect(c.filter((e) => e.type === 'comms.message.sent')).toHaveLength(1);

    // The same state again sends nothing new; a different level and then working again each send one more.
    await request(server).post(`${b}/process-impact`).set(bearer(adminToken)).send({ processId: checkoutId, level: 'partial' }).expect(204);
    expect((await comms()).filter((e) => e.type === 'comms.message.drafted')).toHaveLength(1);
    await request(server).post(`${b}/process-impact`).set(bearer(memberToken)).send({ processId: checkoutId, level: 'full' }).expect(204);
    await request(server).post(`${b}/process-impact`).set(bearer(memberToken)).send({ processId: checkoutId, level: 'restored' }).expect(204);
    await request(server).post(`${b}/process-impact`).set(bearer(adminToken)).send({ processId: checkoutId, level: 'restored' }).expect(204);
    c = await comms();
    const bodies = c.filter((e) => e.type === 'comms.message.drafted').map((e) => String(e.payload.body));
    expect(bodies).toHaveLength(3);
    expect(bodies[1]).toContain('Checkout is down');
    expect(bodies[2]).toContain('Checkout is working again');
    expect(c.filter((e) => e.type === 'comms.message.sent')).toHaveLength(3);
    // Order tracking was only at risk the whole time and has no subscription: never announced.
    expect(bodies.some((x) => x.includes('Order tracking'))).toBe(false);

    await request(server).delete(`${map()}/processes/${checkoutId}/subscriptions/${encodeURIComponent('#exec-updates')}`).set(bearer(adminToken)).expect(204);
    await request(server).delete(`${map()}/processes/${checkoutId}/subscriptions/${encodeURIComponent('#exec-updates')}`).set(bearer(adminToken)).expect(404);
  });

  it('v2 slice 6: migration 0082 applies as committed; subscriptions are isolated per tenant under landfall_app', async () => {
    const prisma = stack.app.get(PrismaService);
    const mine = (await resolveTenantIdBySlug(prisma, slug))!;
    const theirs = (await resolveTenantIdBySlug(prisma, otherSlug))!;
    const theirProcessId = ((await request(server).get(`${map(otherSlug)}/processes`).set(bearer(otherToken)).expect(200)).body as Array<{ id: string }>)[0].id;
    const sql = readFileSync(join(__dirname, '../../../../libs/persistence/prisma/migrations/0082_business_process_subscriptions/migration.sql'), 'utf8');
    const statements = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').split(/;\s*\n/).map((x) => x.trim()).filter(Boolean);
    await prisma.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'landfall_app') THEN CREATE ROLE landfall_app NOLOGIN; END IF; END $$`);
    await prisma.$executeRawUnsafe('DROP TABLE IF EXISTS business_process_subscriptions CASCADE');
    for (const st of statements) await prisma.$executeRawUnsafe(st);
    await prisma.$executeRawUnsafe(`INSERT INTO business_process_subscriptions (id, tenant_id, element_id, channel) VALUES (gen_random_uuid(), '${mine}', '${checkoutId}', '#mine')`);
    await prisma.$executeRawUnsafe(`INSERT INTO business_process_subscriptions (id, tenant_id, element_id, channel) VALUES (gen_random_uuid(), '${theirs}', '${theirProcessId}', '#theirs')`);
    await expect(prisma.$executeRawUnsafe(`INSERT INTO business_process_subscriptions (id, tenant_id, element_id, channel) VALUES (gen_random_uuid(), '${mine}', '${checkoutId}', '#mine')`)).rejects.toThrow(); // unique
    await expect(prisma.$executeRawUnsafe(`INSERT INTO business_process_subscriptions (id, tenant_id, element_id, channel) VALUES (gen_random_uuid(), '${mine}', '${checkoutId}', '')`)).rejects.toThrow(); // length check
    const asApp = async <T>(tenant: string | null, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
      prisma.$transaction(async (tx) => {
        if (tenant) await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenant}, true)`;
        await tx.$executeRawUnsafe('SET LOCAL ROLE landfall_app');
        return fn(tx);
      });
    const ch = (rows: Array<{ channel: string }>) => rows.map((r) => r.channel);
    expect(ch(await asApp(mine, (tx) => tx.$queryRawUnsafe('SELECT channel FROM business_process_subscriptions')))).toEqual(['#mine']);
    expect(ch(await asApp(theirs, (tx) => tx.$queryRawUnsafe('SELECT channel FROM business_process_subscriptions')))).toEqual(['#theirs']);
    expect(await asApp(null, (tx) => tx.$queryRawUnsafe<Array<{ channel: string }>>('SELECT channel FROM business_process_subscriptions')).catch(() => [])).toEqual([]);
    await expect(asApp(mine, (tx) => tx.$executeRawUnsafe(`INSERT INTO business_process_subscriptions (id, tenant_id, element_id, channel) VALUES (gen_random_uuid(), '${theirs}', '${theirProcessId}', '#x')`))).rejects.toThrow();
  });

  // Runs LAST: it drops and recreates business_process_profiles from the committed migration.
  it('US4: migration 0078 applies as committed; row level security isolates tenants under landfall_app; the checks hold', async () => {
    const prisma = stack.app.get(PrismaService);
    const mine = (await resolveTenantIdBySlug(prisma, slug))!;
    const theirs = (await resolveTenantIdBySlug(prisma, otherSlug))!;
    const theirList = await request(server).get(`${map(otherSlug)}/processes`).set(bearer(otherToken)).expect(200);
    const theirProcessId = (theirList.body as Array<{ id: string }>)[0].id;

    // The harness builds its schema with `prisma db push`, which never runs migration SQL, so no policy exists
    // here and the harness connects as a superuser. Replace the table with the COMMITTED migration, verbatim.
    const sql = readFileSync(join(__dirname, '../../../../libs/persistence/prisma/migrations/0078_business_process_profiles/migration.sql'), 'utf8');
    const statements = sql
      .split('\n')
      .filter((l) => !l.trim().startsWith('--'))
      .join('\n')
      .split(/;\s*\n/)
      .map((x) => x.trim())
      .filter(Boolean);
    await prisma.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'landfall_app') THEN CREATE ROLE landfall_app NOLOGIN; END IF; END $$`);
    await prisma.$executeRawUnsafe('DROP TABLE IF EXISTS business_process_profiles CASCADE');
    for (const st of statements) await prisma.$executeRawUnsafe(st);

    await prisma.$executeRawUnsafe(`INSERT INTO business_process_profiles (element_id, tenant_id, owner) VALUES ('${checkoutId}', '${mine}', 'mine')`);
    await prisma.$executeRawUnsafe(`INSERT INTO business_process_profiles (element_id, tenant_id, owner) VALUES ('${theirProcessId}', '${theirs}', 'theirs')`);

    const asApp = async <T>(tenant: string | null, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
      prisma.$transaction(async (tx) => {
        if (tenant) await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenant}, true)`;
        await tx.$executeRawUnsafe('SET LOCAL ROLE landfall_app');
        return fn(tx);
      });

    const owners = (rows: Array<{ owner: string | null }>) => rows.map((r) => r.owner);
    expect(owners(await asApp(mine, (tx) => tx.$queryRawUnsafe('SELECT owner FROM business_process_profiles')))).toEqual(['mine']);
    expect(owners(await asApp(theirs, (tx) => tx.$queryRawUnsafe('SELECT owner FROM business_process_profiles')))).toEqual(['theirs']);
    // No tenant in scope: it fails closed, either by returning nothing or by refusing the query. Never everything.
    const unscoped = await asApp(null, (tx) => tx.$queryRawUnsafe<Array<{ owner: string | null }>>('SELECT owner FROM business_process_profiles')).catch(() => []);
    expect(unscoped).toEqual([]);
    // A write for another tenant is refused by WITH CHECK.
    await expect(asApp(mine, (tx) => tx.$executeRawUnsafe(`INSERT INTO business_process_profiles (element_id, tenant_id) VALUES ('${theirProcessId}', '${theirs}') ON CONFLICT DO NOTHING`))).rejects.toThrow();

    // The committed checks.
    await expect(prisma.$executeRawUnsafe(`UPDATE business_process_profiles SET criticality_tier = 9 WHERE element_id = '${checkoutId}'`)).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe(`UPDATE business_process_profiles SET rto_minutes = 0 WHERE element_id = '${checkoutId}'`)).rejects.toThrow();
    // Deleting the element removes its profile.
    await prisma.$executeRawUnsafe(`DELETE FROM architecture_elements WHERE id = '${theirProcessId}'`);
    const left = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>('SELECT count(*) AS n FROM business_process_profiles');
    expect(Number(left[0].n)).toBe(1);
  });
});
