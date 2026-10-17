// routing-rules.service.spec.ts — specs/20261017-oncall-routing-autopage (T007):
// rules CRUD and order, the catch-all, the dry run, and the approval that any
// change withdraws. An in-memory stand-in for the Prisma calls, filtered by
// tenant the way RLS plus the explicit filter would be.
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '@landfall/persistence';
import type { RoutingRuleCreate } from '@landfall/contracts';
import { RoutingRulesService } from './routing-rules.service';

const T = '11111111-1111-7111-8111-111111111111';
const OTHER = '22222222-2222-7222-8222-222222222222';
const ADMIN = 'aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa';

interface Row { id: string; tenantId: string; [k: string]: unknown }

function fake() {
  let seq = 0;
  const id = () => `00000000-0000-7000-8000-${String(++seq).padStart(12, '0')}`;
  const rules: Row[] = [];
  const approvals: Row[] = [];
  const decisions: Row[] = [];
  const policies: Row[] = [
    { id: 'p-platform', tenantId: T, name: 'Platform', steps: [{ targets: [{ kind: 'user', id: ADMIN }], waitMinutes: 5 }], repeat: 0, archivedAt: null },
    { id: 'p-archived', tenantId: T, name: 'Old', steps: [], repeat: 0, archivedAt: new Date() },
    { id: 'p-other', tenantId: OTHER, name: 'Theirs', steps: [], repeat: 0, archivedAt: null },
  ];
  const sortRules = (a: Row, b: Row) => Number(a['isCatchAll']) - Number(b['isCatchAll']) || (a['position'] as number) - (b['position'] as number);
  const tx = {
    $executeRaw: async () => 0,
    onCallRoutingRule: {
      findMany: async ({ where }: { where: { tenantId: string } }) => rules.filter((r) => r.tenantId === where.tenantId).sort(sortRules),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: id(), ...data } as Row;
        rules.push(row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const r = rules.find((x) => x.id === where.id)!;
        Object.assign(r, data);
        return r;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        rules.splice(rules.findIndex((x) => x.id === where.id), 1);
      },
    },
    onCallAutoPageApproval: {
      findFirst: async ({ where }: { where: { tenantId: string } }) => approvals.filter((a) => a.tenantId === where.tenantId).at(-1) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: id(), decidedAt: new Date(Date.now() + approvals.length), ...data } as unknown as Row;
        approvals.push(row);
        return row;
      },
    },
    onCallRoutingDecision: {
      count: async ({ where }: { where: { tenantId: string; pagedAt: { gte: Date } } }) =>
        decisions.filter((d) => d.tenantId === where.tenantId && d['pagedAt'] && (d['pagedAt'] as Date) >= where.pagedAt.gte).length,
    },
    onCallEscalationPolicy: {
      findMany: async ({ where }: { where: { tenantId: string; id: { in: string[] } } }) => policies.filter((p) => p.tenantId === where.tenantId && where.id.in.includes(p.id)),
    },
  };
  const prisma = {
    ...tx,
    user: { findUnique: async () => ({ displayName: 'Ravi Admin', email: 'ravi@acme.example' }) },
    $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  } as unknown as PrismaService;
  return { prisma, rules, approvals, decisions, policies };
}

function build(config: Partial<{ autoPageEnabled: boolean; autoPageMaxRounds: number; autoPageWindowMinutes: number }> = {}) {
  const f = fake();
  const audit = { record: jest.fn(async () => undefined) };
  const cfg = { autoPageEnabled: true, autoPageMaxRounds: 10, autoPageWindowMinutes: 10, ...config };
  const service = new RoutingRulesService(f.prisma, audit as never, cfg as never);
  return { ...f, audit, service };
}

const rule = (over: Partial<RoutingRuleCreate> = {}): RoutingRuleCreate => ({
  name: 'Checkout critical',
  enabled: true,
  conditions: { sources: ['datadog'], severities: ['sev1', 'sev2'] },
  action: { policy: { provider: 'native', id: 'p-platform' }, urgency: 'high' },
  supportHours: null,
  ...over,
});

