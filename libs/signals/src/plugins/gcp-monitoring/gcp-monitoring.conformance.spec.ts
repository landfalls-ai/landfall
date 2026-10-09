// gcp-monitoring.conformance.spec.ts, epic #275 (story #279): the kind contract on
// GcpMonitoringPlugin with an injected fetch answering recorded Cloud Monitoring/Cloud
// Logging response shapes. No network is touched.
import { GcpMonitoringPlugin } from './gcp-monitoring.plugin';
import { sourceConformance } from '../../testing/conformance';
import { GcpIntegrationAdapter } from '@landfall/integrations';

const START = '2026-01-01T00:00:00.000Z';
const END = '2026-01-01T01:00:00.000Z';
const PROJECT_ID = 'proj-1';

const METRIC_DESCRIPTORS = { metricDescriptors: [{ name: 'x', type: 'custom.googleapis.com/cpu', metricKind: 'GAUGE', valueType: 'DOUBLE' }] };
const TIME_SERIES_RESPONSE = { timeSeries: [{ metric: { type: 'custom.googleapis.com/cpu' }, resource: { type: 'gce_instance' }, points: [{ interval: { startTime: START, endTime: END }, value: { doubleValue: 42 } }] }] };
const LOG_NAMES = { logNames: ['projects/proj-1/logs/syslog'] };
const ENTRIES_RESPONSE = { entries: [{ logName: 'projects/proj-1/logs/syslog', resource: { type: 'gce_instance', labels: { instance_id: 'i-1' } }, timestamp: END, severity: 'ERROR', textPayload: 'origin timeout' }] };

interface Sent {
  url: string;
  body?: Record<string, unknown>;
}

function fetchStub(sent: Sent[] = []): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    sent.push({ url, body });
    if (url.includes('/metricDescriptors')) return { ok: true, status: 200, json: async () => METRIC_DESCRIPTORS } as unknown as Response;
    if (url.includes('/timeSeries')) return { ok: true, status: 200, json: async () => TIME_SERIES_RESPONSE } as unknown as Response;
    if (url.includes('/logs') && !url.includes('entries:list')) return { ok: true, status: 200, json: async () => LOG_NAMES } as unknown as Response;
    if (url.includes('entries:list')) return { ok: true, status: 200, json: async () => ENTRIES_RESPONSE } as unknown as Response;
    return { ok: false, status: 404, json: async () => ({}) } as unknown as Response;
  }) as unknown as typeof fetch;
}

function plugin(sent: Sent[] = []): GcpMonitoringPlugin {
  return new GcpMonitoringPlugin({ accessToken: 'gcp-token', projectId: PROJECT_ID }, fetchStub(sent));
}

const CTX = { tenantId: 'conformance', actorId: 'conformance' };

sourceConformance('gcp-monitoring', () => plugin(), {
  invoke: {
    discover: { params: {}, raw: METRIC_DESCRIPTORS },
    queryMetrics: { params: { filter: 'metric.type="custom.googleapis.com/cpu"', 'interval.startTime': START, 'interval.endTime': END }, raw: TIME_SERIES_RESPONSE },
    discoverLogs: { params: {}, raw: LOG_NAMES },
    queryLogs: { params: { filter: 'severity>=ERROR', startTime: START, endTime: END }, raw: ENTRIES_RESPONSE },
  },
  metricsRaw: TIME_SERIES_RESPONSE,
  logsRaw: ENTRIES_RESPONSE,
  adapter: new GcpIntegrationAdapter(),
  ctx: CTX,
});

describe('GcpMonitoringPlugin (senior design review M5: logs.window is a real WindowSpec)', () => {
  it('logs.window is a non-undefined object (isLogsSource must return true)', () => {
    expect(typeof plugin().logs.window).toBe('object');
    expect(plugin().logs.window).not.toBeUndefined();
  });

  it('queryLogs folds synthetic startTime/endTime into a timestamp filter clause', async () => {
    const sent: Sent[] = [];
    await plugin(sent).invoke('queryLogs', { filter: 'severity>=ERROR', startTime: START, endTime: END }, CTX);
    expect(sent[0].body?.filter).toBe(`severity>=ERROR AND timestamp >= "${START}" AND timestamp <= "${END}"`);
    expect(sent[0].body).not.toHaveProperty('startTime');
    expect(sent[0].body).not.toHaveProperty('endTime');
  });

  it('queryMetrics uses GCP\'s own real interval.startTime/interval.endTime params directly (no synthesis)', async () => {
    const sent: Sent[] = [];
    await plugin(sent).invoke('queryMetrics', { filter: 'x', 'interval.startTime': START, 'interval.endTime': END }, CTX);
    expect(sent[0].url).toContain(`interval.startTime=${encodeURIComponent(START)}`);
    expect(sent[0].url).toContain(`interval.endTime=${encodeURIComponent(END)}`);
  });

  it('toSeries/toEntries answer undefined for a payload they do not recognize', () => {
    expect(GcpMonitoringPlugin.toSeries({ unrelated: true })).toBeUndefined();
    expect(GcpMonitoringPlugin.toEntries({ unrelated: true })).toBeUndefined();
  });
});
