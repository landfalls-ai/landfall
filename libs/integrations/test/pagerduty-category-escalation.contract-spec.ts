// pagerduty-category-escalation.contract-spec.ts (epic #640, story #644, senior
// design review M2/M3/M4, research.md R0/R4) — `parseCategoryEscalationPolicies`
// and `PagerDutyIntegrationAdapter.validateReferences`, the save-time reference
// check for the new `categoryEscalationPolicies` config field. Uses an INJECTED
// FAKE @pagerduty/pdjs client — NO real pagerduty.com call, matching this
// codebase's existing PagerDuty adapter test convention.
import { PagerDutyIntegrationAdapter, parseCategoryEscalationPolicies, type PdClientLike } from '../src';

interface GetCall { resource: string }

function fakePd(responses: Record<string, { ok?: boolean; status?: number; data?: unknown } | (() => never)>): {
  factory: (token: string) => PdClientLike;
  calls: GetCall[];
} {
  const calls: GetCall[] = [];
  const factory = (): PdClientLike => ({
    async get(resource) {
      calls.push({ resource });
      const match = Object.keys(responses).find((k) => resource.startsWith(k));
      const entry = match ? responses[match] : { ok: true, data: {} };
      if (typeof entry === 'function') return entry();
      return entry;
    },
    // 195-paging-sync extended `PdClientLike` with the write half (`put`/`post`).
    // This contract-spec only exercises `validateReferences`, which never
    // writes — these two are never expected to be called.
    async put() {
      throw new Error('unexpected PagerDuty PUT in categoryEscalationPolicies contract test');
    },
    async post() {
      throw new Error('unexpected PagerDuty POST in categoryEscalationPolicies contract test');
    },
  });
  return { factory, calls };
}

function levelWithTarget(policyId = 'anything') {
  return {
    ok: true,
    data: { escalation_policy: { escalation_rules: [{ targets: [{ type: 'user_reference', id: policyId, summary: 'On-call' }] }] } },
  };
}

describe('parseCategoryEscalationPolicies (research.md R0/M2 — canonical location)', () => {
  it('parses a multi-entry comma-separated string', () => {
    expect(parseCategoryEscalationPolicies('security=P1,billing=P2')).toEqual({ security: 'P1', billing: 'P2' });
  });

  it('trims whitespace around category and policy id', () => {
    expect(parseCategoryEscalationPolicies(' security = P1 , billing = P2 ')).toEqual({ security: 'P1', billing: 'P2' });
  });

  it('is total: absent/empty/malformed input never throws', () => {
    expect(parseCategoryEscalationPolicies(undefined)).toEqual({});
    expect(parseCategoryEscalationPolicies(null)).toEqual({});
    expect(parseCategoryEscalationPolicies('')).toEqual({});
    expect(parseCategoryEscalationPolicies('   ')).toEqual({});
    expect(parseCategoryEscalationPolicies(42)).toEqual({});
    // malformed entries are SKIPPED, never thrown — defensive, read every sweep tick.
    expect(parseCategoryEscalationPolicies('security,billing=P2,=P3,foo=')).toEqual({ billing: 'P2' });
  });

  it('a duplicate category in the same string: the LAST entry wins at READ time (deterministic, never throws) — SAVE time rejects this instead, see validateReferences below', () => {
    expect(parseCategoryEscalationPolicies('security=P1,security=P2')).toEqual({ security: 'P2' });
  });

  it('is case-sensitive, matching Incident.category\'s own un-normalized storage (senior review nit)', () => {
    expect(parseCategoryEscalationPolicies('Security=P1')).toEqual({ Security: 'P1' });
    expect(parseCategoryEscalationPolicies('Security=P1').security).toBeUndefined();
  });
});