describe('RoutingRulesService rules', () => {
  it('creates in order, keeps the catch-all last, and audits every change', async () => {
    const h = build();
    const catchAll = await h.service.create(T, ADMIN, rule({ name: 'Everything else', isCatchAll: true, conditions: {} }));
    const a = await h.service.create(T, ADMIN, rule({ name: 'A' }));
    const b = await h.service.create(T, ADMIN, rule({ name: 'B' }));
    const { items } = await h.service.list(T);
    expect(items.map((r) => [r.name, r.position, r.isCatchAll])).toEqual([
      ['A', 1, false],
      ['B', 2, false],
      ['Everything else', 3, true],
    ]);
    expect(catchAll.conditions).toEqual({});
    await h.service.reorder(T, ADMIN, [b.id, a.id]);
    expect((await h.service.list(T)).items.map((r) => r.name)).toEqual(['B', 'A', 'Everything else']);
    await h.service.patch(T, a.id, ADMIN, { enabled: false });
    await h.service.remove(T, b.id, ADMIN);
    expect((await h.service.list(T)).items.map((r) => [r.name, r.position, r.enabled])).toEqual([
      ['A', 1, false],
      ['Everything else', 2, true],
    ]);
    expect(h.audit.record.mock.calls.map((c) => (c as unknown as [{ action: string }])[0].action)).toEqual([
      'oncall.routing.rule.created',
      'oncall.routing.rule.created',
      'oncall.routing.rule.created',
      'oncall.routing.rules.reordered',
      'oncall.routing.rule.updated',
      'oncall.routing.rule.deleted',
    ]);
  });

  it('refuses a second catch-all, an archived or foreign policy, and a bad order', async () => {
    const h = build();
    await h.service.create(T, ADMIN, rule({ isCatchAll: true, conditions: {} }));
    await expect(h.service.create(T, ADMIN, rule({ isCatchAll: true, conditions: {} }))).rejects.toBeInstanceOf(ConflictException);
    await expect(h.service.create(T, ADMIN, rule({ action: { policy: { provider: 'native', id: 'p-archived' }, urgency: 'high' } }))).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.service.create(T, ADMIN, rule({ action: { policy: { provider: 'native', id: 'p-other' }, urgency: 'high' } }))).rejects.toBeInstanceOf(BadRequestException);
    const a = await h.service.create(T, ADMIN, rule());
    await expect(h.service.reorder(T, ADMIN, [])).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.service.reorder(T, ADMIN, [a.id, 'x'])).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a patch cannot give the catch-all conditions or empty a rule', async () => {
    const h = build();
    const c = await h.service.create(T, ADMIN, rule({ isCatchAll: true, conditions: {} }));
    const a = await h.service.create(T, ADMIN, rule());
    await expect(h.service.patch(T, c.id, ADMIN, { conditions: { sources: ['x'] } })).rejects.toBeInstanceOf(BadRequestException);
    await expect(h.service.patch(T, a.id, ADMIN, { conditions: {} })).rejects.toBeInstanceOf(BadRequestException);
  });

  it("another organization's rule is a 404", async () => {
    const h = build();
    const a = await h.service.create(T, ADMIN, rule());
    await expect(h.service.patch(OTHER, a.id, ADMIN, { enabled: false })).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.remove(OTHER, a.id, ADMIN)).rejects.toBeInstanceOf(NotFoundException);
    expect((await h.service.list(OTHER)).items).toEqual([]);
  });
});

