// pagerduty-oncall.contract-spec.ts (T008, US1) — the READ-ONLY PagerDuty
// `readOnCall` operation maps a recorded `GET /oncalls` response to responders;
// empty → no-oncall; error → surfaced failure. Uses an INJECTED FAKE @pagerduty/pdjs
// client — NO real pagerduty.com call.
import { PagerDutyIntegrationAdapter, type PdClientLike } from '../src';

interface GetCall { resource: string; params?: { data?: Record<string, unknown> } }

/** A fake pdjs client + factory capturing the GET calls. */
function fakePd(response: { ok?: boolean; status?: number; data?: unknown }): { factory: (token: string) => PdClientLike; calls: GetCall[]; tokens: string[] } {
  const calls: GetCall[] = [];
  const tokens: string[] = [];
  const factory = (token: string): PdClientLike => {
    tokens.push(token);
    return {
      async get(resource, params) {
        calls.push({ resource, params });
        return response;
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

const ONCALLS_FIXTURE = {
  oncalls: [
    { escalation_level: 1, user: { id: 'PUSER1', summary: 'Dana Ops', email: 'dana@acme.example' }, escalation_policy: { id: 'PABC123' } },
    { escalation_level: 2, user: { id: 'PUSER2', summary: 'Ravi On', email: 'ravi@acme.example' }, escalation_policy: { id: 'PABC123' } },
  ],
};

describe('PagerDuty readOnCall (feature 028, oncall-read, @pagerduty/pdjs)', () => {
  it('declares the read-only oncall-read capability', () => {
    const a = new PagerDutyIntegrationAdapter();
    expect(a.capabilities).toContain('oncall-read');
    expect(a.capabilities).toContain('paging');
  });

  it('maps a GET /oncalls response → responders (id/name/email/role/policy)', async () => {
    const pd = fakePd({ ok: true, data: ONCALLS_FIXTURE });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const res = await a.readOnCall({ apiToken: 'tok' }, { escalationPolicyIds: ['PABC123'] }, { tenantId: 't' });
    expect(res.outcome).toBe('resolved');
    expect(res.responders).toHaveLength(2);
    expect(res.responders[0]).toMatchObject({ id: 'PUSER1', name: 'Dana Ops', email: 'dana@acme.example', role: 'primary', escalationPolicyRef: 'PABC123' });
    expect(res.responders[1].role).toBe('secondary');
    // read-only: GET /oncalls filtered by escalation policy, with the vault token.
    expect(pd.calls[0].resource).toBe('/oncalls');
    expect(pd.calls[0].params?.data?.['escalation_policy_ids[]']).toEqual(['PABC123']);
    expect(pd.tokens[0]).toBe('tok');
  });

  it('empty response → outcome no-oncall (never fabricated)', async () => {
    const pd = fakePd({ ok: true, data: { oncalls: [] } });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const res = await a.readOnCall({ apiToken: 'tok' }, { serviceIds: ['svc'] }, { tenantId: 't' });
    expect(res.outcome).toBe('no-oncall');
    expect(res.responders).toEqual([]);
  });

  it('HTTP error (ok:false) → throws (caller records honest lookup-failed)', async () => {
    const pd = fakePd({ ok: false, status: 429 });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    await expect(a.readOnCall({ apiToken: 'tok' }, { escalationPolicyIds: ['PABC123'] }, { tenantId: 't' })).rejects.toThrow(/429/);
  });

  it('missing token → throws before any client call (no real call)', async () => {
    const pd = fakePd({ ok: true, data: { oncalls: [] } });
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    await expect(a.readOnCall({}, {}, { tenantId: 't' })).rejects.toThrow(/apiToken/);
    expect(pd.calls).toHaveLength(0);
  });
});
