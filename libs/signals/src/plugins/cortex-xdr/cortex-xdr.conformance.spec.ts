// cortex-xdr.conformance.spec.ts — 641-cortex-xdr-integration (epic #641, issue #648). The
// one test suite every source runs (`sourceConformance`), plus a degrade-gracefully
// assertion (FR-012-equivalent posture, matching guardduty/sentry's own coverage) and a
// direct check that a non-2xx response propagates as a thrown Error (spec's "no
// Cortex-XDR-specific error handling" posture).
import { CortexXdrIntegrationAdapter } from '@landfall/integrations';
import { CortexXdrPlugin, type CortexXdrPluginConfig } from './cortex-xdr.plugin';
import { sourceConformance } from '../../testing/conformance';

const CTX = { tenantId: 'conformance', actorId: 'conformance' };

const ALERTS = { reply: { alerts: { total_count: 1, data: [{ alert_id: '1', severity: 'high' }] } } };
const INCIDENTS = { reply: { incidents: { total_count: 1, data: [{ incident_id: '7', severity: 'high' }] } } };
const EXTRA_DATA = { reply: { incident: { incident_id: '7' }, alerts: { data: [] }, network_artifacts: { data: [] } } };

function jsonResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => body,
  } as unknown as Response;
}

const fetchStub = (async (url: string) => {
  if (url.includes('/alerts/get_alerts/')) return jsonResponse(ALERTS);
  if (url.includes('/incidents/get_incident_extra_data/')) return jsonResponse(EXTRA_DATA);
  if (url.includes('/incidents/get_incidents/')) return jsonResponse(INCIDENTS);
  return jsonResponse({});
}) as unknown as typeof fetch;

function config(): CortexXdrPluginConfig {
  return { apiBase: 'https://api-conformance.xdr.us.paloaltonetworks.com', apiKey: 'conformance-key', apiKeyId: '1' };
}

sourceConformance('cortex-xdr', () => new CortexXdrPlugin(config(), fetchStub), {
  invoke: {
    listAlerts: { params: {}, raw: ALERTS },
    listIncidents: { params: {}, raw: INCIDENTS },
    getIncidentExtraData: { params: { incident_id: '7' }, raw: EXTRA_DATA },
  },
  adapter: new CortexXdrIntegrationAdapter(),
  ctx: CTX,
});

describe('CortexXdrPlugin request shape', () => {
  it('POSTs the real request_data envelope, translating flat filter params into filter objects', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    const plugin = new CortexXdrPlugin(config(), (async (url: string, init?: RequestInit) => {
      capturedUrl = url;
      capturedInit = init;
      return jsonResponse(INCIDENTS);
    }) as unknown as typeof fetch);

    await plugin.invoke('listIncidents', { severity: 'high', status: 'new', from: '2026-09-01T00:00:00Z', to: '2026-09-02T00:00:00Z' }, CTX);

    expect(capturedUrl).toBe('https://api-conformance.xdr.us.paloaltonetworks.com/public_api/v1/incidents/get_incidents/');
    expect((capturedInit?.headers as Record<string, string>)?.Authorization).toBe('conformance-key');
    expect((capturedInit?.headers as Record<string, string>)?.['x-xdr-auth-id']).toBe('1');
    const body = JSON.parse(String(capturedInit?.body));
    expect(body.request_data.filters).toEqual(
      expect.arrayContaining([
        { field: 'severity', operator: 'in', value: ['high'] },
        { field: 'status', operator: 'in', value: ['new'] },
        { field: 'creation_time', operator: 'gte', value: Date.parse('2026-09-01T00:00:00Z') },
        { field: 'creation_time', operator: 'lte', value: Date.parse('2026-09-02T00:00:00Z') },
      ]),
    );
    expect(body.request_data.search_from).toBe(0);
  });

  it('getIncidentExtraData requires incident_id and never wraps it in a filters array', async () => {
    const plugin = new CortexXdrPlugin(config(), fetchStub);
    await expect(plugin.invoke('getIncidentExtraData', {}, CTX)).rejects.toThrow(/incident_id is required/);

    let capturedInit: RequestInit | undefined;
    const spying = new CortexXdrPlugin(config(), (async (_url: string, init?: RequestInit) => {
      capturedInit = init;
      return jsonResponse(EXTRA_DATA);
    }) as unknown as typeof fetch);
    await spying.invoke('getIncidentExtraData', { incident_id: '7', alerts_limit: 10 }, CTX);
    const body = JSON.parse(String(capturedInit?.body));
    expect(body.request_data).toEqual({ incident_id: '7', alerts_limit: 10 });
  });

  it('a non-2xx response propagates as a thrown Error — no Cortex-XDR-specific handling', async () => {
    const failing = new CortexXdrPlugin(config(), (async () => ({ ok: false, status: 403 }) as unknown as Response) as unknown as typeof fetch);
    await expect(failing.invoke('listAlerts', {}, CTX)).rejects.toThrow(/Cortex XDR HTTP 403/);
  });

  it('rejects an unknown operation', async () => {
    const plugin = new CortexXdrPlugin(config(), fetchStub);
    await expect(plugin.invoke('deleteEndpoint', {}, CTX)).rejects.toThrow(/Unknown cortex-xdr operation/);
  });
});
