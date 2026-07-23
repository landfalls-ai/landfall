// mock-http-adapter.spec.ts — feature 016: the adapter POSTs the approved message
// to the configured (local mock) webhook. Fake fetch — no server needed.
import { MockHttpCommsAdapter } from '../src';

describe('MockHttpCommsAdapter (feature 016)', () => {
  it('POSTs the message body to the configured webhook and reports success', async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const fakeFetch = (async (url: string, opts: { body: string }) => {
      calls.push({ url, body: JSON.parse(opts.body) });
      return { ok: true, status: 200 } as Response;
    }) as unknown as typeof fetch;

    const adapter = new MockHttpCommsAdapter('http://localhost:9/hook', fakeFetch);
    const r = await adapter.send({ channel: '#incidents', body: 'mitigating 5xx' }, { tenantId: 't', incidentId: 'i-1', sentBy: 'u' });
    expect(r.ok).toBe(true);
    expect(r.simulated).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('http://localhost:9/hook');
    expect(calls[0].body).toMatchObject({ channel: '#incidents', text: 'mitigating 5xx', incidentId: 'i-1' });
  });

  it('reports a failure (never throws) when the webhook is unreachable / non-2xx', async () => {
    const fail = (async () => ({ ok: false, status: 500 } as Response)) as unknown as typeof fetch;
    const r = await new MockHttpCommsAdapter('http://x/hook', fail).send({ channel: '#c', body: 'b' }, { tenantId: 't', incidentId: 'i', sentBy: 'u' });
    expect(r.ok).toBe(false);
    expect(r.error).toContain('500');
  });
});
