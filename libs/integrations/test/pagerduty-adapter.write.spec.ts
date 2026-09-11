// pagerduty-adapter.write.spec.ts (195-paging-sync) — the WRITE half of
// PagerDutyIntegrationAdapter: acknowledge/resolveIncident/addNote/resolveUserId.
// Uses an INJECTED FAKE @pagerduty/pdjs client — no real pagerduty.com call.
import { PagerDutyIntegrationAdapter, type PdClientLike } from '../src';

interface Call { method: 'get' | 'put' | 'post'; resource: string; data?: Record<string, unknown>; headers?: Record<string, string> }

function fakePd(responses: Array<{ ok?: boolean; status?: number; data?: unknown }>): { factory: (token: string) => PdClientLike; calls: Call[] } {
  const calls: Call[] = [];
  let i = 0;
  const next = () => responses[Math.min(i++, responses.length - 1)];
  const factory = (): PdClientLike => ({
    async get(resource, params) {
      calls.push({ method: 'get', resource, data: params?.data });
      return next();
    },
    async put(resource, params, headers) {
      calls.push({ method: 'put', resource, data: params?.data, headers });
      return next();
    },
    async post(resource, params, headers) {
      calls.push({ method: 'post', resource, data: params?.data, headers });
      return next();
    },
  });
  return { factory, calls };
}

const CONFIG = { apiToken: 'tok', writeAsEmail: 'responder@acme.example' };

describe('PagerDutyIntegrationAdapter — write methods (195-paging-sync)', () => {
  it('acknowledge: PUT /incidents/{id} with the From header, status=acknowledged', async () => {
    const pd = fakePd([{ ok: true, data: {} }]);
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const r = await a.acknowledge(CONFIG, 'PD123');
    expect(r).toEqual({ ok: true, output: 'PD123 acknowledged' });
    expect(pd.calls[0]).toMatchObject({ method: 'put', resource: '/incidents/PD123', headers: { From: 'responder@acme.example' } });
    expect(pd.calls[0].data).toEqual({ incident: { type: 'incident_reference', status: 'acknowledged' } });
  });

  it('resolveIncident: PUT /incidents/{id}, status=resolved', async () => {
    const pd = fakePd([{ ok: true, data: {} }]);
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const r = await a.resolveIncident(CONFIG, 'PD123');
    expect(r).toEqual({ ok: true, output: 'PD123 resolved' });
    expect(pd.calls[0].data).toEqual({ incident: { type: 'incident_reference', status: 'resolved' } });
  });

  it('addNote: POST /incidents/{id}/notes with the note content', async () => {
    const pd = fakePd([{ ok: true, data: { note: { id: 'NOTE1' } } }]);
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const r = await a.addNote(CONFIG, 'PD123', 'Being worked in Landfall: https://…');
    expect(r).toEqual({ ok: true, output: 'NOTE1' });
    expect(pd.calls[0]).toMatchObject({ method: 'post', resource: '/incidents/PD123/notes' });
    expect(pd.calls[0].data).toEqual({ note: { content: 'Being worked in Landfall: https://…' } });
  });

  it('every write requires writeAsEmail — fails closed, never calls the client', async () => {
    const pd = fakePd([{ ok: true, data: {} }]);
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    await expect(a.acknowledge({ apiToken: 'tok' }, 'PD123')).resolves.toMatchObject({ ok: false, error: expect.stringMatching(/writeAsEmail/) });
    expect(pd.calls).toHaveLength(0);
  });

  it('every write requires apiToken — fails closed, never calls the client', async () => {
    const pd = fakePd([{ ok: true, data: {} }]);
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    await expect(a.addNote({ writeAsEmail: 'x@y.com' }, 'PD123', 'body')).resolves.toMatchObject({ ok: false, error: expect.stringMatching(/apiToken/) });
    expect(pd.calls).toHaveLength(0);
  });

  it('an HTTP error is surfaced as a failure, not thrown (the write-back call is inside a comms send, not a webhook)', async () => {
    const pd = fakePd([{ ok: false, status: 403 }]);
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const r = await a.resolveIncident(CONFIG, 'PD123');
    expect(r).toEqual({ ok: false, error: 'PagerDuty PUT /incidents HTTP 403' });
  });

  it('resolveUserId: GET /users?query=<email> resolves to a real PagerDuty user id (M7)', async () => {
    const pd = fakePd([{ ok: true, data: { users: [{ id: 'PUSER1', email: 'responder@acme.example' }] } }]);
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    const r = await a.resolveUserId(CONFIG, 'responder@acme.example');
    expect(r).toEqual({ id: 'PUSER1' });
    expect(pd.calls[0]).toMatchObject({ method: 'get', resource: '/users', data: { query: 'responder@acme.example' } });
  });

  it('resolveUserId: no match → undefined (the write-enable flow fails closed on this)', async () => {
    const pd = fakePd([{ ok: true, data: { users: [] } }]);
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    await expect(a.resolveUserId(CONFIG, 'nobody@acme.example')).resolves.toBeUndefined();
  });

  it('resolveUserId: an HTTP error throws (never fabricates a match)', async () => {
    const pd = fakePd([{ ok: false, status: 500 }]);
    const a = new PagerDutyIntegrationAdapter(pd.factory);
    await expect(a.resolveUserId(CONFIG, 'x@y.com')).rejects.toThrow(/500/);
  });
});
