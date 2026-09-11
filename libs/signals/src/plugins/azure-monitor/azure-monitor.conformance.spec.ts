// azure-monitor.conformance.spec.ts, epic #275 (story #278): the kind contract on
// AzureMonitorPlugin with an injected fetch answering recorded Azure Monitor/Log Analytics
// response shapes. No network is touched. senior design review M1: `queryLogs` goes through
// the ARM-proxied `api/query` route (`management.azure.com`), never `api.loganalytics.io`.
import { AzureMonitorPlugin } from './azure-monitor.plugin';
import { sourceConformance } from '../../testing/conformance';
import { AzureIntegrationAdapter } from '@landfall/integrations';

const RESOURCE_URI = '/subscriptions/sub-1/resourceGroups/rg-1/providers/Microsoft.Compute/virtualMachines/vm-1';
const START = '2026-01-01T00:00:00.000Z';
const END = '2026-01-01T01:00:00.000Z';

const METRIC_DEFINITIONS = { value: [{ id: 'x', name: { value: 'Percentage CPU' } }] };
const METRICS_RESPONSE = {
  cost: 0,
  timespan: `${START}/${END}`,
  interval: 'PT1M',
  value: [{ id: 'x', name: { value: 'Percentage CPU' }, unit: 'Percent', timeseries: [{ data: [{ timeStamp: START, average: 12.5 }] }] }],
};
const TABLES_LIST = { value: [{ id: 't1', name: 'Heartbeat', type: 'Microsoft.OperationalInsights/workspaces/tables' }] };
const LOG_QUERY_RESPONSE = { tables: [{ name: 'PrimaryResult', columns: [{ name: 'TimeGenerated', type: 'datetime' }, { name: 'Computer', type: 'string' }], rows: [[START, 'vm-1']] }] };

interface Sent {
  url: string;
  body?: Record<string, unknown>;
}

function fetchStub(sent: Sent[] = []): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    sent.push({ url, body });
    if (url.includes('metricDefinitions')) return { ok: true, status: 200, json: async () => METRIC_DEFINITIONS } as unknown as Response;
    if (url.includes('/providers/Microsoft.Insights/metrics')) return { ok: true, status: 200, json: async () => METRICS_RESPONSE } as unknown as Response;
    if (url.includes('/tables?')) return { ok: true, status: 200, json: async () => TABLES_LIST } as unknown as Response;
    if (url.includes('/api/query')) return { ok: true, status: 200, json: async () => LOG_QUERY_RESPONSE } as unknown as Response;
    return { ok: false, status: 404, json: async () => ({}) } as unknown as Response;
  }) as unknown as typeof fetch;
}

function plugin(sent: Sent[] = []): AzureMonitorPlugin {
  return new AzureMonitorPlugin({ accessToken: 'arm-token', armBase: 'https://management.azure.com' }, fetchStub(sent));
}

const CTX = { tenantId: 'conformance', actorId: 'conformance' };

sourceConformance('azure-monitor', () => plugin(), {
  invoke: {
    discover: { params: { resourceUri: RESOURCE_URI }, raw: METRIC_DEFINITIONS },
    queryMetrics: { params: { resourceUri: RESOURCE_URI, metricnames: 'Percentage CPU', timespanStart: START, timespanEnd: END }, raw: METRICS_RESPONSE },
    discoverLogs: { params: { subscriptionId: 'sub-1', resourceGroup: 'rg-1', workspaceName: 'ws-1' }, raw: TABLES_LIST },
    queryLogs: { params: { subscriptionId: 'sub-1', resourceGroup: 'rg-1', workspaceName: 'ws-1', query: 'Heartbeat | take 10', timespanStart: START, timespanEnd: END }, raw: LOG_QUERY_RESPONSE },
  },
  metricsRaw: METRICS_RESPONSE,
  logsRaw: LOG_QUERY_RESPONSE,
  adapter: new AzureIntegrationAdapter(),
  ctx: CTX,
});

describe('AzureMonitorPlugin (senior design review M1: one host, one token)', () => {
  it('queryLogs calls management.azure.com/{workspace}/api/query — never api.loganalytics.io', async () => {
    const sent: Sent[] = [];
    await plugin(sent).invoke('queryLogs', { subscriptionId: 'sub-1', resourceGroup: 'rg-1', workspaceName: 'ws-1', query: 'Heartbeat', timespanStart: START, timespanEnd: END }, CTX);
    expect(sent[0].url).toContain('https://management.azure.com/subscriptions/sub-1/resourceGroups/rg-1/providers/Microsoft.OperationalInsights/workspaces/ws-1/api/query');
    expect(sent[0].url).not.toContain('loganalytics.io');
    expect(sent[0].body).toMatchObject({ query: 'Heartbeat', timespan: `${START}/${END}` });
  });

  it('discoverLogs and queryLogs share identical subscriptionId/resourceGroup/workspaceName addressing (senior design review S3)', async () => {
    const sentDiscover: Sent[] = [];
    const sentQuery: Sent[] = [];
    await plugin(sentDiscover).invoke('discoverLogs', { subscriptionId: 'sub-1', resourceGroup: 'rg-1', workspaceName: 'ws-1' }, CTX);
    await plugin(sentQuery).invoke('queryLogs', { subscriptionId: 'sub-1', resourceGroup: 'rg-1', workspaceName: 'ws-1', query: 'x', timespanStart: START, timespanEnd: END }, CTX);
    expect(sentDiscover[0].url).toContain('/subscriptions/sub-1/resourceGroups/rg-1/providers/Microsoft.OperationalInsights/workspaces/ws-1');
    expect(sentQuery[0].url).toContain('/subscriptions/sub-1/resourceGroups/rg-1/providers/Microsoft.OperationalInsights/workspaces/ws-1');
  });

  it('composes the two synthetic timespanStart/timespanEnd params into one combined timespan (senior design review M4)', async () => {
    const sent: Sent[] = [];
    await plugin(sent).invoke('queryMetrics', { resourceUri: RESOURCE_URI, metricnames: 'Percentage CPU', timespanStart: START, timespanEnd: END }, CTX);
    expect(sent[0].url).toContain(`timespan=${encodeURIComponent(`${START}/${END}`)}`);
    expect(sent[0].url).not.toContain('timespanStart');
    expect(sent[0].url).not.toContain('timespanEnd');
  });

  it('toSeries/toEntries answer undefined for a payload they do not recognize', () => {
    expect(AzureMonitorPlugin.toSeries({ unrelated: true })).toBeUndefined();
    expect(AzureMonitorPlugin.toEntries({ unrelated: true })).toBeUndefined();
  });
});
