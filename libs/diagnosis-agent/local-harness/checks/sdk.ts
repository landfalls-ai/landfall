// checks/sdk.ts, 20260906-204144-data-source-sdk (US6, T070, SC-007): the whole source
// path exercised against the `fake` source with no vendor credential configured, under
// `--with-fake-source`. Four checks, each its own Check so one failure names its step:
//
//   sdk-fake-discover        the org's catalog lists `fake` with BOTH kinds and its four
//                            canonical operations (GET /o/:slug/plugins)
//   sdk-fake-query           `listMetrics` and `listStreams` read through the tenant proxy
//                            (POST .../plugins/fake/invoke) and come back non-partial
//   sdk-fake-widget          a `rangeQuery` and a `queryRange` read are shaped through the
//                            plugin's OWN adapters (`toSeries`, `toEntries`) and the series
//                            builds a chart widget through the dashboard engine's shaper
//   sdk-joining-agent-catalog a joining agent (share link → redeem → edge join, the HTTP
//                            contract the Go CLI speaks; `test/integration/edge-join.ts`)
//                            reads the incident-scoped catalog and sees `fake`
//
// The joining-agent step goes over HTTP rather than through the spawned `landfall serve`
// because the installed CLI exposes no catalog tool yet (the `get_signal_catalog` /
// `query_signals` follow-up is `landfalls-ai/landfall-cli`'s, T074); the routes below are
// exactly what that tool will call.
import { FakeSourcePlugin, type ConnectedPlugin, type RawResult } from '@landfall/signals';
import { shapeSeriesSet } from '@landfall/dashboard-engine';
import { api } from '../bootstrap';
import { makeCheck, type Check } from '../report';

const SOURCE = 'fake';
const METRIC = 'fake_requests_total';

function fail(id: string, start: number, shortfall: string): Check {
  return makeCheck({ id, verdict: 'fail', evidence: {}, shortfall, durationMs: Date.now() - start, genuineEvidence: false });
}

function pass(id: string, start: number): Check {
  return makeCheck({ id, verdict: 'pass', evidence: {}, shortfall: null, durationMs: Date.now() - start, genuineEvidence: true });
}

async function invoke(
  accessToken: string,
  orgSlug: string,
  incidentId: string,
  operation: string,
  params: Record<string, unknown>,
): Promise<RawResult> {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/plugins/${SOURCE}/invoke`, {
    method: 'POST',
    token: accessToken,
    body: { operation, params },
  });
  if (!res.ok) throw new Error(`invoke ${SOURCE}.${operation} returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as RawResult;
}