describe('PagerDutyIntegrationAdapter.validateReferences (senior design review M2/M3/M4, S3)', () => {
  it('passes with no categoryEscalationPolicies entries at all', async () => {
    const a = new PagerDutyIntegrationAdapter(fakePd({}).factory);
    await expect(a.validateReferences({ apiToken: 'tok' }, { tenantId: 't' })).resolves.toBeUndefined();
  });

  it('passes when every named policy id resolves to at least one usable level', async () => {
    const pd = fakePd({ '/escalation_policies/PABC123': levelWithTarget() });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    await expect(
      a.validateReferences({ apiToken: 'tok', categoryEscalationPolicies: 'security=PABC123' }, { tenantId: 't' }),
    ).resolves.toBeUndefined();
  });

  it('REJECTS on a genuine not-found (HTTP 404) policy id', async () => {
    const pd = fakePd({ '/escalation_policies/PBAD': { ok: false, status: 404 } });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const reason = await a.validateReferences({ apiToken: 'tok', categoryEscalationPolicies: 'security=PBAD' }, { tenantId: 't' });
    expect(reason).toMatch(/PBAD/);
  });

  it('REJECTS a policy that resolves with zero usable levels', async () => {
    const pd = fakePd({ '/escalation_policies/PEMPTY': { ok: true, data: { escalation_policy: { escalation_rules: [] } } } });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const reason = await a.validateReferences({ apiToken: 'tok', categoryEscalationPolicies: 'security=PEMPTY' }, { tenantId: 't' });
    expect(reason).toMatch(/PEMPTY/);
  });

  it('lists every bad id when several are named', async () => {
    const pd = fakePd({
      '/escalation_policies/PGOOD': levelWithTarget(),
      '/escalation_policies/PBAD1': { ok: false, status: 404 },
      '/escalation_policies/PBAD2': { ok: false, status: 404 },
    });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const reason = await a.validateReferences(
      { apiToken: 'tok', categoryEscalationPolicies: 'security=PGOOD,billing=PBAD1,ops=PBAD2' },
      { tenantId: 't' },
    );
    expect(reason).toMatch(/PBAD1/);
    expect(reason).toMatch(/PBAD2/);
    expect(reason).not.toMatch(/PGOOD/);
  });

  it('S3: PASSES THROUGH (never rejects) a transient/5xx failure — must never block an unrelated save', async () => {
    const pd = fakePd({ '/escalation_policies/PABC123': { ok: false, status: 503 } });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    await expect(
      a.validateReferences({ apiToken: 'tok', categoryEscalationPolicies: 'security=PABC123' }, { tenantId: 't' }),
    ).resolves.toBeUndefined();
  });

  it('S3: PASSES THROUGH a network/thrown error with no HTTP status', async () => {
    const pd = fakePd({
      '/escalation_policies/PABC123': () => {
        throw new Error('ECONNRESET');
      },
    });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    await expect(
      a.validateReferences({ apiToken: 'tok', categoryEscalationPolicies: 'security=PABC123' }, { tenantId: 't' }),
    ).resolves.toBeUndefined();
  });

  it('passes through (never throws, never rejects) when apiToken is absent', async () => {
    const a = new PagerDutyIntegrationAdapter(fakePd({}).factory);
    await expect(
      a.validateReferences({ categoryEscalationPolicies: 'security=PABC123' }, { tenantId: 't' }),
    ).resolves.toBeUndefined();
  });

  it('REJECTS malformed pair syntax (missing "=") before making any network call (FR-003/data-model.md)', async () => {
    const pd = fakePd({});
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const reason = await a.validateReferences({ apiToken: 'tok', categoryEscalationPolicies: 'security-PABC123' }, { tenantId: 't' });
    expect(reason).toMatch(/security-PABC123/);
    expect(pd.calls).toHaveLength(0);
  });

  it('REJECTS an empty category or an empty policy id in an entry', async () => {
    const a = new PagerDutyIntegrationAdapter(fakePd({}).factory);
    await expect(a.validateReferences({ apiToken: 'tok', categoryEscalationPolicies: '=P1' }, { tenantId: 't' })).resolves.toMatch(/no category/);
    await expect(a.validateReferences({ apiToken: 'tok', categoryEscalationPolicies: 'security=' }, { tenantId: 't' })).resolves.toMatch(/no policy id/);
  });

  it('REJECTS a duplicate category in the same value at SAVE time (data-model.md — ambiguous which policy applies)', async () => {
    const a = new PagerDutyIntegrationAdapter(fakePd({}).factory);
    const reason = await a.validateReferences({ apiToken: 'tok', categoryEscalationPolicies: 'security=P1,security=P2' }, { tenantId: 't' });
    expect(reason).toMatch(/security.*more than once/);
  });

  it('two DIFFERENT categories mapping to the SAME policy id is valid, not a conflict (spec.md Edge Cases)', async () => {
    const pd = fakePd({ '/escalation_policies/PSHARED': levelWithTarget() });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    await expect(
      a.validateReferences({ apiToken: 'tok', categoryEscalationPolicies: 'security=PSHARED,billing=PSHARED' }, { tenantId: 't' }),
    ).resolves.toBeUndefined();
  });

  it('deduplicates policy ids named by multiple categories — one check, not one per category', async () => {
    const pd = fakePd({ '/escalation_policies/PSHARED': levelWithTarget() });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    await a.validateReferences({ apiToken: 'tok', categoryEscalationPolicies: 'security=PSHARED,billing=PSHARED' }, { tenantId: 't' });
    expect(pd.calls.filter((c) => c.resource === '/escalation_policies/PSHARED')).toHaveLength(1);
  });
});
