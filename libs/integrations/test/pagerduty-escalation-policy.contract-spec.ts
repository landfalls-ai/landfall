// pagerduty-escalation-policy.contract-spec.ts (story #212, epic #193 P0-3) — the
// READ-ONLY `readEscalationPolicy` operation maps a recorded
// `GET /escalation_policies/{id}` response to levels resolved to named responders.
// Uses an INJECTED FAKE @pagerduty/pdjs client — NO real pagerduty.com call.
import { PagerDutyIntegrationAdapter, type PdClientLike } from '../src';

interface GetCall { resource: string; params?: { data?: Record<string, unknown> } }

function fakePd(responses: Record<string, { ok?: boolean; status?: number; data?: unknown }>): { factory: (token: string) => PdClientLike; calls: GetCall[]; tokens: string[] } {
  const calls: GetCall[] = [];
  const tokens: string[] = [];
  const factory = (token: string): PdClientLike => {
    tokens.push(token);
    return {
      async get(resource) {
        calls.push({ resource });
        const match = Object.keys(responses).find((k) => resource.startsWith(k));
        return match ? responses[match] : { ok: true, data: {} };
      },
      // 195-paging-sync: read-only fixture, never exercises the write half.
      async put() {
        throw new Error('unexpected PUT in a read-only fixture');
      },
      async post() {
        throw new Error('unexpected POST in a read-only fixture');
      },
    };
  };
  return { factory, calls, tokens };
}

describe('PagerDuty readEscalationPolicy (story #212, epic #193 P0-3, @pagerduty/pdjs)', () => {
  it('maps escalation_rules → levels resolved to user_reference responders', async () => {
    const pd = fakePd({
      '/escalation_policies/POLICY1': {
        ok: true,
        data: {
          escalation_policy: {
            escalation_rules: [
              { targets: [{ type: 'user_reference', id: 'PUSER1', summary: 'Dana Ops' }] },
              { targets: [{ type: 'user_reference', id: 'PUSER2', summary: 'Ravi On' }] },
            ],
          },
        },
      },
    });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const [res] = await a.readEscalationPolicy({ apiToken: 'tok' }, { policyIds: ['POLICY1'] }, { tenantId: 't' });
    expect(res.policyId).toBe('POLICY1');
    expect(res.levels).toHaveLength(2);
    expect(res.levels[0]).toMatchObject({ level: 1, responders: [{ id: 'PUSER1', name: 'Dana Ops' }] });
    expect(res.levels[1]).toMatchObject({ level: 2, responders: [{ id: 'PUSER2', name: 'Ravi On' }] });
    expect(pd.calls[0].resource).toBe('/escalation_policies/POLICY1');
    expect(pd.tokens[0]).toBe('tok');
  });

  it('resolves a schedule_reference target via the current shift', async () => {
    const pd = fakePd({
      '/escalation_policies/POLICY1': {
        ok: true,
        data: { escalation_policy: { escalation_rules: [{ targets: [{ type: 'schedule_reference', id: 'SCHED1' }] }] } },
      },
      '/schedules/SCHED1': {
        ok: true,
        data: {
          schedule: {
            final_schedule: {
              rendered_schedule_entries: [{ start: '2000-01-01T00:00:00Z', end: '2999-01-01T00:00:00Z', user: { id: 'PUSER9', summary: 'On Schedule' } }],
            },
          },
        },
      },
    });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const [res] = await a.readEscalationPolicy({ apiToken: 'tok' }, { policyIds: ['POLICY1'] }, { tenantId: 't' });
    expect(res.levels).toHaveLength(1);
    expect(res.levels[0].responders[0]).toMatchObject({ id: 'PUSER9', name: 'On Schedule', escalationPolicyRef: 'POLICY1' });
    expect(res.levels[0].scheduleIds).toEqual(['SCHED1']);
  });

  it('a pure user_reference level carries no scheduleIds', async () => {
    const pd = fakePd({
      '/escalation_policies/POLICY1': {
        ok: true,
        data: { escalation_policy: { escalation_rules: [{ targets: [{ type: 'user_reference', id: 'PUSER1', summary: 'Dana' }] }] } },
      },
    });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const [res] = await a.readEscalationPolicy({ apiToken: 'tok' }, { policyIds: ['POLICY1'] }, { tenantId: 't' });
    expect(res.levels[0].scheduleIds).toBeUndefined();
  });

  it('a level fed by MULTIPLE schedule_reference targets carries every schedule id (PR review finding: a split/follow-the-sun level must not be silently dropped)', async () => {
    const pd = fakePd({
      '/escalation_policies/POLICY1': {
        ok: true,
        data: {
          escalation_policy: {
            escalation_rules: [
              { targets: [{ type: 'schedule_reference', id: 'SCHED-DAY' }, { type: 'schedule_reference', id: 'SCHED-NIGHT' }] },
            ],
          },
        },
      },
      '/schedules/SCHED-DAY': {
        ok: true,
        data: { schedule: { final_schedule: { rendered_schedule_entries: [{ start: '2000-01-01T00:00:00Z', end: '2999-01-01T00:00:00Z', user: { id: 'PUSER-DAY', summary: 'Day Shift' } }] } } },
      },
      '/schedules/SCHED-NIGHT': {
        ok: true,
        data: { schedule: { final_schedule: { rendered_schedule_entries: [{ start: '2000-01-01T00:00:00Z', end: '2999-01-01T00:00:00Z', user: { id: 'PUSER-NIGHT', summary: 'Night Shift' } }] } } },
      },
    });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const [res] = await a.readEscalationPolicy({ apiToken: 'tok' }, { policyIds: ['POLICY1'] }, { tenantId: 't' });
    expect(res.levels).toHaveLength(1);
    expect(res.levels[0].scheduleIds).toEqual(['SCHED-DAY', 'SCHED-NIGHT']);
    expect(res.levels[0].responders.map((r) => r.id).sort()).toEqual(['PUSER-DAY', 'PUSER-NIGHT']);
  });

  it('unknown target type is skipped, not thrown; empty rules yield no level', async () => {
    const pd = fakePd({
      '/escalation_policies/POLICY1': {
        ok: true,
        data: {
          escalation_policy: {
            escalation_rules: [
              { targets: [{ type: 'circular_reference', id: 'X' }] },
              { targets: [] },
            ],
          },
        },
      },
    });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const [res] = await a.readEscalationPolicy({ apiToken: 'tok' }, { policyIds: ['POLICY1'] }, { tenantId: 't' });
    expect(res.levels).toEqual([]);
  });

  it('HTTP error (ok:false) → throws', async () => {
    const pd = fakePd({ '/escalation_policies/POLICY1': { ok: false, status: 404 } });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    await expect(a.readEscalationPolicy({ apiToken: 'tok' }, { policyIds: ['POLICY1'] }, { tenantId: 't' })).rejects.toThrow(/404/);
  });

  it('missing token → throws before any client call (no real call)', async () => {
    const pd = fakePd({});
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    await expect(a.readEscalationPolicy({}, { policyIds: ['POLICY1'] }, { tenantId: 't' })).rejects.toThrow(/apiToken/);
    expect(pd.calls).toHaveLength(0);
  });
});
