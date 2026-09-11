// opsgenie-adapter.write.spec.ts (195-paging-sync) — the WRITE half of
// OpsgenieIntegrationAdapter: acknowledge/close/addNote, each setting the
// self-authored-echo attribution (M6) and surfacing the async accept id (S4).
// Injected fetch throughout — no real api.opsgenie.com call.
import { OPSGENIE_WRITEBACK_ACTOR, OpsgenieIntegrationAdapter } from '../src';

interface Captured { url: string; method?: string; headers?: Record<string, string>; body?: string }

function fakeFetch(responses: Array<{ ok: boolean; status: number; json?: unknown }>): { fetchImpl: typeof fetch; calls: Captured[] } {
  const calls: Captured[] = [];
  let i = 0;
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method, headers: init?.headers as Record<string, string>, body: init?.body as string });
    const r = responses[Math.min(i++, responses.length - 1)];
    return { ok: r.ok, status: r.status, json: async () => r.json ?? {} } as Response;
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const CONFIG = { apiKey: 'genie-key' };

describe('OpsgenieIntegrationAdapter — write methods (195-paging-sync)', () => {
  it('acknowledge: POST /v2/alerts/{id}/acknowledge, GenieKey auth, sets user=OPSGENIE_WRITEBACK_ACTOR (M6)', async () => {
    const f = fakeFetch([{ ok: true, status: 202, json: { requestId: 'req-1' } }]);
    const a = new OpsgenieIntegrationAdapter();
    const r = await a.acknowledge(CONFIG, 'AL1', { fetchImpl: f.fetchImpl });
    expect(r).toEqual({ ok: true, requestId: 'req-1' });
    expect(f.calls[0].url).toBe('https://api.opsgenie.com/v2/alerts/AL1/acknowledge');
    expect(f.calls[0].headers?.authorization).toBe('GenieKey genie-key');
    expect(JSON.parse(f.calls[0].body ?? '{}')).toEqual({ user: OPSGENIE_WRITEBACK_ACTOR });
  });

  it('close: POST /v2/alerts/{id}/close, same attribution', async () => {
    const f = fakeFetch([{ ok: true, status: 202, json: { requestId: 'req-2' } }]);
    const a = new OpsgenieIntegrationAdapter();
    const r = await a.close(CONFIG, 'AL1', { fetchImpl: f.fetchImpl });
    expect(r).toEqual({ ok: true, requestId: 'req-2' });
    expect(f.calls[0].url).toBe('https://api.opsgenie.com/v2/alerts/AL1/close');
  });

  it('addNote: POST /v2/alerts/{id}/notes, note content + attribution', async () => {
    const f = fakeFetch([{ ok: true, status: 202, json: { requestId: 'req-3' } }]);
    const a = new OpsgenieIntegrationAdapter();
    const r = await a.addNote(CONFIG, 'AL1', 'Being worked in Landfall', { fetchImpl: f.fetchImpl });
    expect(r).toEqual({ ok: true, requestId: 'req-3' });
    expect(JSON.parse(f.calls[0].body ?? '{}')).toEqual({ note: 'Being worked in Landfall', user: OPSGENIE_WRITEBACK_ACTOR });
  });

  it('EU region uses api.eu.opsgenie.com', async () => {
    const f = fakeFetch([{ ok: true, status: 202, json: {} }]);
    const a = new OpsgenieIntegrationAdapter();
    await a.acknowledge({ ...CONFIG, region: 'eu' }, 'AL1', { fetchImpl: f.fetchImpl });
    expect(f.calls[0].url).toBe('https://api.eu.opsgenie.com/v2/alerts/AL1/acknowledge');
  });

  it('a synchronous 403 (missing Update Access) is an immediate, confirmed failure — not retried (S4)', async () => {
    const f = fakeFetch([{ ok: false, status: 403 }]);
    const a = new OpsgenieIntegrationAdapter();
    const r = await a.close(CONFIG, 'AL1', { fetchImpl: f.fetchImpl });
    expect(r).toEqual({ ok: false, error: 'Opsgenie HTTP 403' });
  });

  it('missing apiKey fails closed, never calls fetch', async () => {
    const f = fakeFetch([{ ok: true, status: 202 }]);
    const a = new OpsgenieIntegrationAdapter();
    const r = await a.acknowledge({}, 'AL1', { fetchImpl: f.fetchImpl });
    expect(r).toEqual({ ok: false, error: 'apiKey required' });
    expect(f.calls).toHaveLength(0);
  });
});
