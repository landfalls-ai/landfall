import { AiGuardrailException } from './ai-guardrail.exception';
import { AiGuardrailsService } from './ai-guardrails.service';

const TENANT = '00000000-0000-4000-8000-000000000001';
const INCIDENT = '00000000-0000-4000-8000-0000000000aa';

interface Row { id: string; tenantId: string; kind: string; incidentId?: string; createdAt: Date; outcome: string; inputTokens?: number; outputTokens?: number }

/** An in-memory stand-in for the Prisma client: just the calls the service makes, inside one fake transaction. */
function fakeWorld(opts: { aiDisabledAt?: Date | null; owner?: { createdAt: Date; emailVerified: boolean } | null; failQueries?: boolean } = {}) {
  const rows: Row[] = [];
  const audits: Array<Record<string, unknown>> = [];
  let seq = 0;
  const tx = {
    $executeRaw: async () => undefined,
    organization: { findUnique: async () => ({ aiDisabledAt: opts.aiDisabledAt ?? null, ownerUserId: opts.owner === null ? null : 'owner-1' }) },
    user: { findUnique: async () => opts.owner ?? { createdAt: new Date('2026-01-01'), emailVerified: false } },
    aiUsageEvent: {
      count: async ({ where }: { where: { kind: string; incidentId?: string; createdAt?: { gte: Date } } }) =>
        rows.filter((r) => r.kind === where.kind && (!where.incidentId || r.incidentId === where.incidentId) && (!where.createdAt || r.createdAt >= where.createdAt.gte)).length,
      findFirst: async ({ where, orderBy }: { where: { kind: string; incidentId?: string }; orderBy: { createdAt: 'asc' | 'desc' } }) => {
        const m = rows.filter((r) => r.kind === where.kind && (!where.incidentId || r.incidentId === where.incidentId)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
        const r = orderBy.createdAt === 'asc' ? m[0] : m[m.length - 1];
        return r ? { createdAt: r.createdAt } : null;
      },
      create: async ({ data }: { data: Omit<Row, 'id' | 'createdAt'> }) => {
        const row = { ...data, id: `row-${(seq += 1)}`, createdAt: new Date() } as Row;
        rows.push(row);
        return { id: row.id };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
        Object.assign(rows.find((r) => r.id === where.id)!, data);
      },
    },
    incident: { count: async () => rows.length },
  };
  const prisma = {
    $transaction: async (fn: (t: unknown) => unknown) => {
      if (opts.failQueries) throw new Error('db down');
      return fn(tx);
    },
  };
  const audit = { record: async (e: Record<string, unknown>) => void audits.push(e) };
  return { rows, audits, prisma, audit };
}

function build(env: Record<string, string>, world = fakeWorld()) {
  const config = { aiLimitEnv: env, aiPriceTableJson: undefined };
  const limiter = { acquire: async () => null };
  const window = { tryAcquire: async () => true };
  const svc = new AiGuardrailsService(world.prisma as never, config as never, limiter as never, window as never, world.audit as never);
  return { svc, world };
}

const input = (over: Record<string, unknown> = {}) => ({ tenantId: TENANT, kind: 'diagnosis' as const, modelId: 'm', incidentId: INCIDENT, ...over });

describe('AiGuardrailsService.reserve', () => {
  it('writes a ledger row when the call is allowed, and counts it from then on', async () => {
    const { svc, world } = build({});
    const r = await svc.reserve(input());
    expect(r.id).toBe('row-1');
    expect(world.rows).toHaveLength(1);
    expect(world.rows[0]).toMatchObject({ kind: 'diagnosis', outcome: 'reserved', incidentId: INCIDENT });
  });

  it('refuses the call past the per-organization daily cap, with a 429 and an audit entry, and writes no row', async () => {
    const { svc, world } = build({ AI_DIAGNOSIS_RUNS_PER_ORG_PER_DAY: '2', AI_DIAGNOSIS_COOLDOWN_SECONDS: '0', AI_DIAGNOSIS_RUNS_PER_INCIDENT: '99' });
    await svc.reserve(input());
    await svc.reserve(input({ incidentId: undefined }));
    const err = await svc.reserve(input({ incidentId: undefined })).catch((e) => e);
    expect(err).toBeInstanceOf(AiGuardrailException);
    expect(err.getStatus()).toBe(429);
    expect(err.refusal.code).toBe('org_daily_cap');
    expect(world.rows).toHaveLength(2);
    expect(world.audits[0]).toMatchObject({ action: 'ai.call.refused', outcome: 'denied', tenantId: TENANT });
  });

  it('refuses a fourth run on one incident, and a run inside the cooldown', async () => {
    const { svc } = build({ AI_DIAGNOSIS_COOLDOWN_SECONDS: '0' });
    for (let i = 0; i < 3; i += 1) await svc.reserve(input());
    expect((await svc.reserve(input()).catch((e) => e)).refusal.code).toBe('incident_run_cap');
    const cool = build({});
    await cool.svc.reserve(input());
    expect((await cool.svc.reserve(input()).catch((e) => e)).refusal.code).toBe('incident_cooldown');
  });

  it('the kill switch refuses every kind with 503 and needs no database at all', async () => {
    const world = fakeWorld({ failQueries: true });
    const { svc } = build({ AI_ENABLED: 'false' }, world);
    for (const kind of ['diagnosis', 'chat', 'learning', 'architecture_ingest', 'embedding'] as const) {
      const err = await svc.reserve(input({ kind })).catch((e) => e);
      expect(err.getStatus()).toBe(503);
      expect(err.refusal.code).toBe('ai_disabled');
    }
    expect(world.audits).toHaveLength(0);
  });

  it('refuses when the organization is switched off', async () => {
    const { svc } = build({}, fakeWorld({ aiDisabledAt: new Date() }));
    const err = await svc.reserve(input()).catch((e) => e);
    expect(err.getStatus()).toBe(403);
    expect(err.refusal.code).toBe('org_ai_disabled');
  });

  it('refuses an unverified owner created after the cutover, and grandfathers one created before', async () => {
    const env = { AI_REQUIRE_VERIFIED_EMAIL_SINCE: '2026-10-10T00:00:00Z' };
    const after = build(env, fakeWorld({ owner: { createdAt: new Date('2026-10-11'), emailVerified: false } }));
    expect((await after.svc.reserve(input()).catch((e) => e)).refusal.code).toBe('email_not_verified');
    const before = build(env, fakeWorld({ owner: { createdAt: new Date('2026-09-01'), emailVerified: false } }));
    await expect(before.svc.reserve(input())).resolves.toMatchObject({ id: 'row-1' });
    const verified = build(env, fakeWorld({ owner: { createdAt: new Date('2026-10-11'), emailVerified: true } }));
    await expect(verified.svc.reserve(input())).resolves.toMatchObject({ id: 'row-1' });
  });

  it('fails OPEN when the guard itself breaks, with no row, so a bug never becomes an outage', async () => {
    const { svc } = build({}, fakeWorld({ failQueries: true }));
    const r = await svc.reserve(input());
    expect(r.id).toBeNull();
    await expect(r.settle({ inputTokens: 1, outputTokens: 1, modelCalls: 1, outcome: 'ok' })).resolves.toBeUndefined();
  });

  it('tryReserve returns null on a refusal and rethrows nothing', async () => {
    const { svc } = build({ AI_EMBEDDING_CALLS_PER_ORG_PER_DAY: '0' });
    await expect(svc.tryReserve(input({ kind: 'embedding' }))).resolves.toBeNull();
  });
});

describe('settle and buildBudget', () => {
  it('settle records tokens, and a failure marked earlier keeps its outcome', async () => {
    const { svc, world } = build({});
    const r = await svc.reserve(input());
    await r.markFailed('timeout');
    await r.settle({ inputTokens: 300, outputTokens: 30, modelCalls: 3, outcome: 'ok' });
    expect(world.rows[0]).toMatchObject({ outcome: 'error', inputTokens: 300, outputTokens: 30 });
  });

  it('buildBudget carries the configured ceilings and settles the row from onFinish', async () => {
    const { svc, world } = build({ AI_AGENT_MAX_MODEL_CALLS: '7', AI_AGENT_MAX_TOOL_CALLS: '9', AI_AGENT_MAX_INPUT_TOKENS: '1000' });
    const r = await svc.reserve(input());
    const b = svc.buildBudget(r, TENANT);
    expect(b).toMatchObject({ maxModelCalls: 7, maxToolCalls: 9, maxInputTokens: 1000 });
    await b.onFinish!({ modelCalls: 2, toolCalls: 1, inputTokens: 50, outputTokens: 5, cycleCount: 2, stopped: { code: 'max_tool_calls', message: 'x' } });
    expect(world.rows[0]).toMatchObject({ outcome: 'stopped', inputTokens: 50, outputTokens: 5 });
  });

  it('a structured-output call gets a small model-call ceiling and no tools', async () => {
    const { svc } = build({});
    const r = await svc.reserve(input({ kind: 'learning', incidentId: undefined }));
    expect(svc.buildBudget(r, TENANT)).toMatchObject({ maxModelCalls: 6, maxToolCalls: 0 });
  });
});

describe('count caps', () => {
  it('assertOrgCreationAllowed refuses at the per-person cap', () => {
    const { svc } = build({ ORGS_MAX_PER_USER: '2' });
    expect(() => svc.assertOrgCreationAllowed(1)).not.toThrow();
    expect(() => svc.assertOrgCreationAllowed(2)).toThrow(AiGuardrailException);
  });

  it('assertIncidentAllowed refuses at the daily cap', async () => {
    const { svc } = build({ AI_INCIDENTS_PER_ORG_PER_DAY: '0' });
    await expect(svc.assertIncidentAllowed(TENANT)).rejects.toBeInstanceOf(AiGuardrailException);
  });

  it('checkWidgetBuild returns a refusal when the window is full and null when it admits', async () => {
    const { svc } = build({});
    expect(await svc.checkWidgetBuild(TENANT)).toBeNull();
    const full = new AiGuardrailsService({} as never, { aiLimitEnv: {}, aiPriceTableJson: undefined } as never, {} as never, { tryAcquire: async () => false } as never);
    expect((await full.checkWidgetBuild(TENANT))?.code).toBe('limit_reached');
  });
});