/** A one-hour window ending now, in the ISO form the fake source's window spec takes. */
function lastHour(): { start: string; end: string } {
  const end = new Date();
  const start = new Date(end.getTime() - 60 * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

async function discoverCheck(accessToken: string, orgSlug: string): Promise<Check> {
  const id = 'sdk-fake-discover';
  const start = Date.now();
  const res = await api(`/o/${orgSlug}/plugins`, { token: accessToken });
  if (!res.ok) return fail(id, start, `GET /o/${orgSlug}/plugins returned ${res.status}`);
  const plugins = ((await res.json()) as { plugins?: ConnectedPlugin[] }).plugins ?? [];
  const fake = plugins.find((p) => p.source === SOURCE);
  if (!fake) return fail(id, start, `catalog lists ${plugins.map((p) => p.source).join(', ') || 'nothing'}; no "${SOURCE}" entry`);
  const missingKinds = (['metrics', 'logs'] as const).filter((k) => !fake.kinds.includes(k));
  if (missingKinds.length) return fail(id, start, `"${SOURCE}" declares kinds [${fake.kinds.join(', ')}]; missing ${missingKinds.join(', ')}`);
  const ops = fake.operations.map((o) => o.operation);
  const missingOps = ['listMetrics', 'rangeQuery', 'listStreams', 'queryRange'].filter((o) => !ops.includes(o));
  if (missingOps.length) return fail(id, start, `"${SOURCE}" advertises [${ops.join(', ')}]; missing ${missingOps.join(', ')}`);
  return pass(id, start);
}

async function queryCheck(accessToken: string, orgSlug: string, incidentId: string): Promise<Check> {
  const id = 'sdk-fake-query';
  const start = Date.now();
  // The fake's list payloads: `listMetrics` is `{ status, data: string[] }` and
  // `listStreams` is `{ streams: [{ name, labels }] }` (fake.plugin.ts).
  const entriesOf: Record<string, (raw: unknown) => unknown[] | undefined> = {
    listMetrics: (raw) => (raw as { data?: unknown[] } | undefined)?.data,
    listStreams: (raw) => (raw as { streams?: unknown[] } | undefined)?.streams,
  };
  for (const [operation, entries] of Object.entries(entriesOf)) {
    const result = await invoke(accessToken, orgSlug, incidentId, operation, {});
    if (result.partial || result.error) return fail(id, start, `${operation} came back partial: ${result.error ?? 'no reason'}`);
    const found = entries(result.raw);
    if (!Array.isArray(found) || found.length === 0) return fail(id, start, `${operation} returned no entries`);
  }
  return pass(id, start);
}

async function widgetCheck(accessToken: string, orgSlug: string, incidentId: string): Promise<Check> {
  const id = 'sdk-fake-widget';
  const start = Date.now();
  const window = lastHour();

  const range = await invoke(accessToken, orgSlug, incidentId, 'rangeQuery', { metric: METRIC, ...window, step: 60 });
  if (range.partial || range.error) return fail(id, start, `rangeQuery came back partial: ${range.error ?? 'no reason'}`);
  const series = FakeSourcePlugin.toSeries(range.raw);
  if (!series || series.length === 0) return fail(id, start, 'toSeries produced no series from the rangeQuery payload');
  const points = series[0]!.points;
  if (points.length < 2) return fail(id, start, `toSeries produced ${points.length} point(s); expected a windowed series`);
  for (let i = 1; i < points.length; i += 1) {
    if (points[i - 1]!.t > points[i]!.t) return fail(id, start, `series points are not ascending at index ${i}`);
  }
  const widget = shapeSeriesSet('chart', series);
  if (!widget) return fail(id, start, 'the dashboard engine could not shape a chart widget from the fake series');

  const logs = await invoke(accessToken, orgSlug, incidentId, 'queryRange', { ...window, limit: 50 });
  if (logs.partial || logs.error) return fail(id, start, `queryRange came back partial: ${logs.error ?? 'no reason'}`);
  const entries = FakeSourcePlugin.toEntries(logs.raw);
  if (!entries || entries.length === 0) return fail(id, start, 'toEntries produced no entries from the queryRange payload');
  if (entries.some((e) => typeof e.line !== 'string' || Number.isNaN(Date.parse(e.t)))) {
    return fail(id, start, 'toEntries produced an entry without an ISO timestamp or a line');
  }
  return pass(id, start);
}

async function joiningAgentCheck(accessToken: string, orgSlug: string, incidentId: string): Promise<Check> {
  const id = 'sdk-joining-agent-catalog';
  const start = Date.now();
  const base = `/o/${orgSlug}/incidents/${incidentId}/edge`;

  const link = await api(`${base}/share-link`, { method: 'POST', token: accessToken, body: {} });
  if (!link.ok) return fail(id, start, `share-link mint failed: ${link.status} ${(await link.text()).slice(0, 200)}`);
  const shareUrl = ((await link.json()) as { shareUrl?: string }).shareUrl ?? '';
  const code = shareUrl.split('/j/')[1];
  if (!code) return fail(id, start, `share link is not the short opaque form: ${shareUrl}`);

  const redeemed = await api(`/j/${code}/redeem`, { method: 'POST', body: {} });
  if (!redeemed.ok) return fail(id, start, `redeem failed: ${redeemed.status} ${(await redeemed.text()).slice(0, 200)}`);
  const edgeToken = ((await redeemed.json()) as { token?: string }).token ?? '';

  const joined = await api(`${base}/join`, { method: 'POST', token: edgeToken, body: { edgeAgentLabel: 'local-harness-sdk-check' } });
  if (!joined.ok) return fail(id, start, `edge join failed: ${joined.status} ${(await joined.text()).slice(0, 200)}`);
  const agentInstanceId = ((await joined.json()) as { agentInstanceId?: string }).agentInstanceId ?? '';

  const catalog = await api(`/o/${orgSlug}/incidents/${incidentId}/plugins?agentInstanceId=${encodeURIComponent(agentInstanceId)}`, {
    token: edgeToken,
  });
  if (!catalog.ok) return fail(id, start, `joining-agent catalog read failed: ${catalog.status} ${(await catalog.text()).slice(0, 200)}`);
  const plugins = (await catalog.json()) as ConnectedPlugin[];
  const fake = plugins.find((p) => p.source === SOURCE);
  if (!fake) return fail(id, start, `joining agent's catalog lists ${plugins.map((p) => p.source).join(', ') || 'nothing'}; no "${SOURCE}"`);
  if (!fake.kinds.includes('metrics') || !fake.kinds.includes('logs')) {
    return fail(id, start, `joining agent sees "${SOURCE}" with kinds [${fake.kinds.join(', ')}]; expected metrics and logs`);
  }
  return pass(id, start);
}

/** The four SDK checks for one incident, each isolated so a failed step still reports the rest. */
export async function runSdkChecks(accessToken: string, orgSlug: string, incidentId: string): Promise<Check[]> {
  const checks: Check[] = [];
  const steps: Array<[string, () => Promise<Check>]> = [
    ['sdk-fake-discover', () => discoverCheck(accessToken, orgSlug)],
    ['sdk-fake-query', () => queryCheck(accessToken, orgSlug, incidentId)],
    ['sdk-fake-widget', () => widgetCheck(accessToken, orgSlug, incidentId)],
    ['sdk-joining-agent-catalog', () => joiningAgentCheck(accessToken, orgSlug, incidentId)],
  ];
  for (const [id, step] of steps) {
    const start = Date.now();
    try {
      checks.push(await step());
    } catch (err) {
      checks.push(fail(id, start, `uncaught: ${String(err instanceof Error ? err.message : err)}`));
    }
  }
  return checks;
}
