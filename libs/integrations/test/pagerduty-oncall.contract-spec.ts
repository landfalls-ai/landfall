// pagerduty-oncall.contract-spec.ts (T008, US1) — the READ-ONLY PagerDuty
// `readOnCall` operation maps a recorded `GET /oncalls` fixture to responders;
// empty → no-oncall; error → surfaced failure. NO real API call (injected fetch).
import { PagerDutyIntegrationAdapter } from '../src';

function fetchReturning(ok: boolean, status: number, json: unknown): typeof fetch {
  return (async (url: string) => {
    (fetchReturning as unknown as { lastUrl?: string }).lastUrl = url;
    return { ok, status, json: async () => json } as Response;
  }) as unknown as typeof fetch;
}

const ONCALLS_FIXTURE = {
  oncalls: [
    { escalation_level: 1, user: { id: 'PUSER1', summary: 'Dana Ops', email: 'dana@acme.example' }, escalation_policy: { id: 'PABC123' } },
    { escalation_level: 2, user: { id: 'PUSER2', summary: 'Ravi On', email: 'ravi@acme.example' }, escalation_policy: { id: 'PABC123' } },
  ],
};

describe('PagerDuty readOnCall (feature 028, oncall-read)', () => {
  const a = new PagerDutyIntegrationAdapter();

  it('declares the read-only oncall-read capability', () => {
    expect(a.capabilities).toContain('oncall-read');
    expect(a.capabilities).toContain('paging');
  });

  it('maps a GET /oncalls fixture → responders (id/name/email/role/policy)', async () => {
    const res = await a.readOnCall({ apiToken: 'tok' }, { escalationPolicyIds: ['PABC123'] }, { tenantId: 't', fetchImpl: fetchReturning(true, 200, ONCALLS_FIXTURE) });
    expect(res.outcome).toBe('resolved');
    expect(res.responders).toHaveLength(2);
    expect(res.responders[0]).toMatchObject({ id: 'PUSER1', name: 'Dana Ops', email: 'dana@acme.example', role: 'primary', escalationPolicyRef: 'PABC123' });
    expect(res.responders[1].role).toBe('secondary');
    // read-only: hits GET /oncalls, filtered by escalation policy
    const url = (fetchReturning as unknown as { lastUrl?: string }).lastUrl ?? '';
    expect(url).toContain('/oncalls');
    expect(url).toContain('escalation_policy_ids');
  });

  it('empty fixture → outcome no-oncall (never fabricated)', async () => {
    const res = await a.readOnCall({ apiToken: 'tok' }, { serviceIds: ['svc'] }, { tenantId: 't', fetchImpl: fetchReturning(true, 200, { oncalls: [] }) });
    expect(res.outcome).toBe('no-oncall');
    expect(res.responders).toEqual([]);
  });

  it('HTTP error → throws (caller records honest lookup-failed)', async () => {
    await expect(
      a.readOnCall({ apiToken: 'tok' }, { escalationPolicyIds: ['PABC123'] }, { tenantId: 't', fetchImpl: fetchReturning(false, 429, {}) }),
    ).rejects.toThrow(/429/);
  });

  it('missing token → throws (no real call)', async () => {
    await expect(a.readOnCall({}, {}, { tenantId: 't' })).rejects.toThrow(/apiToken/);
  });
});