describe('RoutingRulesService approval', () => {
  it('starts with none; a grant names the approver by display name', async () => {
    const h = build();
    expect(await h.service.approval(T)).toEqual({ valid: false, status: 'none', needsReapproval: false });
    await h.service.create(T, ADMIN, rule());
    const granted = await h.service.grant(T, ADMIN);
    expect(granted).toMatchObject({ valid: true, status: 'granted', needsReapproval: false, decidedByName: 'Ravi Admin' });
    expect(granted.decidedAt).toEqual(expect.any(String));
    expect(JSON.stringify(granted)).not.toContain(ADMIN);
  });

  it('any rule edit, reorder or routed policy edit withdraws it', async () => {
    const h = build();
    const a = await h.service.create(T, ADMIN, rule({ name: 'A' }));
    const b = await h.service.create(T, ADMIN, rule({ name: 'B', conditions: { sources: ['grafana'] } }));
    await h.service.grant(T, ADMIN);
    await h.service.patch(T, a.id, ADMIN, { name: 'renamed' });
    expect((await h.service.approval(T)).valid).toBe(true); // a name is not what is approved
    await h.service.reorder(T, ADMIN, [b.id, a.id]);
    expect(await h.service.approval(T)).toMatchObject({ valid: false, status: 'granted', needsReapproval: true });
    await h.service.grant(T, ADMIN);
    h.policies[0]['steps'] = [{ targets: [{ kind: 'user', id: ADMIN }], waitMinutes: 10 }];
    expect((await h.service.approval(T)).needsReapproval).toBe(true);
  });

  it('revoke is idempotent; a grant with no enabled rule is refused', async () => {
    const h = build();
    await expect(h.service.grant(T, ADMIN)).rejects.toBeInstanceOf(BadRequestException);
    await h.service.create(T, ADMIN, rule());
    await h.service.grant(T, ADMIN);
    expect(await h.service.revoke(T, ADMIN)).toMatchObject({ valid: false, status: 'revoked', needsReapproval: false });
    await h.service.revoke(T, ADMIN);
    expect(h.approvals.filter((a) => a['status'] === 'revoked')).toHaveLength(1);
  });
});

describe('RoutingRulesService.test (dry run)', () => {
  it('names the rule, the policy by name, the urgency and the outcome; writes nothing', async () => {
    const h = build();
    await h.service.create(T, ADMIN, rule({ action: { policy: { provider: 'native', id: 'p-platform' }, urgency: 'dynamic' } }));
    const before = h.audit.record.mock.calls.length;
    const r = await h.service.test(T, { source: 'datadog', severity: 'sev1' });
    expect(r).toMatchObject({ ruleName: 'Checkout critical', policy: { provider: 'native', id: 'p-platform', name: 'Platform' }, urgency: 'dynamic', effectiveUrgency: 'high', hours: 'none', outcome: 'not-approved' });
    await h.service.grant(T, ADMIN);
    expect((await h.service.test(T, { source: 'datadog', severity: 'sev2' })).outcome).toBe('paged');
    expect(h.audit.record.mock.calls.length).toBe(before + 1); // only the grant
    expect(h.decisions).toHaveLength(0);
  });

  it('reports no-match, excluded, disabled, rate-limited and a hold with its release and zone', async () => {
    const h = build({ autoPageMaxRounds: 1 });
    await h.service.create(T, ADMIN, rule({
      supportHours: { zone: 'Europe/London', windows: [{ days: ['mon', 'tue', 'wed', 'thu', 'fri'], from: '08:00', to: '18:00' }], outside: 'hold' },
    }));
    await h.service.grant(T, ADMIN);
    expect(await h.service.test(T, { source: 'sentry', severity: 'sev1' })).toMatchObject({ ruleId: null, hours: 'none', outcome: 'no-match' });
    expect((await h.service.test(T, { source: 'pagerduty', severity: 'sev1' })).outcome).toBe('excluded');
    const held = await h.service.test(T, { source: 'datadog', severity: 'sev1', at: '2026-10-17T02:10:00.000Z' });
    expect(held).toMatchObject({ hours: 'hold', outcome: 'held', zone: 'Europe/London', releaseAt: '2026-10-19T07:00:00.000Z' });
    const open = { source: 'datadog', severity: 'sev1' as const, at: '2026-10-14T09:00:00.000Z' };
    h.decisions.push({ id: 'd', tenantId: T, pagedAt: new Date() });
    expect((await h.service.test(T, open)).outcome).toBe('rate-limited');
    const off = build({ autoPageEnabled: false });
    await off.service.create(T, ADMIN, rule());
    expect((await off.service.test(T, open)).outcome).toBe('disabled');
  });
});
