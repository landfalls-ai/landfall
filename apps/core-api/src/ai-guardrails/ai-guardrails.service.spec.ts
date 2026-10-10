import { Logger } from '@nestjs/common';
import { AiGuardrailException } from './ai-guardrail.exception';
import { AiGuardrailsService } from './ai-guardrails.service';

const TENANT = '00000000-0000-4000-8000-000000000001';
const INCIDENT = '00000000-0000-4000-8000-0000000000aa';

interface Row { id: string; tenantId: string; kind: string; incidentId?: string; createdAt: Date; outcome: string; inputTokens?: number; outputTokens?: number; stopReason?: string | null }

/** Mirrors COUNTS_AS_A_RUN: a row that never became a run is not counted. */
const countsAsRun = (r: Row, where: { OR?: unknown }) => !where.OR || !['claim_failed', 'not_started'].includes(r.stopReason ?? '');

/** An in-memory stand-in for the Prisma client: just the calls the service makes, inside one fake transaction. */
type Person = { createdAt: Date; emailVerified: boolean };

function fakeWorld(opts: { aiDisabledAt?: Date | null; owner?: Person | null; users?: Record<string, Person>; failQueries?: boolean; artifactUsage?: { n: number; total: number } | Error; killRow?: string | null | Error; bootRow?: Record<string, boolean> | Error } = {}) {
  const counters2 = { killReads: 0 };
  const rows: Row[] = [];
  const audits: Array<Record<string, unknown>> = [];
  const counters = { transactions: 0, advisoryLocks: 0, rawQueries: 0 };
  const raw: { sql: string } = { sql: '' };
  let seq = 0;
  const tx = {
    // withTenant itself runs a set_config statement through here; only a real advisory lock is counted.
    $executeRaw: async (strings: TemplateStringsArray) => {
      if (strings.join('').includes('pg_advisory')) counters.advisoryLocks += 1;
    },
    $queryRaw: async (strings: TemplateStringsArray) => {
      counters.rawQueries += 1;
      raw.sql = strings.join('?');
      if (opts.artifactUsage instanceof Error) throw opts.artifactUsage;
      return [opts.artifactUsage ?? { n: 0, total: 0 }];
    },
    organization: { findUnique: async () => ({ aiDisabledAt: opts.aiDisabledAt ?? null, ownerUserId: opts.owner === null ? null : 'owner-1' }) },
    user: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === 'owner-1' ? (opts.owner ?? { createdAt: new Date('2026-01-01'), emailVerified: false }) : (opts.users?.[where.id] ?? null),
    },
    aiUsageEvent: {
      count: async ({ where }: { where: { kind: string; incidentId?: string; createdAt?: { gte: Date }; OR?: unknown } }) =>
        rows.filter((r) => r.kind === where.kind && (!where.incidentId || r.incidentId === where.incidentId) && (!where.createdAt || r.createdAt >= where.createdAt.gte) && countsAsRun(r, where)).length,
      findFirst: async ({ where, orderBy }: { where: { kind: string; incidentId?: string; OR?: unknown }; orderBy: { createdAt: 'asc' | 'desc' } }) => {
        const m = rows.filter((r) => r.kind === where.kind && (!where.incidentId || r.incidentId === where.incidentId) && countsAsRun(r, where)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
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
    incident: {
      count: async () => {
        throw new Error('the manual incident cap must not read the incidents table (finding 2)');
      },
    },
  };
  const prisma = {
    platformSetting: {
      findUnique: async () => {
        counters2.killReads += 1;
        if (opts.killRow instanceof Error) throw opts.killRow;
        return opts.killRow == null ? null : { value: opts.killRow };
      },
    },
    $queryRaw: async () => {
      if (opts.bootRow instanceof Error) throw opts.bootRow;
      return [opts.bootRow ?? { exists: true, can_select: true, can_insert: true, can_update: true }];
    },
    $transaction: async (fn: (t: unknown) => unknown) => {
      counters.transactions += 1;
      if (opts.failQueries) throw new Error('db down');
      return fn(tx);
    },
  };
  const audit = { record: async (e: Record<string, unknown>) => void audits.push(e) };
  return { rows, audits, prisma, audit, counters, counters2, raw };
}

function build(env: Record<string, string>, world = fakeWorld(), admit: (scope: string) => boolean = () => true) {
  const config = { aiLimitEnv: env, aiPriceTableJson: undefined };
  const acquired: unknown[][] = [];
  const limiter = { acquire: async (...args: unknown[]) => (acquired.push(args), null) };
  const spent: string[] = [];
  const window = { tryAcquire: async (scope: string) => (spent.push(scope), admit(scope)) };
  const svc = new AiGuardrailsService(world.prisma as never, config as never, limiter as never, window as never, world.audit as never);
  return { svc, world, spent, acquired };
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

});

describe('who the verified email rule checks (finding 3)', () => {
  const env = { AI_REQUIRE_VERIFIED_EMAIL_SINCE: '2026-10-10T00:00:00Z' };
  const unverifiedNew: Person = { createdAt: new Date('2026-10-12'), emailVerified: false };

  it('checks the organization OWNER, which covers webhook launched and background calls that have no actor', async () => {
    const err = await build(env, fakeWorld({ owner: unverifiedNew })).svc.reserve(input()).catch((e) => e);
    expect(err.refusal.code).toBe('email_not_verified');
  });

  it('an organization with NO owner is allowed, deliberately: nobody to refuse, and a system org must never be locked out', async () => {
    await expect(build(env, fakeWorld({ owner: null })).svc.reserve(input())).resolves.toMatchObject({ id: 'row-1' });
  });

  it('never looks a user up by the actor id (INV-1: a session subject is not compared with users.id here)', async () => {
    const world = fakeWorld({ owner: { createdAt: new Date('2026-10-11'), emailVerified: true } });
    const lookups: string[] = [];
    const find = world.prisma.$transaction;
    world.prisma.$transaction = async (fn: (t: unknown) => unknown) =>
      find(async (t: any) => {
        const original = t.user.findUnique;
        t.user.findUnique = async (a: { where: { id: string } }) => (lookups.push(a.where.id), original(a));
        return fn(t);
      });
    await build(env, world).svc.reserve(input({ actorId: '00000000-0000-4000-8000-0000000000bb' }));
    expect(lookups).toEqual(['owner-1']); // only the organization's owner was read
  });
});


describe('reserveEmbedding, the cheap path (finding 6)', () => {
  it('takes no advisory lock and no per-call transaction: the org gate is cached, the cap is a window', async () => {
    const { svc, world, spent } = build({});
    for (let i = 0; i < 5; i += 1) expect(await svc.reserveEmbedding(TENANT, 'titan')).not.toBeNull();
    expect(world.counters.advisoryLocks).toBe(0);
    expect(world.counters.transactions).toBe(1); // ONE gate lookup, then served from the cache
    expect(spent).toEqual(Array(5).fill(`embed:${TENANT}`));
  });

  it('still enforces the daily cap, through the window, and a refusal is null (degrade to lexical)', async () => {
    const { svc } = build({}, fakeWorld(), () => false);
    expect(await svc.reserveEmbedding(TENANT, 'titan')).toBeNull();
  });

  it('is gated by the kill switch, the organization switch and an unverified owner', async () => {
    expect(await build({ AI_ENABLED: 'false' }).svc.reserveEmbedding(TENANT, 'm')).toBeNull();
    expect(await build({}, fakeWorld({ aiDisabledAt: new Date() })).svc.reserveEmbedding(TENANT, 'm')).toBeNull();
    const unverified = fakeWorld({ owner: { createdAt: new Date('2026-10-12'), emailVerified: false } });
    expect(await build({ AI_REQUIRE_VERIFIED_EMAIL_SINCE: '2026-10-10T00:00:00Z' }, unverified).svc.reserveEmbedding(TENANT, 'm')).toBeNull();
  });

  it('writes the ledger row once, when the call settles, with the real tokens', async () => {
    const { svc, world } = build({});
    const r = (await svc.reserveEmbedding(TENANT, 'titan'))!;
    expect(world.rows).toHaveLength(0);
    await r.settle({ inputTokens: 42, outputTokens: 0, modelCalls: 1, outcome: 'ok' });
    expect(world.rows).toHaveLength(1);
    expect(world.rows[0]).toMatchObject({ kind: 'embedding', inputTokens: 42, outcome: 'ok' });
  });

  it('fails open when the gate lookup breaks: the embedding still runs', async () => {
    const { svc } = build({}, fakeWorld({ failQueries: true }));
    expect(await svc.reserveEmbedding(TENANT, 'titan')).not.toBeNull();
  });
});

describe('assertArtifactAllowed (finding 7)', () => {
  it('does ONE scan for both caps, and the size cast is guarded so a bad row cannot make the query throw', async () => {
    const world = fakeWorld({ artifactUsage: { n: 1, total: 100 } });
    await build({}, world).svc.assertArtifactAllowed(TENANT, 10);
    expect(world.counters.rawQueries).toBe(1);
    expect(world.raw.sql).toContain("payload->>'size' ~ '^[0-9]{1,15}$'");
    expect(world.raw.sql).toMatch(/CASE WHEN .* THEN \(payload->>'size'\)::bigint ELSE 0 END/);
  });

  it('refuses at the count cap and at the byte cap, and says which', async () => {
    const count = await build({ ARTIFACTS_MAX_PER_ORG: '3' }, fakeWorld({ artifactUsage: { n: 3, total: 0 } })).svc.assertArtifactAllowed(TENANT, 10).catch((e) => e);
    expect(count.refusal.message).toMatch(/shared files/);
    const bytes = await build({ ARTIFACTS_MAX_BYTES_PER_ORG: '1000' }, fakeWorld({ artifactUsage: { n: 1, total: 995 } })).svc.assertArtifactAllowed(TENANT, 10).catch((e) => e);
    expect(bytes.refusal.message).toMatch(/bytes of shared files/);
    await expect(build({ ARTIFACTS_MAX_BYTES_PER_ORG: '1000' }, fakeWorld({ artifactUsage: { n: 1, total: 990 } })).svc.assertArtifactAllowed(TENANT, 10)).resolves.toBeUndefined();
  });

  it('when the check itself fails the upload is allowed and the failure is logged, not thrown', async () => {
    await expect(build({}, fakeWorld({ artifactUsage: new Error('db') })).svc.assertArtifactAllowed(TENANT, 10)).resolves.toBeUndefined();
  });
});

describe('the AI kill switch is read at runtime (review M3)', () => {
  const TTL = 10_000;
  afterEach(() => jest.restoreAllMocks());

  it('a platform_settings row of false stops every call within the cache TTL, though the boot default is on', async () => {
    const { svc } = build({}, fakeWorld({ killRow: 'false' }));
    for (const kind of ['diagnosis', 'chat', 'learning', 'architecture_ingest'] as const) {
      const err = await svc.reserve(input({ kind, incidentId: undefined })).catch((e) => e);
      expect(err.refusal.code).toBe('ai_disabled');
      expect(err.getStatus()).toBe(503);
    }
    expect(await svc.reserveEmbedding(TENANT, 'm')).toBeNull();
  });

  it('a row of true turns AI back on although the boot default (AI_ENABLED=false) is off: the row wins in both directions', async () => {
    const { svc } = build({ AI_ENABLED: 'false' }, fakeWorld({ killRow: 'true' }));
    await expect(svc.reserve(input())).resolves.toMatchObject({ id: 'row-1' });
  });

  it('with no row, or a value that is not a switch, the boot default applies', async () => {
    expect(await build({}, fakeWorld({ killRow: null })).svc.aiEnabled()).toBe(true);
    expect(await build({ AI_ENABLED: 'false' }, fakeWorld({ killRow: null })).svc.aiEnabled()).toBe(false);
    expect(await build({}, fakeWorld({ killRow: 'maybe' })).svc.aiEnabled()).toBe(true);
  });

  it('is cached for a short time, then read again, so a flip shows within seconds without a read per call', async () => {
    const world = fakeWorld({ killRow: 'true' });
    const { svc } = build({}, world);
    let now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    await svc.aiEnabled();
    await svc.aiEnabled();
    expect(world.counters2.killReads).toBe(1);
    now += TTL + 1;
    await svc.aiEnabled();
    expect(world.counters2.killReads).toBe(2);
  });

  it('when the row cannot be read the last known answer stands: a switch must not fail into an outage', async () => {
    const world = fakeWorld({ killRow: 'false' });
    const { svc } = build({}, world);
    let now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    expect(await svc.aiEnabled()).toBe(false);
    (world.prisma as unknown as { platformSetting: { findUnique: () => Promise<never> } }).platformSetting.findUnique = async () => {
      throw new Error('db blip');
    };
    now += TTL + 1;
    expect(await svc.aiEnabled()).toBe(false); // still off, not silently back on
  });
});

describe('a broken guard (review S1)', () => {
  afterEach(() => jest.restoreAllMocks());
  const logged = () => jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

  it('REFUSES the kinds that have a fallback, with a 503 and a marker an alarm can watch', async () => {
    const spy = logged();
    for (const kind of ['learning', 'architecture_ingest'] as const) {
      const { svc } = build({}, fakeWorld({ failQueries: true }));
      const err = await svc.reserve(input({ kind, incidentId: undefined })).catch((e) => e);
      expect(err.refusal.code).toBe('guard_unavailable');
      expect(err.getStatus()).toBe(503);
    }
    expect(spy.mock.calls.map((c) => String(c[0])).every((m) => m.includes('AI_GUARDRAIL_FAIL_CLOSED'))).toBe(true);
  });

  it('still fails OPEN for investigations and chat, but now says so with the fail open marker', async () => {
    const spy = logged();
    for (const kind of ['diagnosis', 'chat'] as const) {
      const r = await build({}, fakeWorld({ failQueries: true })).svc.reserve(input({ kind }));
      expect(r.id).toBeNull();
    }
    expect(spy.mock.calls.map((c) => String(c[0])).every((m) => m.includes('AI_GUARDRAIL_FAIL_OPEN'))).toBe(true);
  });

  it('the boot check passes when the ledger is readable and writable', async () => {
    expect(await build({}, fakeWorld()).svc.bootCheck()).toBe(true);
  });

  it.each([
    ['the table is missing', { exists: false, can_select: false, can_insert: false, can_update: false }],
    ['the role cannot write', { exists: true, can_select: true, can_insert: false, can_update: true }],
    ['the query fails', new Error('permission denied')],
  ])('the boot check says so loudly, with the marker, when %s, and never throws', async (_n, bootRow) => {
    const spy = logged();
    expect(await build({}, fakeWorld({ bootRow })).svc.bootCheck()).toBe(false);
    expect(String(spy.mock.calls[0]![0])).toContain('AI_GUARDRAIL_BOOT_CHECK_FAILED');
  });
});

describe('the global daily cap (review S7) and runs that never started', () => {
  const NO_COOLDOWN = { AI_DIAGNOSIS_COOLDOWN_SECONDS: '0' };

  it('refuses with a 503 for everyone when the platform wide window is full, and the row does not count', async () => {
    const full = build(NO_COOLDOWN, fakeWorld(), (s) => s !== 'ai:global-calls-day');
    const err = await full.svc.reserve(input()).catch((e) => e);
    expect(err.refusal.code).toBe('global_daily_cap');
    expect(err.getStatus()).toBe(503);
    expect(full.world.rows[0]).toMatchObject({ outcome: 'error', stopReason: 'not_started' });
  });

  it("a run refused by the global cap does not use up the incident's own runs", async () => {
    const world = fakeWorld();
    let open = false;
    const { svc } = build({ ...NO_COOLDOWN, AI_DIAGNOSIS_RUNS_PER_INCIDENT: '3' }, world, (s) => (s === 'ai:global-calls-day' ? open : true));
    await svc.reserve(input()).catch(() => undefined); // refused, written as not_started
    open = true;
    for (let i = 0; i < 3; i += 1) await expect(svc.reserve(input())).resolves.toBeDefined();
    expect((await svc.reserve(input()).catch((e) => e)).refusal.code).toBe('incident_run_cap');
  });

  it('a run whose claim failed does not count toward the cap either', async () => {
    const { svc } = build({ ...NO_COOLDOWN, AI_DIAGNOSIS_RUNS_PER_INCIDENT: '1' });
    const r = await svc.reserve(input());
    await r.markFailed('claim_failed');
    await expect(svc.reserve(input())).resolves.toBeDefined();
  });

  it('embeddings are not subject to the global run cap', async () => {
    const { svc } = build({}, fakeWorld(), (s) => s !== 'ai:global-calls-day');
    expect(await svc.reserveEmbedding(TENANT, 'm')).not.toBeNull();
  });

  it('the global window is taken only after the organization checks pass, so an org refusal spends none of it', async () => {
    const { svc, spent } = build({ AI_DIAGNOSIS_RUNS_PER_ORG_PER_DAY: '1', ...NO_COOLDOWN, AI_DIAGNOSIS_RUNS_PER_INCIDENT: '9' });
    await svc.reserve(input());
    await svc.reserve(input()).catch(() => undefined); // refused by the org cap
    expect(spent.filter((s) => s === 'ai:global-calls-day')).toHaveLength(1);
  });
});

describe('wording and windows (review S3)', () => {
  it('the artifact caps are rolling 24 hour windows, and say per day', async () => {
    const world = fakeWorld({ artifactUsage: { n: 3, total: 0 } });
    const err = await build({ ARTIFACTS_MAX_PER_ORG: '3' }, world).svc.assertArtifactAllowed(TENANT, 10).catch((e) => e);
    expect(world.raw.sql).toContain('occurred_at >=');
    expect(err.refusal.message).toMatch(/shared files per day/);
  });

  it('the organizations per person limit is permanent, so it never says try again later', () => {
    let caught: AiGuardrailException | undefined;
    try {
      build({ ORGS_MAX_PER_USER: '2' }).svc.assertOrgCreationAllowed(2);
    } catch (e) {
      caught = e as AiGuardrailException;
    }
    expect(caught!.refusal.message).not.toMatch(/try again|later/i);
    expect(caught!.refusal.message).toMatch(/limit, not a delay/);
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

  it.each(['learning', 'architecture_ingest'] as const)(
    'a structured-output call (%s) has a small model-call ceiling and NO tool ceiling, because its answer is a tool call (review M1)',
    async (kind) => {
      const { svc } = build({});
      const r = await svc.reserve(input({ kind, incidentId: undefined }));
      const b = svc.buildBudget(r, TENANT);
      expect(b.maxModelCalls).toBe(6);
      expect('maxToolCalls' in b).toBe(false); // the old `maxToolCalls: 0` cancelled the only call of every such run
    },
  );

  it('an agent run keeps its tool ceiling', async () => {
    const { svc } = build({ AI_AGENT_MAX_TOOL_CALLS: '9' });
    const r = await svc.reserve(input());
    expect(svc.buildBudget(r, TENANT).maxToolCalls).toBe(9);
  });

  it("the run's own deadline reaches the limiter, so a full window is waited out until then (review M2)", async () => {
    const { svc, acquired } = build({});
    const r = await svc.reserve(input());
    const before = Date.now();
    await svc.buildBudget(r, TENANT, 120_000).beforeModelCall!();
    const deadlineAt = acquired[0]![4] as number;
    expect(deadlineAt).toBeGreaterThanOrEqual(before + 120_000);
    expect(deadlineAt).toBeLessThan(before + 121_000);
    // A caller with no run timeout passes no deadline: the limiter then falls back to its own maximum wait.
    await svc.buildBudget(r, TENANT).beforeModelCall!();
    expect(acquired[1]![4]).toBeUndefined();
  });
});

describe('count caps', () => {
  it('assertOrgCreationAllowed refuses at the per-person cap', () => {
    const { svc } = build({ ORGS_MAX_PER_USER: '2' });
    expect(() => svc.assertOrgCreationAllowed(1)).not.toThrow();
    expect(() => svc.assertOrgCreationAllowed(2)).toThrow(AiGuardrailException);
  });

  it('assertIncidentAllowed counts only MANUAL declarations: its own window, never the incidents table (finding 2)', async () => {
    // The fake incidents table THROWS if it is read, so reading it (the old behavior, which let an alert
    // storm refuse a responder declaring an incident by hand) fails this test.
    const open = build({}, fakeWorld());
    await expect(open.svc.assertIncidentAllowed(TENANT)).resolves.toBeUndefined();
    expect(open.spent).toEqual([`incident-declared:${TENANT}`]);
    const full = build({}, fakeWorld(), () => false);
    await expect(full.svc.assertIncidentAllowed(TENANT, 'actor-1')).rejects.toBeInstanceOf(AiGuardrailException);
    expect(full.world.audits[0]).toMatchObject({ action: 'organization.incident_declared.refused', outcome: 'denied' });
  });

  it('checkWidgetBuild returns a refusal when the window is full and null when it admits', async () => {
    const { svc } = build({});
    expect(await svc.checkWidgetBuild(TENANT)).toBeNull();
    const full = new AiGuardrailsService({} as never, { aiLimitEnv: {}, aiPriceTableJson: undefined } as never, {} as never, { tryAcquire: async () => false } as never);
    expect((await full.checkWidgetBuild(TENANT))?.code).toBe('limit_reached');
  });
});
